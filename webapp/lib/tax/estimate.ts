import { computeResidentTax, roundCents, type TaxComputationLine } from "@/lib/tax/calc";
import type { TaxDeductionLine, TaxLine } from "@/lib/tax/types";

/**
 * Estimate of next year's tax from the income recorded in the app.
 *
 * YA N taxes income earned in calendar year N − 1. Salary deposits are take-home pay,
 * after the employee's CPF; IRAS taxes the gross and gives CPF relief for the
 * employee's compulsory share, so take-home income is grossed up and the same CPF
 * amount comes back as relief.
 */

/** Overall cap on personal reliefs (IRAS, since YA 2018). */
export const RELIEF_CAP = 80_000;
/** CPF Ordinary + Additional Wage ceiling per year: employee CPF is due on at most this much. */
export const CPF_ANNUAL_SALARY_CEILING = 102_000;

/** One income category's deposits in the income year. */
export type EstimateCategory = {
  id: string;
  name: string;
  slug: string;
  taxable: boolean;
  /** Sum of deposits in the income year. */
  total: number;
  /** Distinct months (YYYY-MM) with a deposit. */
  months: string[];
};

export type EstimateCategoryOptions = {
  /** Deposits are take-home pay after employee CPF: add the CPF back. */
  takeHome: boolean;
  /** Scale up to 12 months from the months that have deposits. */
  annualise: boolean;
};

/** Income not recorded in the app as deposits, e.g. from payslips. */
export type EstimateExtra = {
  label: string;
  /** Gross (taxable) amount. */
  gross: number;
  /** Employee CPF on it (claimed as CPF relief). */
  employeeCpf: number;
};

export type TaxEstimateInput = {
  yearOfAssessment: number;
  categories: EstimateCategory[];
  options: Record<string, EstimateCategoryOptions>;
  /** Income earned in the year but not recorded in the app (e.g. months before you started). */
  extras: EstimateExtra[];
  /** Employee CPF share, e.g. 0.2 at 55 and below. */
  employeeCpfRate: number;
  /** Earned income relief for the person's age. */
  earnedIncomeRelief: number;
  /** Donations and reliefs other than CPF and earned income relief. */
  otherDeductions: TaxDeductionLine[];
  rebate: number;
};

export type TaxEstimate = {
  incomeLines: TaxLine[];
  deductionLines: TaxDeductionLine[];
  income: number;
  /** Employee CPF added back to take-home income (and claimed as CPF relief). */
  employeeCpf: number;
  reliefs: number;
  reliefsCapped: boolean;
  deductions: number;
  chargeable: number;
  computation: TaxComputationLine[];
  grossTax: number;
  rebate: number;
  tax: number;
  /** Rough monthly GIRO over 12 instalments. */
  monthly: number;
};

/**
 * Default options: salary is take-home pay. It is scaled up to a full year only when no
 * income outside the app was entered (that usually is the missing months).
 */
export function defaultCategoryOptions(
  c: Pick<EstimateCategory, "slug">,
  hasExtras = false
): EstimateCategoryOptions {
  const salary = c.slug === "salary";
  return { takeHome: salary, annualise: salary && !hasExtras };
}

/** Category amount for the year: annualised from its months when asked. */
export function categoryYearAmount(c: EstimateCategory, annualise: boolean): number {
  if (!annualise || c.months.length === 0 || c.months.length >= 12) return roundCents(c.total);
  return roundCents((c.total * 12) / c.months.length);
}

/**
 * Employee CPF share for an age (2026 rates; the same for 2027 at 55 and below).
 * `age` is on 31 December of the income year.
 */
export function employeeCpfRateForAge(age: number | null): number {
  if (age == null || age <= 55) return 0.2;
  if (age <= 60) return 0.18;
  if (age <= 65) return 0.125;
  if (age <= 70) return 0.075;
  return 0.05;
}

/** Earned income relief by age on 31 December of the income year. */
export function earnedIncomeReliefForAge(age: number | null): number {
  if (age == null || age < 55) return 1_000;
  if (age < 60) return 6_000;
  return 8_000;
}

/** Age on 31 December of `year`, from YYYY-MM-DD, or null when unknown. */
export function ageAtYearEnd(dateOfBirth: string | undefined, year: number): number | null {
  if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return null;
  return year - Number(dateOfBirth.slice(0, 4));
}

