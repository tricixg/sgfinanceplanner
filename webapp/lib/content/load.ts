import type { SupabaseClient } from "@supabase/supabase-js";
import { roundMoney } from "@/lib/cards/interest-accrual";
import {
  CONTENT_PLATFORMS,
  CONTENT_STAGES,
  VIDEO_STATUSES,
  type ContentBundle,
  type ContentJob,
  type ContentJobInput,
  type ContentPayoutInput,
  type ContentPlatform,
  type ContentStage,
  type ContentVideo,
  type DepositInput,
  type VideoStatus,
} from "@/lib/content/types";
import { verifyIncomeCategory } from "@/lib/income/load";
import { applyTransaction } from "@/lib/savings/ledger";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { isoInstantToSgtSortAt, sgtSpentAtToIso } from "@/lib/time/sgt";
import { deleteTransactionWithLedger } from "@/lib/transactions/actions";

type Row = Record<string, unknown>;

/** Newest income deposits offered for linking to a payout. */
const LINKABLE_LIMIT = 300;

const DATE_COLUMNS = {
  filmingOn: "filming_on",
  submissionOn: "submission_on",
  postingOn: "posting_on",
  insightsOn: "insights_on",
  paymentOn: "payment_on",
} as const;

export function isRealDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function parseDate(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (!isRealDate(v)) throw new Error("Date must be YYYY-MM-DD");
  return v;
}

const dateOrNull = (v: unknown) => (v ? String(v).slice(0, 10) : null);

function mapVideo(r: Row): ContentVideo {
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    status: r.status as VideoStatus,
    videoOn: dateOrNull(r.video_on),
    publicOn: dateOrNull(r.public_on),
  };
}

function mapJob(r: Row, videos: ContentVideo[]): ContentJob {
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    brand: String(r.brand ?? ""),
    stage: r.stage as ContentStage,
    platforms: (r.platforms ?? []) as ContentPlatform[],
    payType: r.pay_type === "barter" ? "barter" : "paid",
    fee: r.fee === null || r.fee === undefined ? null : Number(r.fee),
    currency: String(r.currency ?? "SGD"),
    received: r.received === true,
    payoutId: r.payout_id ? String(r.payout_id) : null,
    filmingOn: dateOrNull(r.filming_on),
    submissionOn: dateOrNull(r.submission_on),
    postingOn: dateOrNull(r.posting_on),
    insightsOn: dateOrNull(r.insights_on),
    paymentOn: dateOrNull(r.payment_on),
    notes: String(r.notes ?? ""),
    createdOn: isoInstantToSgtSortAt(String(r.created_at)).slice(0, 10),
    videos,
  };
}

export async function loadContentBundle(
  supabase: SupabaseClient,
  userId: string
): Promise<ContentBundle> {
  const all = (table: string, order: string) =>
    fetchAllRows<Row>((from, to) =>
      supabase.from(table).select("*").eq("user_id", userId).order(order).order("id").range(from, to)
    );
  const [jobs, videos, payouts, commissions, deposits] = await Promise.all([
    all("content_jobs", "created_at"),
    all("content_videos", "sort_order"),
    all("content_payouts", "received_on"),
    all("content_commissions", "week_start"),
    supabase
      .from("savings_transactions")
      .select("id, occurred_at, amount, note, income_category_id")
      .eq("user_id", userId)
      .eq("kind", "deposit")
      .gt("amount", 0)
      .not("income_category_id", "is", null)
      .order("occurred_at", { ascending: false })
      .order("id")
      .limit(LINKABLE_LIMIT),
  ]);
  if (deposits.error) throw new Error(deposits.error.message);

  const videosByJob = new Map<string, ContentVideo[]>();
  for (const v of videos) {
    const list = videosByJob.get(String(v.job_id)) ?? [];
    list.push(mapVideo(v));
    videosByJob.set(String(v.job_id), list);
  }
  const linked = new Set(
    [...payouts, ...commissions].map((p) => p.savings_transaction_id).filter(Boolean).map(String)
  );

  return {
    jobs: jobs.map((j) => mapJob(j, videosByJob.get(String(j.id)) ?? [])),
    payouts: payouts.map((p) => ({
      id: String(p.id),
      receivedOn: String(p.received_on).slice(0, 10),
      amount: Number(p.amount),
      createdDeposit: p.created_deposit === true,
      savingsTransactionId: p.savings_transaction_id ? String(p.savings_transaction_id) : null,
      note: String(p.note ?? ""),
    })),
    commissions: commissions.map((c) => ({
      id: String(c.id),
      weekStart: String(c.week_start).slice(0, 10),
      amount: Number(c.amount),
      receivedOn: dateOrNull(c.received_on),
      createdDeposit: c.created_deposit === true,
      savingsTransactionId: c.savings_transaction_id ? String(c.savings_transaction_id) : null,
      note: String(c.note ?? ""),
    })),
    deposits: (deposits.data ?? [])
      .filter((d) => !linked.has(String(d.id)))
      .map((d) => ({
        id: String(d.id),
        receivedOn: isoInstantToSgtSortAt(String(d.occurred_at)).slice(0, 10),
        amount: Number(d.amount),
        note: String(d.note ?? ""),
        incomeCategoryId: d.income_category_id ? String(d.income_category_id) : null,
      })),
  };
}

