import type { AppRouteId } from "@/lib/nav-config";

/**
 * Emoji used as decoration next to text (page titles, category names, empty states).
 * They never carry meaning on their own, so render them with `aria-hidden`.
 */
export const PAGE_EMOJI: Record<AppRouteId, string> = {
  dashboard: "👋",
  health: "💪",
  thisMonth: "📅",
  thisMonthCashflow: "💸",
  budget: "💰",
  pastCashflow: "📊",
  savings: "🎯",
  now: "📈",
  year: "🔮",
  fire: "🔥",
  bto: "🏠",
  expenses: "🧾",
  recurring: "🔁",
  transactions: "📜",
  travel: "✈️",
  miles: "🌏",
  poker: "🃏",
  benefits: "🎁",
  oncall: "📟",
  content: "🎬",
  tax: "🏛️",
  cashAccounts: "🏦",
  cards: "💳",
  wealth: "🌱",
  insurance: "☂️",
  cpf: "🏖️",
  debt: "⛓️",
  me: "🙂",
};

export const DEFAULT_CATEGORY_EMOJI = "🏷️";

/** First match wins, so put specific words above general ones. */
const CATEGORY_RULES: [RegExp, string][] = [
  [/\b(grocer|supermarket|fairprice|ntuc|sheng siong)/i, "🛒"],
  [/\b(coffee|kopi|cafe|café|bubble tea|bbt)\b/i, "☕"],
  [/\b(food|dining|eat|meal|lunch|dinner|breakfast|hawker|restaurant|makan)/i, "🍽️"],
  [/\b(taxi|grab|gojek|cab)\b/i, "🚕"],
  [/\b(car|petrol|parking|erp|fuel)\b/i, "🚗"],
  [/\b(transport|mrt|bus|commut|ez-?link|simplygo)/i, "🚇"],
  [/\b(travel|holiday|flight|trip|vacation)/i, "✈️"],
  [/\b(loan|debt|mortgage|instalment|installment|buy now pay later|bnpl)/i, "🏦"],
  [/\b(insurance|premium)/i, "☂️"],
  [/\b(ilp|invest|stock|etf)/i, "📈"],
  [/\b(emergency|saving)/i, "🪙"],
  [/\b(tax|iras)\b/i, "🏛️"],
  [/\b(phone|mobile|telco|internet|broadband|communication)/i, "📱"],
  [/\b(subscription|netflix|spotify|streaming)/i, "📺"],
  [/\b(utilit|electric|water|gas|power)/i, "💡"],
  [/\b(pet|dog|cat|vet)s?\b/i, "🐾"],
  [/\b(baby|child|kid|infant)/i, "🧸"],
  [/\b(family|parent|allowance)/i, "👪"],
  [/\b(household|home|house|rent|furniture|renovation)\b/i, "🏠"],
  [/\b(gym|fitness|sport|yoga)/i, "🏋️"],
  [/\b(health|medical|doctor|dental|clinic|medicine)/i, "🩺"],
  [/\b(beauty|hair|skincare|cosmetic|nail)/i, "💅"],
  [/\b(cloth|fashion|shoe)/i, "👕"],
  [/\b(gift|present|ang ?bao|wedding|donation|charity)/i, "🎁"],
  [/\b(education|course|school|tuition|book)/i, "📚"],
  [/\b(entertainment|movie|game|gaming|concert|fun|hobby|hobbies)\b/i, "🎮"],
  [/\b(shopping|personal)/i, "🛍️"],
  [/\b(living|variable|lifestyle)/i, "🛒"],
  [/\b(work|office)\b/i, "💼"],
];

/**
 * Emoji for a free-text category name. Returns null when the name already starts
 * with one, so a user's own emoji is never doubled up.
 */
export function categoryEmoji(name: string | null | undefined): string | null {
  const text = (name ?? "").trim();
  if (/^(\p{Extended_Pictographic}|\p{Regional_Indicator})/u.test(text)) return null;
  return CATEGORY_RULES.find(([re]) => re.test(text))?.[1] ?? DEFAULT_CATEGORY_EMOJI;
}

/** Greeting for an hour of the day (0–23). */
export function greetingForHour(hour: number): string {
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 18) return "Good afternoon";
  return "Good evening";
}

export type BudgetCue = { emoji: string; label: string; tone: "good" | "watch" | "risk" };

/**
 * Status for one budget category. Fixed lines reach 100% by design, so only
 * flexible "spend" lines get the early warning.
 */
export function budgetCue(spent: number, allocated: number, lineType: string): BudgetCue | null {
  if (allocated <= 0) return null;
  if (spent > allocated) return { emoji: "🚨", label: "Over budget", tone: "risk" };
  if (lineType === "spend" && spent >= allocated * 0.9) {
    return { emoji: "⚠️", label: "Close to limit", tone: "watch" };
  }
  return { emoji: "✅", label: "On track", tone: "good" };
}
