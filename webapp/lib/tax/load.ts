import type { SupabaseClient } from "@supabase/supabase-js";
import { roundCents } from "@/lib/tax/calc";
import type {
  TaxAssessment,
  TaxDeductionGroup,
  TaxDeductionLine,
  TaxInstalment,
  TaxLine,
  TaxPaymentInfo,
} from "@/lib/tax/types";

const YM_RE = /^\d{4}-\d{2}$/;
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const GROUPS: TaxDeductionGroup[] = ["donation", "relief", "expense"];

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function parseLines(raw: unknown): TaxLine[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object")
    .map((x) => ({ label: String(x.label ?? "").trim(), amount: roundCents(num(x.amount)) }));
}

function parseDeductionLines(raw: unknown): TaxDeductionLine[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object")
    .map((x) => ({
      group: GROUPS.includes(x.group as TaxDeductionGroup)
        ? (x.group as TaxDeductionGroup)
        : "relief",
      label: String(x.label ?? "").trim(),
      amount: roundCents(num(x.amount)),
    }));
}

function mapAssessment(row: Record<string, unknown>, instalments: TaxInstalment[]): TaxAssessment {
  const day = row.deduction_day;
  return {
    id: String(row.id),
    yearOfAssessment: Number(row.year_of_assessment),
    incomeLines: parseLines(row.income_lines),
    deductionLines: parseDeductionLines(row.deduction_lines),
    rebate: num(row.rebate),
    taxPayable: num(row.tax_payable),
    dueDate: row.due_date ? String(row.due_date).slice(0, 10) : null,
    paymentMethod: row.payment_method === "one_time" ? "one_time" : "giro",
    deductionDay: typeof day === "number" && day >= 1 && day <= 31 ? day : null,
    defaultFinancialAccountId: row.default_financial_account_id
      ? String(row.default_financial_account_id)
      : null,
    budgetCategory: String(row.budget_category ?? ""),
    notes: String(row.notes ?? ""),
    instalments,
  };
}

/** Every assessment (newest YA first) with its instalments and their payments. */
export async function loadTaxAssessments(
  supabase: SupabaseClient,
  userId: string
): Promise<TaxAssessment[]> {
  const [aRes, iRes, eRes, accRes] = await Promise.all([
    supabase
      .from("tax_assessments")
      .select("*")
      .eq("user_id", userId)
      .order("year_of_assessment", { ascending: false }),
    supabase
      .from("tax_instalments")
      .select("*")
      .eq("user_id", userId)
      .order("seq", { ascending: true }),
    supabase
      .from("expenses")
      .select("id, amount, spent_at, financial_account_id, tax_instalment_id")
      .eq("user_id", userId)
      .not("tax_instalment_id", "is", null)
      .order("spent_at", { ascending: true })
      .order("id", { ascending: true }),
    supabase.from("financial_accounts").select("id, name").eq("user_id", userId),
  ]);
  if (aRes.error) throw new Error(aRes.error.message);
  if (iRes.error) throw new Error(iRes.error.message);
  if (eRes.error) throw new Error(eRes.error.message);
  if (accRes.error) throw new Error(accRes.error.message);

  const accountNames = new Map<string, string>();
  for (const a of accRes.data ?? []) accountNames.set(String(a.id), String(a.name ?? ""));

  const paymentByInstalment = new Map<string, TaxPaymentInfo>();
  for (const e of eRes.data ?? []) {
    const instId = String(e.tax_instalment_id);
    if (paymentByInstalment.has(instId)) continue;
    const faId = e.financial_account_id ? String(e.financial_account_id) : null;
    paymentByInstalment.set(instId, {
      expenseId: String(e.id),
      spentAt: String(e.spent_at),
      amount: num(e.amount),
      financialAccountId: faId,
      accountName: faId ? accountNames.get(faId) ?? null : null,
    });
  }

  const byAssessment = new Map<string, TaxInstalment[]>();
  for (const r of iRes.data ?? []) {
    const list = byAssessment.get(String(r.assessment_id)) ?? [];
    list.push({
      id: String(r.id),
      seq: Number(r.seq),
      dueMonth: String(r.due_month),
      amount: num(r.amount),
      payment: paymentByInstalment.get(String(r.id)) ?? null,
      markedPaidOn: r.marked_paid_on ? String(r.marked_paid_on).slice(0, 10) : null,
    });
    byAssessment.set(String(r.assessment_id), list);
  }

  return (aRes.data ?? []).map((row) =>
    mapAssessment(row, byAssessment.get(String(row.id)) ?? [])
  );
}