/** Validated columns for the keys present in `input`; absent keys are left alone. */
export function jobColumns(input: ContentJobInput): Row {
  const row: Row = {};
  if (input.name !== undefined) {
    const name = String(input.name).trim();
    if (!name) throw new Error("Enter a name for this job");
    row.name = name;
  }
  if (input.brand !== undefined) row.brand = String(input.brand).trim();
  if (input.stage !== undefined) {
    if (!CONTENT_STAGES.some((s) => s.id === input.stage)) throw new Error("Unknown stage");
    row.stage = input.stage;
  }
  if (input.platforms !== undefined) {
    const known = (p: unknown) => CONTENT_PLATFORMS.some((x) => x.id === p);
    if (!Array.isArray(input.platforms) || !input.platforms.every(known)) {
      throw new Error("Unknown platform");
    }
    row.platforms = [...new Set(input.platforms)];
  }
  if (input.payType !== undefined) {
    if (input.payType !== "paid" && input.payType !== "barter") throw new Error("Invalid payment type");
    row.pay_type = input.payType;
  }
  if (input.fee !== undefined) {
    const fee = input.fee === null ? null : Number(input.fee);
    if (fee !== null && !(Number.isFinite(fee) && fee >= 0)) throw new Error("Enter a fee of 0 or more");
    row.fee = fee === null ? null : roundMoney(fee);
  }
  if (input.currency !== undefined) {
    if (!/^[A-Z]{3}$/.test(String(input.currency))) throw new Error("Unknown currency");
    row.currency = input.currency;
  }
  if (input.received !== undefined) row.received = input.received === true;
  if (input.notes !== undefined) row.notes = String(input.notes);
  for (const [key, column] of Object.entries(DATE_COLUMNS)) {
    const value = input[key as keyof typeof DATE_COLUMNS];
    if (value !== undefined) row[column] = parseDate(value);
  }
  return row;
}

type VideoRow = { id?: string; name: string; status: VideoStatus; video_on: string | null; public_on: string | null };

function videoRows(videos: ContentJobInput["videos"]): VideoRow[] | undefined {
  if (videos === undefined) return undefined;
  if (!Array.isArray(videos)) throw new Error("Invalid body");
  return videos.map((v) => {
    if (!VIDEO_STATUSES.some((s) => s.id === v.status)) throw new Error("Unknown video status");
    return {
      id: v.id,
      name: String(v.name ?? "").trim(),
      status: v.status,
      video_on: parseDate(v.videoOn),
      public_on: parseDate(v.publicOn),
    };
  });
}

/** Make the job's stored videos match `videos`, keeping the ids of ones that stay. */
async function saveVideos(
  supabase: SupabaseClient,
  userId: string,
  jobId: string,
  videos: VideoRow[]
): Promise<void> {
  const { data, error } = await supabase
    .from("content_videos")
    .select("id")
    .eq("user_id", userId)
    .eq("job_id", jobId);
  if (error) throw new Error(error.message);
  const existing = new Set((data ?? []).map((r) => String(r.id)));

  const rows = videos.map((v, i) => ({
    id: v.id && existing.has(v.id) ? v.id : crypto.randomUUID(),
    user_id: userId,
    job_id: jobId,
    name: v.name,
    status: v.status,
    video_on: v.video_on,
    public_on: v.public_on,
    sort_order: i,
  }));
  if (rows.length) {
    const { error: upErr } = await supabase.from("content_videos").upsert(rows);
    if (upErr) throw new Error(upErr.message);
  }
  const keep = new Set(rows.map((r) => r.id));
  const gone = [...existing].filter((id) => !keep.has(id));
  if (gone.length) {
    const { error: delErr } = await supabase
      .from("content_videos")
      .delete()
      .eq("user_id", userId)
      .in("id", gone);
    if (delErr) throw new Error(delErr.message);
  }
}

