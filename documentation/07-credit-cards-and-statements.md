# 07 — Credit cards and statements

Credit card features combine **card configuration**, **billing cycles**, **tracked spend** from expenses, and **statement payments** from cash accounts.

---

## Data model

| Table | Role |
|-------|------|
| `credit_cards` | User’s cards: statement day, due day, APR, rewards metadata |
| `financial_accounts` | Pay-from row per card (`account_type: credit_card`, `card_key`) |
| `card_statements` | One row per statement close date per card |
| `expenses` | Spend with `financial_account_id` = card’s financial account |
| `budget_transactions` | Optional mirror when expense paid from card (`expense_id` set) |

Sync on card save: [webapp/lib/financial-accounts/sync.ts](../webapp/lib/financial-accounts/sync.ts) (`syncCreditCardFinancialAccountsFromRows`).

On statements load, missing `financial_account_id` is backfilled the same way ([loadCardStatementsBundle](../webapp/lib/credit-cards/card-statements/load.ts)).

---

## Billing cycle rules

**Source:** [webapp/lib/cards/statement-cycle.ts](../webapp/lib/cards/statement-cycle.ts)

For **statement day** = 21:

- Statement **closes** on the 21st
- Cycle **starts** the day after the previous close (22nd of prior month)
- Cycle **ends** on the close date (21st) inclusive

Example: close `2026-05-21` → cycle `2026-04-22` … `2026-05-21`.

```mermaid
gantt
  title Billing cycle example statement day 21
  dateFormat YYYY-MM-DD
  section Cycle
  Spend period :active, 2026-04-22, 2026-05-21
  section Statement
  Close date :milestone, 2026-05-21, 0d
```

**Open cycle** (current period): `openCycleBounds(statementDay, today)` → `cycleStart`, `cycleEnd`, `statementClose`.

**Changing the statement day or due day** ([timeline.ts](../webapp/lib/credit-cards/card-statements/timeline.ts)): a card has one statement per calendar month.

- The newest statement moves to the new days if nothing is saved on it (no amount, minimum due, cashback or payment). If the new day hasn't come yet, it goes back to being the open cycle.
- Every other recorded statement keeps its dates. The next cycle starts the day after the last statement and ends on the new day.
- If a new card's statements are all blank and were created together, they all move (the day was entered wrongly).
- Cards changed before this rule can have two rows in a month; the one with saved data is used. The other stays in the table but is ignored.

**Spend assignment:** `statementCloseForSpend(spentAt, statementDay)` maps a transaction date to which statement it belongs (spend on close day counts toward that statement).

**Open cycle on statement day:** the statement closes on its close date, so on that day the open cycle is already the next one (the just-closed statement shows as carried forward, not new spend).

**Statement amount meaning** (`amount_includes_prior_balance`, migration 058):

- `true` ("Bank total", default for new entries): `actual_amount` is the bank's full balance, including the previous unpaid balance and any balance transfer. `carried_forward_in` is not added on top (`statementCarryIn`).
- `false` (rows saved before 058): `actual_amount` is new charges only; balance = `carried_forward_in` + `actual_amount`.

Interest-free BT inside a statement (`balanceTransferWithinStatement`) is the active BT outstanding, capped at the outstanding balance (bank total) or at the carried-forward balance (legacy). Only the non-BT remainder makes a statement overdue.

Stored on each `card_statements` row: `cycle_start_date`, `cycle_end_date`, `statement_close_date`, `payment_due_date`. Stale dates are corrected in `ensureStatementRows` when loading.

---

## Loading statements bundle

**API:** `GET /api/credit-cards/statements`  
**Core:** `loadCardStatementsBundle` in [webapp/lib/credit-cards/card-statements/load.ts](../webapp/lib/credit-cards/card-statements/load.ts)

Steps:

1. Ensure `financial_account_id` on all cards
2. `ensureStatementRows` — create/update last 12 statement closes per card
3. `buildCardSpendIndexMap` — aggregate spend by day per financial account ([webapp/lib/cards/statement-spend-index.ts](../webapp/lib/cards/statement-spend-index.ts))
4. For each card:
   - **Latest closed statement** — tracked spend in cycle, interest via `recomputeInterestForStatement`
   - **Open cycle** — `newSpend` = sum in current `cycleStart`…`cycleEnd`; carried forward + interest estimate

**Tracked spend** sums:

- `expenses` where `financial_account_id` matches and `spent_at` in range
- `budget_transactions` for same account where `expense_id IS NULL` and not income

Expense-linked budget rows are excluded to avoid double count (expense row already counted).

---

## UI surfaces