export type ParsedTaxAssessment = { ok: true; value: TaxAssessment } | { ok: false; error: string };

/** Validates a client payload. Instalments are renumbered 1..n in month order. */
export function parseTaxAssessmentInput(body: unknown): ParsedTaxAssessment {
  if (!body || typeof body !== "object") return { ok: false, error: "Invalid body" };
  const b = body as Record<string, unknown>;
  const ya = Number(b.yearOfAssessment);
  if (!Number.isInteger(ya) || ya < 2000 || ya > 2100) {
    return { ok: false, error: "Year of assessment must be a year, e.g. 2026" };
  }
  const taxPayable = roundCents(num(b.taxPayable));
  const rebate = roundCents(num(b.rebate));
  if (taxPayable < 0 || rebate < 0) return { ok: false, error: "Amounts can't be negative" };

  const dueDate = typeof b.dueDate === "string" && YMD_RE.test(b.dueDate) ? b.dueDate : null;
  const day = b.deductionDay == null || b.deductionDay === "" ? null : Number(b.deductionDay);
  if (day != null && (!Number.isInteger(day) || day < 1 || day > 31)) {
    return { ok: false, error: "Deduction day must be 1–31" };
  }

  const rawInst = Array.isArray(b.instalments) ? b.instalments : [];
  const instalments: TaxInstalment[] = [];
  for (const x of rawInst) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    const dueMonth = String(r.dueMonth ?? "");
    if (!YM_RE.test(dueMonth)) return { ok: false, error: "Each instalment needs a month" };
    const amount = roundCents(num(r.amount));
    if (amount < 0) return { ok: false, error: "Instalment amounts can't be negative" };
    instalments.push({
      id: typeof r.id === "string" && r.id ? r.id : undefined,
      seq: 0,
      dueMonth,
      amount,
    });
  }
  instalments.sort((x, y) => x.dueMonth.localeCompare(y.dueMonth));
  instalments.forEach((i, idx) => (i.seq = idx + 1));

  return {
    ok: true,
    value: {
      id: typeof b.id === "string" && b.id ? b.id : undefined,
      yearOfAssessment: ya,
      incomeLines: parseLines(b.incomeLines).filter((l) => l.label || l.amount),
      deductionLines: parseDeductionLines(b.deductionLines).filter((l) => l.label || l.amount),
      rebate,
      taxPayable,
      dueDate,
      paymentMethod: b.paymentMethod === "one_time" ? "one_time" : "giro",
      deductionDay: day,
      defaultFinancialAccountId:
        typeof b.defaultFinancialAccountId === "string" && b.defaultFinancialAccountId
          ? b.defaultFinancialAccountId
          : null,
      budgetCategory: String(b.budgetCategory ?? "").trim(),
      notes: String(b.notes ?? ""),
      instalments,
    },
  };
}

/**
 * Creates or updates an assessment and replaces its payment plan. Instalments kept
 * (same id) keep their payments; removed ones are deleted and their payment
 * expenses stay, unlinked.
 */