export async function createContentJob(
  supabase: SupabaseClient,
  userId: string,
  input: ContentJobInput
): Promise<string> {
  const row = jobColumns({ ...input, name: input.name ?? "" });
  const videos = videoRows(input.videos);
  const { data, error } = await supabase
    .from("content_jobs")
    .insert({ ...row, user_id: userId })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const id = String(data.id);
  if (videos?.length) {
    try {
      await saveVideos(supabase, userId, id, videos);
    } catch (e) {
      // Otherwise a retry from the still-open form would add the job twice.
      await supabase.from("content_jobs").delete().eq("id", id).eq("user_id", userId);
      throw e;
    }
  }
  console.info("[content] job created", { userId, id });
  return id;
}

export async function updateContentJob(
  supabase: SupabaseClient,
  userId: string,
  jobId: string,
  input: ContentJobInput
): Promise<void> {
  const row = jobColumns(input);
  const videos = videoRows(input.videos);
  const { data, error } = await supabase
    .from("content_jobs")
    .update({ ...row, updated_at: new Date().toISOString() })
    .eq("id", jobId)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Not found");
  if (videos) await saveVideos(supabase, userId, jobId, videos);
  console.info("[content] job updated", { userId, id: jobId });
}

export async function deleteContentJob(
  supabase: SupabaseClient,
  userId: string,
  jobId: string
): Promise<void> {
  const { data, error } = await supabase
    .from("content_jobs")
    .select("payout_id")
    .eq("id", jobId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Not found");
  if (data.payout_id) throw new Error("This job has a payout. Delete the payout first");
  const { error: delErr } = await supabase
    .from("content_jobs")
    .delete()
    .eq("id", jobId)
    .eq("user_id", userId);
  if (delErr) throw new Error(delErr.message);
  console.info("[content] job deleted", { userId, id: jobId });
}

/** Link the existing deposit in `input`, or add a new one. Shared by job payouts and commission. */
export async function takeDeposit(
  supabase: SupabaseClient,
  userId: string,
  input: DepositInput,
  note: string
): Promise<{ transactionId: string; receivedOn: string; amount: number; createdDeposit: boolean }> {
  if (input.savingsTransactionId) {
    const { data: tx, error } = await supabase
      .from("savings_transactions")
      .select("id, amount, occurred_at")
      .eq("id", input.savingsTransactionId)
      .eq("user_id", userId)
      .eq("kind", "deposit")
      .gt("amount", 0)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!tx) throw new Error("Transaction not found");
    for (const table of ["content_payouts", "content_commissions"]) {
      const { data: used, error: usedErr } = await supabase
        .from(table)
        .select("id")
        .eq("savings_transaction_id", tx.id)
        .limit(1);
      if (usedErr) throw new Error(usedErr.message);
      if (used?.length) throw new Error("That deposit is already linked to a payout");
    }
    return {
      transactionId: String(tx.id),
      receivedOn: isoInstantToSgtSortAt(String(tx.occurred_at)).slice(0, 10),
      amount: roundMoney(Number(tx.amount)),
      createdDeposit: false,
    };
  }

  if (!isRealDate(input.receivedOn)) throw new Error("Pick the date the money came in");
  const amount = roundMoney(Number(input.amount));
  if (!(amount > 0)) throw new Error("A deposit needs an amount above 0");
  const { data: account } = await supabase
    .from("user_savings_accounts")
    .select("id")
    .eq("id", input.accountId ?? "")
    .eq("user_id", userId)
    .maybeSingle();
  if (!input.accountId || !account) throw new Error("Pick the account the money went into");
  if (!input.incomeCategoryId || !(await verifyIncomeCategory(supabase, userId, input.incomeCategoryId))) {
    throw new Error("Pick an income category");
  }
  const tx = await applyTransaction(supabase, {
    userId,
    accountId: input.accountId,
    amount,
    kind: "deposit",
    occurredAt: sgtSpentAtToIso(input.receivedOn, "12:00:00"),
    note: note.slice(0, 200),
    incomeCategoryId: input.incomeCategoryId,
  });
  return { transactionId: tx.id, receivedOn: input.receivedOn, amount, createdDeposit: true };
}