| Surface | Data |
|---------|------|
| Open cycle cards | `openCycles[]` — `newSpend`, `carriedForward`, `interestEstimate`, `daysLeftInCycle` |
| Statements table | `statements[]` — `actualAmount`, `trackedAmount`, `untrackedAmount`, pay/undo |
| Calendar (This Month) | `GET /api/credit-cards/calendar` |

**Client:** [webapp/hooks/useCardStatements.ts](../webapp/hooks/useCardStatements.ts), [webapp/components/tabs/TabCards.tsx](../webapp/components/tabs/TabCards.tsx).

**Refresh:** `expenses-changed` event + `visibilitychange` silent reload.

---

## Statement payment

**Pay:** `POST /api/credit-cards/statements/[id]/pay`  
Body: `{ amount, financialAccountId, clientRequestId? }` (cash financial account; `clientRequestId` makes a retry or double-click pay once)

[webapp/lib/credit-cards/card-statements/pay.ts](../webapp/lib/credit-cards/card-statements/pay.ts) validates the outstanding balance and cash, works out interest and the balance-transfer split (`planCardPayment`: the non-BT part first, then BT loans in due order), then calls `card_statement_pay` (migration 096), which does every write in one transaction:

1. Withdrawal on the linked savings account
2. The split taken off each balance-transfer `other_loans` row
3. `card_statements`: `amount_paid`, `paid_at`, `payment_savings_transaction_id` (latest payment)
4. A `card_statement_payments` row with the amount, the split (`bt_allocations`) and the request key

A failure at any step changes nothing. The function refuses if the statement or a BT loan changed since the app read it.

**Undo:** `DELETE .../pay?paymentTransactionId=<the statement's linked transaction>` — `card_statement_undo_payment` puts back the cash, exactly the stored BT split and the statement, in one transaction, and marks the payment `undone_at`. The statement then links to the previous payment, so several part-payments can be undone one by one. Undoing the same payment twice does nothing the second time. Deleting a card payment's cash row from the Transactions list undoes the whole payment the same way.

**Older payments** (before 096) were backfilled into `card_statement_payments`. Where the card's balance transfers had never been paid down, their split is known to be zero; otherwise it is unknown and undo refuses instead of guessing.

**Reimbursement credits** on a statement (`card_statement_credits`) store their BT split too (`card_statement_apply_credit` / `card_statement_reverse_credit`).

---

## Only the latest statement is outstanding

Once a newer statement closes, its amount already includes anything left unpaid (and any carried balance transfer) from earlier statements. Per card, only the **latest closed statement** can be paid or credited:

- `loadOutstandingStatements` returns at most one statement per card (the latest closed one, if unpaid). This feeds the reimbursement "Apply to statement" picker and Financial Health.
- `previewStatementOutstanding` / `applyReimbursementCreditToStatement` reject older statements ("superseded by a newer statement"). Reversing an existing credit is still allowed.
- Financial Health "Still to pay this month" (`cardUpcomingItems`) counts the latest statement per card, minus its balance-transfer portion, and only if it is due this month or overdue.

## User actions on statements

| Action | API | Effect |
|--------|-----|--------|
| Enter statement / min due | `PATCH .../statements/[id]` | Updates `actual_amount`, `minimum_due`; recomputes `tracked_amount` |
| Pay | `POST .../pay` | Cash out + statement paid fields |
| Undo pay | `DELETE .../pay` | Reverse withdrawal |

---

## Adding a balance transfer

New BTs (Debt → Other loans → Edit → Add balance transfer) must choose **Deposit into**: a cash account, or "No deposit". On first save (`createBtPrincipalAndDeposit` in `lib/other-loans/load.ts`, migration 059):

- The principal is posted as an expense on the source card (category `Balance transfer`, dated BT start, defaulting to today), so it shows in the card's tracked statement spend. Linked via `other_loans.bt_principal_expense_id` and kept in sync when the BT is edited.
- The principal is deposited into the chosen cash account (`bt_deposit_transaction_id`).
- The expense is excluded from budget and spending analytics (`isBtPrincipalExpense`) and from card interest while the BT promo is active (`loadBalanceTransferInterestExclusion`).
- Deleting the BT removes both. BTs saved before 059 have neither link and are unchanged.

## Cashback credited (migration 081)

Each statement has a **Cashback** field on Cards → Statements (`PATCH .../statements/[id]` with `cashbackAmount`; `null` clears it). Stored in `card_cashback`, one row per statement, dated on the statement close date. Logic: [webapp/lib/credit-cards/cashback.ts](../webapp/lib/credit-cards/cashback.ts).