export async function saveTaxAssessment(
  supabase: SupabaseClient,
  userId: string,
  a: TaxAssessment
): Promise<string> {
  const row = {
    user_id: userId,
    year_of_assessment: a.yearOfAssessment,
    income_lines: a.incomeLines,
    deduction_lines: a.deductionLines,
    rebate: a.rebate,
    tax_payable: a.taxPayable,
    due_date: a.dueDate,
    payment_method: a.paymentMethod,
    deduction_day: a.deductionDay,
    default_financial_account_id: a.defaultFinancialAccountId,
    budget_category: a.budgetCategory,
    notes: a.notes,
    updated_at: new Date().toISOString(),
  };

  let id = a.id;
  if (id) {
    const { data, error } = await supabase
      .from("tax_assessments")
      .update(row)
      .eq("id", id)
      .eq("user_id", userId)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(duplicateYaMessage(error));
    if (!data) throw new Error("Assessment not found");
  } else {
    const { data, error } = await supabase
      .from("tax_assessments")
      .insert(row)
      .select("id")
      .single();
    if (error) throw new Error(duplicateYaMessage(error));
    id = String(data.id);
  }

  const { data: existing, error: exErr } = await supabase
    .from("tax_instalments")
    .select("id")
    .eq("assessment_id", id)
    .eq("user_id", userId);
  if (exErr) throw new Error(exErr.message);
  const existingIds = new Set((existing ?? []).map((r) => String(r.id)));
  const keep = new Set(a.instalments.filter((i) => i.id && existingIds.has(i.id)).map((i) => i.id!));
  const toDelete = [...existingIds].filter((x) => !keep.has(x));
  if (toDelete.length) {
    const { error } = await supabase.from("tax_instalments").delete().in("id", toDelete);
    if (error) throw new Error(error.message);
  }

  const now = new Date().toISOString();
  for (const inst of a.instalments) {
    const instRow = {
      user_id: userId,
      assessment_id: id,
      seq: inst.seq,
      due_month: inst.dueMonth,
      amount: inst.amount,
      updated_at: now,
    };
    const { error } =
      inst.id && keep.has(inst.id)
        ? await supabase.from("tax_instalments").update(instRow).eq("id", inst.id).eq("user_id", userId)
        : await supabase.from("tax_instalments").insert(instRow);
    if (error) throw new Error(error.message);
  }

  console.info("[lib/tax] saved assessment", {
    userId,
    id,
    ya: a.yearOfAssessment,
    instalments: a.instalments.length,
  });
  return id;
}

export async function deleteTaxAssessment(
  supabase: SupabaseClient,
  userId: string,
  id: string
): Promise<void> {
  const { error } = await supabase
    .from("tax_assessments")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  console.info("[lib/tax] deleted assessment", { userId, id });
}

/** The user's instalment, or null; `markedPaid` when it was marked paid without a transaction. */
export async function verifyTaxInstalment(
  supabase: SupabaseClient,
  userId: string,
  instalmentId: string
): Promise<{ markedPaid: boolean } | null> {
  const { data } = await supabase
    .from("tax_instalments")
    .select("id, marked_paid_on")
    .eq("id", instalmentId)
    .eq("user_id", userId)
    .maybeSingle();
  return data ? { markedPaid: Boolean(data.marked_paid_on) } : null;
}

function duplicateYaMessage(error: { code?: string; message: string }): string {
  return error.code === "23505" ? "That year of assessment already exists" : error.message;
}

/** Marks an instalment paid on `paidOn` without a transaction, or clears the mark (null). */
export async function setTaxInstalmentMarkedPaid(
  supabase: SupabaseClient,
  userId: string,
  instalmentId: string,
  paidOn: string | null
): Promise<void> {
  if (paidOn !== null && !YMD_RE.test(paidOn)) throw new Error("Pick the date it was paid");
  if (paidOn !== null) {
    const { data: linked } = await supabase
      .from("expenses")
      .select("id")
      .eq("user_id", userId)
      .eq("tax_instalment_id", instalmentId)
      .limit(1)
      .maybeSingle();
    if (linked) throw new Error("This instalment is already paid");
  }
  const { data, error } = await supabase
    .from("tax_instalments")
    .update({ marked_paid_on: paidOn, updated_at: new Date().toISOString() })
    .eq("id", instalmentId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Tax instalment not found");
  console.info("[lib/tax] instalment marked paid", { userId, instalmentId, paidOn });
}