/** Gross pay and employee CPF for a take-home amount, with CPF only up to the yearly ceiling. */
export function grossUpTakeHome(takeHome: number, rate: number): { gross: number; cpf: number } {
  if (takeHome <= 0 || rate <= 0 || rate >= 1) return { gross: Math.max(0, takeHome), cpf: 0 };
  const cpfCap = CPF_ANNUAL_SALARY_CEILING * rate;
  const uncappedCpf = (takeHome * rate) / (1 - rate);
  if (uncappedCpf <= cpfCap) {
    return { gross: roundCents(takeHome + uncappedCpf), cpf: roundCents(uncappedCpf) };
  }
  // Above the ceiling the employee pays the capped CPF; the rest of the pay is CPF-free.
  return { gross: roundCents(takeHome + cpfCap), cpf: roundCents(cpfCap) };
}

export function estimateTax(input: TaxEstimateInput): TaxEstimate {
  const incomeLines: TaxLine[] = [];
  let takeHomeTotal = 0;
  let otherTotal = 0;

  const extras = input.extras.filter((x) => x.gross > 0 || x.employeeCpf > 0);
  for (const c of input.categories) {
    if (!c.taxable) continue;
    const opt = input.options[c.id] ?? defaultCategoryOptions(c, extras.length > 0);
    const amount = categoryYearAmount(c, opt.annualise);
    if (amount <= 0) continue;
    if (opt.takeHome) takeHomeTotal += amount;
    else otherTotal += amount;
    incomeLines.push({ label: c.name, amount });
  }
  let extraCpf = 0;
  for (const x of extras) {
    const gross = roundCents(Math.max(0, x.gross));
    if (gross > 0) incomeLines.push({ label: x.label || "Not recorded in the app", amount: gross });
    otherTotal += gross;
    extraCpf += Math.max(0, x.employeeCpf);
  }

  // Employee CPF is only due on the first $102,000 a year, deposits and extras together.
  const cpfCap = CPF_ANNUAL_SALARY_CEILING * input.employeeCpfRate;
  const depositCpf = Math.min(
    grossUpTakeHome(takeHomeTotal, input.employeeCpfRate).cpf,
    Math.max(0, cpfCap - extraCpf)
  );
  const cpf = roundCents(depositCpf + extraCpf);
  if (depositCpf > 0) {
    incomeLines.push({ label: "Employee CPF (added back to take-home pay)", amount: roundCents(depositCpf) });
  }
  const income = roundCents(takeHomeTotal + otherTotal + depositCpf);

  const earned = Math.min(input.earnedIncomeRelief, income);
  const reliefLines: TaxDeductionLine[] = [];
  if (earned > 0) reliefLines.push({ group: "relief", label: "Earned Income", amount: earned });
  if (cpf > 0) reliefLines.push({ group: "relief", label: "Provident Fund/ Life Insurance", amount: cpf });
  const others = input.otherDeductions.filter((l) => l.amount > 0);
  reliefLines.push(...others.filter((l) => l.group === "relief"));

  const rawReliefs = roundCents(reliefLines.reduce((s, l) => s + l.amount, 0));
  const reliefs = Math.min(RELIEF_CAP, rawReliefs);
  const nonRelief = roundCents(
    others.filter((l) => l.group !== "relief").reduce((s, l) => s + l.amount, 0)
  );
  const deductions = roundCents(Math.min(income, reliefs + nonRelief));
  const chargeable = Math.max(0, roundCents(income - deductions));
  const { lines, grossTax } = computeResidentTax(chargeable, input.yearOfAssessment);
  const rebate = Math.min(grossTax, roundCents(Math.max(0, input.rebate || 0)));
  const tax = Math.max(0, roundCents(grossTax - rebate));

  return {
    incomeLines,
    deductionLines: [...others.filter((l) => l.group !== "relief"), ...reliefLines],
    income,
    employeeCpf: cpf,
    reliefs,
    reliefsCapped: rawReliefs > RELIEF_CAP,
    deductions,
    chargeable,
    computation: lines,
    grossTax,
    rebate,
    tax,
    monthly: roundCents(tax / 12),
  };
}