- **No row** = not entered yet: cashback and hybrid cards show an "Enter cashback" badge. **0** = checked, none that month (often a missed minimum spend).
- Editable on paid statements too (only the cashback field; the statement amounts stay locked).
- **Doesn't change what's owed.** The bank total already has the cashback taken off. It is added back when working out *Untracked* (`actual − prior − tracked + cashback`), so it doesn't look like unrecorded spend.
- **Counts as income** in the built-in **Cashback** income category, in the month it was credited, without moving a cash account: added in `loadIncomeByYmForFlag` (cashflow additive income) and `GET /api/income/analytics` (shown against the card).
- **Totals:** `GET /api/credit-cards/cashback` → per card (this year, last 12 months, all time, statements logged, $0 months) and per month for the last 12 months; shown in the "Cashback earned" section of the Cards page.

## Reward caps (migration 091)

The **Reward caps** section on the Cards page shows spend against each card's bonus cap in its current cycle. Caps are the `caps` field in [sg-card-catalog.ts](../webapp/lib/cards/sg-card-catalog.ts), so a card must match a catalog entry. The calculation is in [reward-caps.ts](../webapp/lib/cards/reward-caps.ts).

| Card | Cycle | Caps |
|------|-------|------|
| UOB Preferred Visa | Calendar month | $600 contactless, $600 online |
| DBS Woman's World | Calendar month | $1,000 online |
| Singtel-UOB | Statement month (the card's statement day) | $300 contactless + online ($30 at 10%) and $250 Singtel/GOMO bills ($30 at 12%), once total card spend reaches $800 |

- **Payment type** is `expenses.payment_channel`: Contactless, Online, Singtel bill (Singtel and GOMO bills on the Singtel-UOB card only, migration 106) or Other (physical card, or spend that earns no bonus). It is set when adding an expense paid by card, with Edit in the Transaction details popup, or from the tracker's list of expenses without one. An Apple Pay tap with none set counts as Contactless.
- **Recurring payments** count once recorded. Set a payment type on an item under Recurring → Other Recurring → Edit (`recurring_subscriptions.payment_channel`, migration 105; e.g. Spotify is Online) and Record payment fills it in. Insurance, ILP, loan, Recurring Invest and Buy Now Pay Later payments are never asked for one: they count toward the minimum spend only and aren't listed as missing a type. Changing an item's payment type doesn't change payments already recorded.
- On the statement day itself, the cycle that closes that day is still shown, because spend that day belongs to it.
- All spend on the card counts toward the minimum, including spend with no payment type. Balance transfers don't.
- Amounts are what was charged: refunds and reimbursements don't reduce them. Imported card rows (no expense) count toward the minimum only.
- To track another card, add `caps` to its catalog entry.

## Annual fees (migration 112)

The **Annual fees** section on the Cards page shows when each card's fee is due and what happened to it each year. Dates: [annual-fee.ts](../webapp/lib/cards/annual-fee.ts). Loading and saving: [annual-fees.ts](../webapp/lib/credit-cards/annual-fees.ts).

- **Set up** per card: the fee (`credit_cards.annual_fee`, 0 = none), the approval date (`approved_on`) and whether that date is a guess. The form is prefilled from `annualFee` in the card catalog; a card the catalog lists at 0 needs no setting up. These are saved through their own route, so the whole-list card save never touches them.
- **Due date** is each anniversary of the approval date. The first year is assumed free.
- **Heads-up** is 30 days before. **Check** is 2 days after the first statement that closes on or after the anniversary. With no result 45 days after the check date, the fee becomes *Not recorded* and the next year's fee takes over.
- **Result** (`card_annual_fees.status`): waived, paid or card cancelled. Cancelled stops that card for good; clear the result to start again. Rows are keyed by `cycle_no` (the anniversary), not the calendar year, so correcting an approval date keeps them.
- A result is a record only. It doesn't add an expense or change a statement.
- **This Month** shows each fee on its due date, unless it was waived.
- **Telegram reminders** are sent by the [annual fee job](./09-development-guide.md#annual-fee-reminders).

## Card advisor (rewards)

[webapp/lib/finance/card-rewards.ts](../webapp/lib/finance/card-rewards.ts) + [webapp/lib/cards/sg-card-catalog.ts](../webapp/lib/cards/sg-card-catalog.ts) — recommends card for spend category; does not write to DB.

---

## Requirements for spend to count toward “New spend”

1. Expense (or orphan budget row) dated inside open `cycleStart`…`cycleEnd`
2. `financial_account_id` = that card’s linked financial account
3. User refreshes Credit Cards (or triggers `expenses-changed`) after adding expenses elsewhere

Existing expenses in range count; no re-entry required.

---

## Related

- [06-ledgers-and-transactions.md](./06-ledgers-and-transactions.md)
- [04-features.md](./04-features.md) — Credit Cards feature section
- [03-routes-and-api.md](./03-routes-and-api.md) — Card API list
