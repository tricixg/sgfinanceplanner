import { InlineKeyboard } from "grammy";
import type { CategoryBudgetSummary } from "@/lib/expenses/budget-summary";
import { POKER_CURRENCIES } from "@/lib/fx/currencies";
import type { PokerGame } from "@/lib/poker/types";
import type { AccountPickerOption } from "@/lib/telegram/accounts";
import type { TravelTripSummary } from "@/lib/travel/types";
import { fmtMoney, truncateLabel } from "@/lib/telegram/format";

const PAGE_SIZE = 8;
/** Telegram allows 100 buttons per message; leave room for the fixed ones. */
const MAX_ITEMS = 90;

export function skipNoteKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text("Skip note", "note:skip");
}

export function skipHoursKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text("Skip hours", "hours:skip");
}

function accountPickerButtonLabel(a: AccountPickerOption): string {
  if (a.accountType === "credit_card") {
    return truncateLabel(`${a.name} (card)`, 40);
  }
  if (a.balance != null) {
    return truncateLabel(`${a.name} — ${fmtMoney(a.balance)}`, 40);
  }
  return truncateLabel(`${a.name} (cash)`, 40);
}

export function accountPickerKeyboard(accounts: AccountPickerOption[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  kb.text("No account (skip ledger)", "acct:none").row();
  for (const a of accounts.slice(0, MAX_ITEMS)) {
    kb.text(accountPickerButtonLabel(a), `acct:${a.id}`).row();
  }
  kb.text("Cancel", "menu:main");
  return kb;
}

/** @deprecated Use accountPickerKeyboard */
export const cashAccountKeyboard = accountPickerKeyboard;

export function mainMenuKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("Log expense", "menu:expense")
    .text("Budget", "menu:budget")
    .row()
    .text("Poker session", "menu:poker")
    .text("Poker stats", "menu:poker_stats")
    .row()
    .text("Travel expense", "menu:travel");
}

export function backToMenuKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text("Back to menu", "menu:main");
}

export function expenseCategoryKeyboard(
  categories: CategoryBudgetSummary[],
  page: number
): InlineKeyboard {
  const kb = new InlineKeyboard();
  const start = page * PAGE_SIZE;
  const slice = categories.slice(start, start + PAGE_SIZE);

  for (const cat of slice) {
    const left = cat.remaining;
    const label = truncateLabel(`${cat.category} — ${fmtMoney(left)} left`, 40);
    kb.text(label, `exp:cat:${cat.budgetLineId}`).row();
  }

  const totalPages = Math.max(1, Math.ceil(categories.length / PAGE_SIZE));
  if (totalPages > 1) {
    if (page > 0) kb.text("◀ Prev", `exp:page:${page - 1}`);
    if (page < totalPages - 1) kb.text("Next ▶", `exp:page:${page + 1}`);
    kb.row();
  }
  kb.text("Cancel", "menu:main");
  return kb;
}

export function pokerPlayedAtKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("Now", "poker:played:now")
    .row()
    .text("Cancel", "menu:main");
}

export function pokerTypeKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("Cash game", "poker:cash")
    .text("Tournament", "poker:tour")
    .row()
    .text("Back", "menu:main");
}

export function pokerLocationsKeyboard(
  locations: Array<{ id: string; name: string }>,
  page = 0
): InlineKeyboard {
  const kb = new InlineKeyboard();
  const start = page * PAGE_SIZE;
  const slice = locations.slice(start, start + PAGE_SIZE);

  for (const loc of slice) {
    kb.text(truncateLabel(loc.name, 36), `poker:loc:${loc.id}`).row();
  }

  const totalPages = Math.max(1, Math.ceil(locations.length / PAGE_SIZE));
  if (totalPages > 1) {
    if (page > 0) kb.text("◀ Prev", `poker:loc:page:${page - 1}`);
    if (page < totalPages - 1) kb.text("Next ▶", `poker:loc:page:${page + 1}`);
    kb.row();
  }

  kb.text("Skip location", "poker:loc:skip").row();
  kb.text("＋ New location", "poker:loc:new").row();
  kb.text("Cancel", "menu:main");
  return kb;
}

export function pokerCurrencyKeyboard(page = 0): InlineKeyboard {
  const kb = new InlineKeyboard();
  const start = page * PAGE_SIZE;
  const slice = POKER_CURRENCIES.slice(start, start + PAGE_SIZE);

  for (const c of slice) {
    kb.text(truncateLabel(`${c.code} — ${c.label}`, 36), `poker:cur:${c.code}`).row();
  }

  const totalPages = Math.max(1, Math.ceil(POKER_CURRENCIES.length / PAGE_SIZE));
  if (totalPages > 1) {
    if (page > 0) kb.text("◀ Prev", `poker:cur:page:${page - 1}`);
    if (page < totalPages - 1) kb.text("Next ▶", `poker:cur:page:${page + 1}`);
    kb.row();
  }

  kb.text("Cancel", "menu:main");
  return kb;
}

export function pokerGamesKeyboard(games: PokerGame[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const g of games.slice(0, MAX_ITEMS)) {
    const stakes = `${g.smallBlind}/${g.bigBlind}`;
    kb.text(truncateLabel(`${g.name} (${stakes})`, 36), `poker:game:${g.id}`).row();
  }
  kb.text("＋ New game", "poker:game:new").row();
  kb.text("Cancel", "menu:main");
  return kb;
}

export function skipAnteKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text("Skip ante", "poker:ante:skip");
}

export function skipPlaceKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text("Skip place", "poker:tplace:skip");
}

export function skipEntriesKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text("Skip entries", "poker:tentries:skip");
}

export function pokerResultKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("Placed (ITM)", "poker:result:placed")
    .text("Busted", "poker:result:busted")
    .row()
    .text("Cancel", "menu:main");
}

export function travelYearKeyboard(years: number[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const y of years) {
    kb.text(String(y), `travel:year:${y}`).row();
  }
  kb.text("Cancel", "menu:main");
  return kb;
}

export function travelTripsKeyboard(trips: TravelTripSummary[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const t of trips.slice(0, MAX_ITEMS)) {
    const label = truncateLabel(
      `${t.name} (${fmtMoney(t.spent)}/${fmtMoney(t.budgeted)})`,
      40
    );
    kb.text(label, `travel:trip:${t.id}`).row();
  }
  if (trips.length === 0) {
    kb.text("(no trips — use web app)", "menu:main").row();
  }
  kb.text("Cancel", "menu:main");
  return kb;
}

export function travelSubcategoryKeyboard(
  subs: Array<{ id: string; subCategory: string }>
): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const s of subs) {
    // The row id: names can exceed the 64-byte limit, and the id also says which trip.
    kb.text(truncateLabel(s.subCategory, 40), `travel:sub:${s.id}`).row();
  }
  kb.text("Cancel", "menu:main");
  return kb;
}