/**
 * Record one payout for one or more jobs: either add a new income deposit, or link a
 * deposit that is already in the app (which moves no money).
 */
export async function createContentPayout(
  supabase: SupabaseClient,
  userId: string,
  input: ContentPayoutInput
): Promise<void> {
  const jobIds = [...new Set(Array.isArray(input.jobIds) ? input.jobIds.map(String) : [])];
  if (!jobIds.length) throw new Error("Pick at least one job this payout covers");

  const { data: jobs, error: jobsErr } = await supabase
    .from("content_jobs")
    .select("id, name, pay_type, received, payout_id")
    .eq("user_id", userId)
    .in("id", jobIds);
  if (jobsErr) throw new Error(jobsErr.message);
  if ((jobs ?? []).length !== jobIds.length) throw new Error("Job not found");
  if (jobs!.some((j) => j.pay_type === "barter")) throw new Error("A barter job has no payout");
  if (jobs!.some((j) => j.payout_id)) throw new Error("One of these jobs already has a payout");

  const { transactionId, receivedOn, amount, createdDeposit } = await takeDeposit(
    supabase,
    userId,
    input,
    `Content · ${jobs!.map((j) => j.name).join(", ")}`
  );

  // Undo everything if a later step fails, so income never shows money the tracker
  // doesn't know about. A linked deposit is never touched.
  const rollback = async (payoutId?: string) => {
    if (payoutId) await supabase.from("content_payouts").delete().eq("id", payoutId);
    if (createdDeposit) {
      await deleteTransactionWithLedger(supabase, userId, "savings", transactionId).catch((e) =>
        console.error("[content] deposit rollback failed", e)
      );
    }
  };

  const { data: payout, error: payoutErr } = await supabase
    .from("content_payouts")
    .insert({
      user_id: userId,
      received_on: receivedOn,
      amount,
      created_deposit: createdDeposit,
      savings_transaction_id: transactionId,
    })
    .select("id")
    .single();
  if (payoutErr) {
    await rollback();
    throw new Error(payoutErr.message);
  }

  // `payout_id is null` guards against a second payout racing this one.
  const { data: updated, error: linkErr } = await supabase
    .from("content_jobs")
    .update({ payout_id: payout.id, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .in("id", jobIds)
    .is("payout_id", null)
    .select("id");
  if (linkErr || (updated ?? []).length !== jobIds.length) {
    await rollback(String(payout.id));
    throw new Error(linkErr?.message ?? "One of these jobs already has a payout");
  }
  console.info("[content] payout recorded", { userId, id: payout.id, jobs: jobIds.length, createdDeposit });
}

/** Delete a payout. Its jobs are unpaid again; the deposit goes only if the payout created it. */
export async function deleteContentPayout(
  supabase: SupabaseClient,
  userId: string,
  payoutId: string
): Promise<void> {
  const { data: row, error } = await supabase
    .from("content_payouts")
    .select("id, savings_transaction_id, created_deposit")
    .eq("id", payoutId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("Not found");

  if (row.created_deposit && row.savings_transaction_id) {
    await deleteTransactionWithLedger(supabase, userId, "savings", String(row.savings_transaction_id));
  }
  // `received` would otherwise keep the jobs marked as paid.
  const { error: jobErr } = await supabase
    .from("content_jobs")
    .update({ received: false })
    .eq("user_id", userId)
    .eq("payout_id", payoutId);
  if (jobErr) throw new Error(jobErr.message);
  const { error: delErr } = await supabase
    .from("content_payouts")
    .delete()
    .eq("id", payoutId)
    .eq("user_id", userId);
  if (delErr) throw new Error(delErr.message);
  console.info("[content] payout deleted", { userId, id: payoutId });
}
