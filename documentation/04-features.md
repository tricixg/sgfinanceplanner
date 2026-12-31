# 04 — Features by navigation area

Organized to match [webapp/lib/nav-config.ts](../webapp/lib/nav-config.ts). Each section lists UI, APIs, core `lib/` modules, and primary database tables.

---

## Overview

### Dashboard (`/dashboard`)

**Purpose:** Landing page. Answers, for a chosen period: how much came in, how much went out, what is left, where it went, and how that is trending. It summarises; the detail stays on Past Cashflow, Expenses and Transaction history, which each card links to.

| Layer | Location |
|-------|----------|
| UI | [DashboardPage.tsx](../webapp/components/dashboard/DashboardPage.tsx), [CashflowTrendChart.tsx](../webapp/components/dashboard/CashflowTrendChart.tsx), [BudgetCard.tsx](../webapp/components/dashboard/BudgetCard.tsx), [RecentActivityCard.tsx](../webapp/components/dashboard/RecentActivityCard.tsx), [FirePlannerCard.tsx](../webapp/components/dashboard/FirePlannerCard.tsx) (link to `/fire`; summarises the saved plan from `prefs.firePlanner` without running the projection) |
| Hook | [useCashflowAnalytics.ts](../webapp/hooks/useCashflowAnalytics.ts) |
| APIs (existing, unchanged) | `/api/income/analytics`, `/api/spending/analytics?scope=all`, `/api/expenses/summary`, `/api/transactions` |
| lib | [webapp/lib/dashboard/cashflow.ts](../webapp/lib/dashboard/cashflow.ts) |

Metric definitions:

- **Income** — deposits with an income category, excluding reimbursements (`analyticsTrueIncome`, the Past Cashflow default).
- **Spending** — all recorded spending net of reimbursements (`scope=all`): budget categories plus recurring debt, insurance, ILP, subscription, instalment and investment payments.
- **Net cash flow** — income − spending. **Savings rate** — net ÷ income (shown as "—" when there is no income).
- **Date range** — This month, Last month, 3M, 6M, YTD, 12M. Each is compared with the equal-length period before it. Analytics are requested in fixed 6-month windows and cached, matching the size of the existing Past Cashflow requests.
- **Budget** card follows the month you step to in Month view (current month in other ranges) and uses the same totals as the Expenses page for that month.

### Financial Health (`/financial-health`)

**Purpose:** The balance-sheet and resilience view: what you own and owe, how long cash would last, how heavy commitments are, and progress towards goals. Deliberately does not repeat the Dashboard's period cash-flow figures.

| Layer | Location |
|-------|----------|
| UI | [FinancialHealthPage.tsx](../webapp/components/health/FinancialHealthPage.tsx), [NetWorthTrendChart.tsx](../webapp/components/health/NetWorthTrendChart.tsx) |
| Data | `useAppData` (profile, loans, holdings, net worth snapshots), `usePageSavings`, `useCardStatements`, `useOutstandingCardStatements`, `useCashflowAnalytics`, `GET /api/recurring?ym=` |
| lib | [webapp/lib/dashboard/health.ts](../webapp/lib/dashboard/health.ts), [webapp/lib/finance/wealth.ts](../webapp/lib/finance/wealth.ts) |

Metric definitions:

- **Net worth** — `wealthSummary()` with personal cash only and every liability deducted, i.e. the Cash Accounts figure with all liabilities ticked. The trend uses month-end `net_worth_snapshots` plus today's live figure.
- **Emergency runway** — personal cash ÷ average monthly spending over the last three complete months.
- **Savings rate** — net ÷ income over the same three months.
- **Debt repayments** — `computedDebtMonthly()` ÷ `stableTakeHome()`.
- **Recurring commitments** — this month's recurring rows excluding investments ÷ take-home.
- **Still to pay this month** — unpaid recurring rows plus outstanding card statements.

Status pills (Healthy / Watch / At risk) use rule-of-thumb thresholds defined in `lib/dashboard/health.ts`; they are a guide, not advice.

### Past Cashflow (`/past-cashflow`)

**Purpose:** Past spending and income in detail, by month, category, card and account.

**Daily calendar:** each day of the chosen month shows its income and expenses in whole dollars, with exact month totals below. It uses the same rows as the monthly tables, so it follows the page's View (discretionary or all spending) and "Include reimbursements" settings. A day opens its transactions.

**Monthly comparison:** Spending by category and Income by category each show one month's total per category, with a marker for the month before, and step month by month. Both use the shared `MonthCompareChart`.

| Layer | Location |
|-------|----------|
| UI | [TabPastCashflow.tsx](../webapp/components/tabs/TabPastCashflow.tsx), [DailyCashflowCalendar.tsx](../webapp/components/cashflow/DailyCashflowCalendar.tsx), [MonthCompareChart.tsx](../webapp/components/cashflow/MonthCompareChart.tsx) |
| APIs | `/api/spending/analytics`, `/api/income/analytics` (`daily` holds the per-day totals) |
| lib | [webapp/lib/spending/analytics.ts](../webapp/lib/spending/analytics.ts), [webapp/lib/income/analytics.ts](../webapp/lib/income/analytics.ts) |

### This Month (`/this-month`)

**Purpose:** Monthly calendar with statement due amounts, recurring events, and card cycle context.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabThisMonth.tsx](../webapp/components/tabs/TabThisMonth.tsx) |
| APIs | `/api/summary`, `/api/credit-cards/calendar`, `/api/recurring-subscriptions` |
| lib | [webapp/lib/finance/calendar.ts](../webapp/lib/finance/calendar.ts), [webapp/lib/recurring/calendar-events.ts](../webapp/lib/recurring/calendar-events.ts), [webapp/lib/credit-cards/card-statements/calendar-load.ts](../webapp/lib/credit-cards/card-statements/calendar-load.ts) |
| Tables | `credit_cards`, `card_statements`, `loans`, `recurring_subscriptions` |

### This Month Cashflow (`/this-month-cashflow`)

**Purpose:** Two running lists: what is left of this month's cash after bills, and of next month's pay.

- **This month** — cash now, plus or minus expected claims and money set aside, less bills due before payday. **Next month** — pay, plus or minus what the first list ends on, less commitments, less bills due after payday.
- "Payday" is the one in next month: with pay on the 15th, December's list holds bills due before 15 Jan and January's holds those due from 15 Jan.
- What is left this month (or the shortfall) carries into next month automatically.
- Each section shows the sum it adds or takes away (with money in and out split when it has both), and each total shows its working, e.g. `$5,000.00 - $1,829.50`.
- Lines are typed as `+50 dinner claim` or `phone 80.50`; several lines can be pasted at once. Unticked lines are left out of the sums.
- Card bills fill in by themselves: each unpaid statement uses the statement due keyed in on Credit Cards (after cashback, less payments), or, for a card with a linked 0% balance transfer, the new spend tracked in that statement (less payments), and goes in this month (due before payday) or next month (after) by due date. Open cycles due before the following payday show as next month's "spent so far". They are ordinary lines: a name or amount typed over is kept (with a "Use card amount" button to go back), and a removed one stays away until brought back.
- **Start <month>** rolls the lists forward after payday, keeping the pay and outgoing commitments for the month after.

| Layer | Location |
|-------|----------|
| UI | [TabThisMonthCashflow.tsx](../webapp/components/tabs/TabThisMonthCashflow.tsx), [CashPlanCard.tsx](../webapp/components/cashflow/CashPlanCard.tsx) |
| APIs | `/api/state` (PATCH, `prefs.cashPlan`), `/api/accounts`, `/api/credit-cards/statements`, profile via `useAppData` |
| lib | [webapp/lib/cash-plan/plan.ts](../webapp/lib/cash-plan/plan.ts), [card-dues.ts](../webapp/lib/cash-plan/card-dues.ts) |

---

## Planning

### Budget (`/budget`)

**Purpose:** Take-home vs budget categories per month; links to loans/insurance from other tabs.

- Budgets are **monthly snapshots**. A month stepper (Prev / Next / This month) shows any past month read-only; only the **current and next month** are editable (enforced in the UI and the API, Singapore time).
- A month nobody has saved **inherits** the latest earlier snapshot (or the earliest one if none is earlier). Saving creates that month's own snapshot and leaves other months untouched.
- Each saved month also records the **gross monthly salary** at save time (`budget_months.monthly_salary`); take-home for a month is derived from it, so past months show the income they were planned with. Months without a snapshot inherit the latest earlier salary.
- Categories keep one id in `budget_lines`; name and type are global, amount/order/presence are per month (`budget_months`, `budget_line_months`).
- A user with no saved budget gets the default categories at $0 on first load ([webapp/lib/budget/seed.ts](../webapp/lib/budget/seed.ts)). Travel and Tax & Misc Fees are among them because trips, balance transfer charges and income tax file spending under them. Categories removed later are not added back, except Travel, which opening Travel restores.
- Travel and Tax & Misc Fees can be **renamed**: the app finds them by `budget_lines.system_key`, not by name ([webapp/lib/budget/system-lines.ts](../webapp/lib/budget/system-lines.ts)). Trip expenses are the ones linked to the Travel line. Removing either from the budget keeps its row, so its expenses stay linked.
- **Savings row:** Amount is the goals' monthly contributions. Used is the net amount of the user's own transactions tagged with a savings goal that month (Singapore time), across accounts, pools and funds ([webapp/lib/savings/monthly-saved.ts](../webapp/lib/savings/monthly-saved.ts), returned as `savedToGoals` by `/api/expenses/summary`). Money moved without a goal doesn't count, whatever account it is in.
- Pure logic: [webapp/lib/budget/monthly.ts](../webapp/lib/budget/monthly.ts) (resolver, editable window) and [webapp/lib/budget/save-plan.ts](../webapp/lib/budget/save-plan.ts) (save planner).
- Expenses, the Dashboard budget card, Past Cashflow variance, the Now table, the 5-year projection and the Telegram bot all use the budget that applies to the month in question.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabBudgetSavings.tsx](../webapp/components/tabs/TabBudgetSavings.tsx) |
| APIs | `/api/budget-lines`, `/api/state`, `/api/profile` |
| lib | [webapp/lib/finance/budget.ts](../webapp/lib/finance/budget.ts), [webapp/lib/budget/load.ts](../webapp/lib/budget/load.ts) |
| Tables | `budget_lines`, `budget_months`, `budget_line_months`, `user_finance_profile` |

### Savings & Goals (`/savings`)

**Purpose:** Personal accounts, household pools, goals, pool transactions.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabSavings.tsx](../webapp/components/tabs/TabSavings.tsx) |
| APIs | `/api/savings`, `/api/savings/pools/[id]/transactions` |
| lib | [webapp/lib/savings/load-bundle.ts](../webapp/lib/savings/load-bundle.ts), [webapp/lib/savings/ledger.ts](../webapp/lib/savings/ledger.ts) |
| Tables | `user_savings_accounts`, `savings_pools`, `savings_goals`, `savings_transactions` |

**Archiving goals:** a goal that has reached its target shows an Archive button; Edit offers Archive for any goal. Archived goals keep their saved amount and history and can be restored from the "archived goals" list. They are left out of goal totals, goal pickers and the Financial Health card, and stop counting in the monthly savings plan from the month they were archived.

### 5-Month Cashflow (`/now`)

**Purpose:** Forward cashflow with fixed spend, debt, insurance, surplus allocation.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabNow.tsx](../webapp/components/tabs/TabNow.tsx) |
| lib | [webapp/lib/finance/cashflow.ts](../webapp/lib/finance/cashflow.ts), [webapp/lib/income/hybrid-cashflow.ts](../webapp/lib/income/hybrid-cashflow.ts) |
| APIs | `/api/cashflow/additive-income`, domain data via `useAppData` |

### 5-Year Projection (`/year`)

**Purpose:** Long-term wealth scenarios using budget, CPF, investments.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabYear.tsx](../webapp/components/tabs/TabYear.tsx) |
| lib | [webapp/lib/finance/projections.ts](../webapp/lib/finance/projections.ts), [webapp/lib/finance/wealth.ts](../webapp/lib/finance/wealth.ts) |

### FIRE Planner (`/fire`)

**Purpose:** When the user could retire early in Singapore: FIRE numbers (Lean, Regular, Fat, Coast, Barista), investment and CPF projections, SRS, and the bridge from the retirement age to CPF LIFE. Full reference: [11-fire-planner.md](./11-fire-planner.md).

| Layer | Location |
|-------|----------|
| UI | [components/fire/](../webapp/components/fire/) (`FirePage` + one file per view, `shared.tsx`) |
| Data | `useFireData` (`wealthSummary`, `usePageSavings`, `useCardStatements`, `useCashflowAnalytics` over 12 months, Budget investing), `useFirePlan` (`prefs.firePlanner`), `useBtoPlannerData` (the BTO planner's prefs and payments) |
| lib | [webapp/lib/fire/](../webapp/lib/fire/) — pure calculation layer with tests |

Plan inputs are stored in `dashboard_state.data.prefs.firePlanner`; CPF balances are edited in CPF Outlook: the planner links to `/cpf?edit=balances&from=fire` ([cpf-links.ts](../webapp/lib/app/cpf-links.ts)), which opens the balance editor and offers a link back. No new tables.

The **BTO & home** view reads the BTO planner's plan through `resolveBtoPlan()` ([bto-plan.ts](../webapp/lib/finance/bto-plan.ts)), the same function the BTO tab uses, so the two can't disagree. BTO changes (on the BTO tab, or in the FIRE what-if, saved back to the BTO planner) recalculate the FIRE projection. See [11-fire-planner.md § BTO planner integration](./11-fire-planner.md#bto-planner-integration).

### BTO Planner (`/bto`)

**Purpose:** Flat price, grants, loan, downpayment, cash required. A **Payments** section is where BTO payments are logged (stage → item → amount → CPF OA or cash; the option fee is cash-only, grants are CPF-only), reconciled against each stage's bills (Booking, Sign AFL, Key collection, Mortgage) at gross CPF-statement amounts, and deleted from the household payment history (your own rows; your partner manages theirs). Logged payments also feed the projection: bills already paid aren't drawn again, and grant credits still in OA aren't double-counted.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabBTO.tsx](../webapp/components/tabs/TabBTO.tsx), [BtoPaymentsPanel.tsx](../webapp/components/bto/BtoPaymentsPanel.tsx) |
| lib | [webapp/lib/finance/bto.ts](../webapp/lib/finance/bto.ts), [bto-plan.ts](../webapp/lib/finance/bto-plan.ts) (`resolveBtoPlan`: the plan as the BTO tab and the FIRE planner both see it), [bto-reconcile.ts](../webapp/lib/finance/bto-reconcile.ts) |
| Storage | `user_finance_profile.bto_planner` (jsonb), `cpf_transactions` (BTO-tagged rows) |

---

## Tracking

### Expenses (`/expenses`)

**Purpose:** Monthly budget vs actual by category; manual spend entry with pay-from account. Allocations come from that month's budget (budgets are per month).

- **Move to next month** on an expense counts it in next month's budget for the same category; **Undo** brings it back. A category over budget suggests it, and the add form offers a checkbox when the amount would take the category over. Whole items only, one month ahead only; recurring, loan, insurance and tax payments can't be moved. The date stays the same (see [06](./06-ledgers-and-transactions.md#expense-summary-budget-vs-actual)).

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabExpenses.tsx](../webapp/components/tabs/TabExpenses.tsx), [CategoryBudgetCard.tsx](../webapp/components/expenses/CategoryBudgetCard.tsx) |
| APIs | `GET /api/expenses/summary?ym=`, `POST/DELETE /api/expenses` |
| lib | [webapp/lib/expenses/budget-summary.ts](../webapp/lib/expenses/budget-summary.ts), [ledger-sync.ts](../webapp/lib/expenses/ledger-sync.ts) |
| Tables | `expenses`, `budget_lines`, `budget_transactions` (imports only in summary) |

See [06-ledgers-and-transactions.md](./06-ledgers-and-transactions.md).

### Recurring (`/recurring`)

**Purpose:** Mark debt, insurance, ILP, and custom subscription payments paid each month.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabRecurring.tsx](../webapp/components/tabs/TabRecurring.tsx), [RecordRecurringPaymentForm.tsx](../webapp/components/expenses/RecordRecurringPaymentForm.tsx) |
| APIs | `/api/recurring?ym=`, `/api/recurring-subscriptions`, `POST /api/expenses` (auto payment) |
| lib | [webapp/lib/recurring/build-rows.ts](../webapp/lib/recurring/build-rows.ts), [webapp/lib/expenses/auto-payment.ts](../webapp/lib/expenses/auto-payment.ts) |
| Tables | `expenses` (auto_category), `loans`, `insurance_policies`, `ilp_policies`, `recurring_subscriptions` |

### Transaction history (`/transactions`)

**Purpose:** Unified, filterable list of savings, budget, and expense records.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/savings/TransactionsHistoryPage.tsx](../webapp/components/savings/TransactionsHistoryPage.tsx) |
| API | `GET /api/transactions`, PATCH/DELETE/reimburse on `[recordType]/[id]` |
| lib | [webapp/lib/transactions/unified.ts](../webapp/lib/transactions/unified.ts), [webapp/lib/transactions/actions.ts](../webapp/lib/transactions/actions.ts) |

### Travel (`/travel`, `/travel/[id]`)

**Purpose:** Trips with per-category budgets and linked expenses.

| Layer | Location |
|-------|----------|
| UI | [TabTravel.tsx](../webapp/components/tabs/TabTravel.tsx), [TabTravelTrip.tsx](../webapp/components/tabs/TabTravelTrip.tsx) |
| APIs | `/api/travel/trips`, budgets, expenses |
| lib | [webapp/lib/travel/](../webapp/lib/travel/) |
| Tables | `travel_trips`, `travel_trip_budgets`, `expenses` (via trip API) |

- Trip expenses are linked to their trip by `expenses.travel_trip_id`. One with no link, such as a "Japan - Flights" note typed in Transactions, goes to the trip its note names ([webapp/lib/travel/trip-link.ts](../webapp/lib/travel/trip-link.ts)). Editing a note in Transactions so it no longer names its trip takes the expense out of that trip.
- Trip names must be unique (ignoring case): creating or renaming a trip to a name already in use is refused. Renaming a trip also updates the name in its expenses' notes.

### Miles Tracker (`/miles`)

**Purpose:** KrisFlyer miles and card points (DBS Woman's World, DBS Altitude, UOB UNI$) logged as lots with the month earned and the month they expire. Works out when to convert each card's points (whole 5,000-point blocks, before they expire; DBS points count together across cards, UOB cards share one balance; converted miles get 36 months) and how many miles you could redeem each month.

- **Logging:** KrisFlyer by month earned (expiry defaults to 36 months on); Woman's World by expiry month, copied from the DBS app (the figure replaces that month's amount); Altitude as points added (no expiry); UOB as the UNI$ balance from the UOB app (an increase is dated today and goes into today's quarter, expiring 24 months after it ends; a decrease comes off the oldest UNI$). UOB lots with a known expiry can also be added directly when setting up.
- **Conversions and redemptions** take points from the soonest-expiring lots first (a DBS conversion draws on Woman's World and Altitude together, Altitude last) and can be undone (a conversion only after any redemption that used its miles).
- **Conversion fee:** logging a conversion also adds its fee as an expense on the credit card picked (amount, date and budget category can be changed, or skipped). Undoing the conversion removes the expense.
- **Plan:** a month-by-month simulation converts expiring card points in their expiry month, tops up the last DBS block with Altitude points only when Woman's World points would otherwise expire, flags leftovers below a block ("earn 500 more before 30 Sep 2028"), and compares against never converting. Optional projected earning per programme.

| Layer | Location |
|-------|----------|
| UI | [TabMiles.tsx](../webapp/components/tabs/TabMiles.tsx), [components/miles/](../webapp/components/miles/) (validity timeline, redemption chart, log panel, activity, ledger) |
| API | `GET/POST /api/miles` |
| lib | [webapp/lib/miles/](../webapp/lib/miles/) — `programs.ts` (rules), `plan.ts` (simulation, to-dos, insights), `ledger.ts` (actions → 078 functions, pooled DBS conversion in 108) |
| Tables | `miles_lots`, `miles_activity`, `miles_activity_lots`; chart settings in `user_finance_profile.miles_planner` |

### Poker (`/poker`, `/poker/stats`)

**Purpose:** Session log, venues, game types, optional cash ledger link, statistics.

| Layer | Location |
|-------|----------|
| UI | [TabPoker.tsx](../webapp/components/tabs/TabPoker.tsx), [PokerStatsPage.tsx](../webapp/components/poker/PokerStatsPage.tsx) |
| APIs | `/api/poker`, `/api/poker/stats`, games, locations |
| lib | [webapp/lib/poker/](../webapp/lib/poker/), [ledger-sync.ts](../webapp/lib/poker/ledger-sync.ts) |
| Tables | `poker_sessions`, `poker_locations`, `poker_games`, `savings_transactions` |

---

## Accounts

### On-call tracker (`/oncall`)

**Purpose:** Log on-call stretches (from/to dates, daily rate) and see extra take-home and employee/employer CPF, YTD or lifetime. Payslip payments are recorded against stretches, including part of a stretch (e.g. 3 of 5 days), with the rest left as awaiting payment. A payment adds a deposit to the chosen cash account under your existing On-call allowance income category (picked by name; any category can be chosen), or, when marked "already deposited", only marks the days as paid.

**First use:** with nothing recorded and no matching income category, the page shows only a button that adds **On-call allowance** ([IncomeCategorySetup.tsx](../webapp/components/income/IncomeCategorySetup.tsx)).

| Layer | Location |
|-------|----------|
| UI | [TabOncall.tsx](../webapp/components/tabs/TabOncall.tsx), [components/oncall/](../webapp/components/oncall/) |
| APIs | `/api/oncall`, `/api/oncall/settings`, `/api/oncall/entries`, `/api/oncall/payments` |
| lib | [webapp/lib/oncall/](../webapp/lib/oncall/) — `calc.ts` (days, CPF, summary), `load.ts` (DB + deposits) |
| Tables | `oncall_settings`, `oncall_entries`, `oncall_payments`, `oncall_payment_items`, `savings_transactions` |

---

### Content tracker (`/content`)

**Purpose:** Brand and creator jobs from brief to payout (replaces a Notion database). Each job has one stage (KIV, waiting for item, to do, filmed, edited, posted, done, cancelled), platforms, dates, a fee in its own currency or product barter, notes and a video checklist. Overdue is worked out from the next date its stage hasn't passed. Each job can name its brand; without one, the job name stands for it.

The page has three views. **Overview**: total earned for a year or all time split into brand jobs and commission, what is still to come, earnings by month or year, what to do next, and earnings by brand. **Brand jobs**: a board (to do, filmed or edited, waiting to be paid, latest finished), a searchable and sortable list of all jobs, a timeline by posting date, and the payouts.

**What counts as earned:** payouts at the amount received (split over their jobs by fee for the brand totals), S$ jobs marked as already paid at their fee, and paid commission weeks. A paid job without a payout is dated by its payment date, else its own date.

A **payout** is SGD received and can cover several jobs. Recording one always adds an income deposit to a cash account. Payouts backfilled from before the page existed point at a deposit that was already in the app (`created_deposit` false). Deleting a payout makes its jobs unpaid again and removes the deposit only if the payout created it. "Already paid" on a job (backfilled jobs only) marks it received with no payout; it is not offered on new jobs. Fees in different currencies are never added together, and cancelled or barter jobs never count as earnings.

**Shopee commission** (third view): one row per weekly affiliate bill, Monday to Sunday, with a chart by week or month. Logging a week adds its deposit in the same step: pick the date, account and income category (Content Creation by default). Choose "Not paid yet" for a week Shopee has only billed, then record its payment later. One deposit can cover several weeks. Commission is kept apart from job pay: when Shopee pays both on one bill, the job part is recorded as a job payout and only the rest is logged here.

**First use:** with nothing recorded and no matching income category, the page shows only a button that adds **Content Creation** ([IncomeCategorySetup.tsx](../webapp/components/income/IncomeCategorySetup.tsx)).

| Layer | Location |
|-------|----------|
| UI | [TabContent.tsx](../webapp/components/tabs/TabContent.tsx), [components/content/](../webapp/components/content/) |
| APIs | `/api/content`, `/api/content/jobs`, `/api/content/payouts`, `/api/content/commissions` |
| lib | [webapp/lib/content/](../webapp/lib/content/) — `calc.ts` (deadlines, board, list), `earnings.ts` (what was received), `load.ts` (DB + deposits) |
| Tables | `content_jobs`, `content_videos`, `content_payouts`, `content_commissions`, `savings_transactions` |

---

### Income Tax (`/tax`)

**Purpose:** One record per Year of Assessment, laid out like the IRAS notice: income lines, deductions (expenses, donations, reliefs), chargeable income, the resident tax computation (YA 2017–2023 and YA 2024+ rates; shown as an estimate next to the notice's figure), rebate and tax payable with its due date. The payment plan is GIRO instalments (built by splitting the tax evenly with the last instalment taking the rounding difference, e.g. 11 × 60.45 + 57.42, then editable) or one payment. The plan table shows amount, paid, balance and status per month.

Each month's instalment appears on **Recurring** in the **Income Tax** table, where it is recorded like other recurring payments: an ordinary expense in the YA's budget category ("Tax & Misc Fees" by default), paid from the chosen account, linked by `expenses.tax_instalment_id`. Undo deletes that expense. **Mark paid** instead marks an instalment paid without any transaction (for payments made before using the app); Undo clears the mark. Deleting a YA keeps its payment expenses (unlinked).

**Estimate YA N** (next to "+ Year of Assessment"; N = this year + 1) estimates next year's tax from income recorded in the app for the income year (calendar N − 1). Income categories are ticked as taxable in the panel (saved to `income_categories.taxable`); their deposits for the year are added up, leaving out reimbursement-linked deposits. Per category, "Take-home" adds back employee CPF (deposits are pay after CPF; CPF is only due on the first $102,000 a year) and "Full year" scales up from the months recorded (off by default once income not in the app is entered). Income not in the app (e.g. payslips from before using the app) is saved per income year in `tax_income_extras` as gross pay plus employee CPF; it adds to income and its CPF to CPF relief without moving any balance. Deductions: earned income relief and the employee CPF rate by age (date of birth on Me), CPF relief equal to the CPF added back, and donations/other reliefs carried over from the latest YA; reliefs are capped at $80,000. YA 2024+ resident rates; no rebate is assumed unless entered. "Save as YA N" stores the estimate as a YA with no payment plan, to update from the notice.

**Tax-saver** (a section under the estimate) shows what CPF cash top-ups (self $8,000, family $8,000), SRS ($15,300 for citizens and PRs) and IPC donations (deducted at 2.5×) made by 31 December would save. Each figure is the difference between two `estimateTax` runs, so tax bands, rebate and the $80,000 relief cap apply. Deduction lines already entered use up their option's limit (matched by label), and a top-up to yourself is also limited by the space left in SA (Full Retirement Sum) and MediSave (Basic Healthcare Sum). It names the tax band the next dollar saves in and says when the saving is small for money that gets locked up. Nothing is stored: "Add to deductions" copies the amounts into the estimate's deduction lines.

| Layer | Location |
|-------|----------|
| UI | [TabTax.tsx](../webapp/components/tabs/TabTax.tsx), [components/tax/](../webapp/components/tax/) (`TaxRecurringTable` is on the Recurring tab) |
| APIs | `GET/POST /api/tax`, `DELETE /api/tax/[id]`; payments via `POST /api/expenses` with `taxInstalmentId` |
| lib | [webapp/lib/tax/](../webapp/lib/tax/) — `calc.ts` (chargeable income, tax bands, instalment plan, month rows), `estimate.ts` (next year's estimate), `saver.ts` (tax-saver), `load.ts` (DB) |
| Tables | `tax_assessments`, `tax_instalments`, `expenses` |

---

### Cash Accounts (`/cash-accounts`)

**Purpose:** Personal bank/cash jars, balances, transfers, net worth slice.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabCashAccounts.tsx](../webapp/components/tabs/TabCashAccounts.tsx) |
| APIs | `/api/accounts`, `/api/accounts/[id]/transactions` |
| lib | [webapp/lib/savings/ledger.ts](../webapp/lib/savings/ledger.ts) |
| Tables | `user_savings_accounts`, `savings_transactions` |

### Credit Cards (`/cards`)

**Purpose:** Card portfolio, SG rewards catalog advisor, statement cycles, tracked vs actual spend, payments, annual fee dates and results.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabCards.tsx](../webapp/components/tabs/TabCards.tsx) |
| APIs | `/api/credit-cards`, `/api/credit-cards/statements`, statement pay/undo |
| lib | [webapp/lib/credit-cards/](../webapp/lib/credit-cards/), [webapp/lib/cards/](../webapp/lib/cards/), [webapp/lib/finance/card-rewards.ts](../webapp/lib/finance/card-rewards.ts) |
| Tables | `credit_cards`, `card_statements`, `card_annual_fees`, `financial_accounts` |

See [07-credit-cards-and-statements.md](./07-credit-cards-and-statements.md).

### Investment (`/wealth`)

**Purpose:** Holdings, live quotes, portfolio snapshots, ILP policies from profile.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabWealth.tsx](../webapp/components/tabs/TabWealth.tsx) |
| APIs | `/api/holdings`, `/api/portfolio/snapshots`, `/api/quotes`, `/api/profile` (ILP) |
| lib | [webapp/lib/holdings/load.ts](../webapp/lib/holdings/load.ts), [webapp/lib/finance/ilp.ts](../webapp/lib/finance/ilp.ts) |
| Tables | `holdings`, `portfolio_snapshots`, `ilp_policies` |

### CPF Outlook (`/cpf`)

**Purpose:** OA/SA/MA balances for planning views, plus a **Log CPF transaction** form for Money in (monthly contribution — the default — refund, other credit) and Money out (other withdrawal). BTO payments are logged on the BTO Planner instead. The **OA history** merges contributions and all OA transactions with a running OA balance; BTO rows link to the BTO Planner rather than being deleted here.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabCPF.tsx](../webapp/components/tabs/TabCPF.tsx), [components/cpf/](../webapp/components/cpf/) |
| lib | [webapp/lib/finance/cpf.ts](../webapp/lib/finance/cpf.ts), [webapp/lib/cpf/](../webapp/lib/cpf/) |
| Storage | `user_finance_profile` CPF fields, `cpf_contributions`, `cpf_transactions` |

### Debts & Loans (`/debt`)

**Purpose:** Instalment loans (often card-linked), other loans (personal, balance transfer), edit/save.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabDebt.tsx](../webapp/components/tabs/TabDebt.tsx), [OtherLoansPanel.tsx](../webapp/components/debt/OtherLoansPanel.tsx) |
| APIs | `/api/loans`, `/api/other-loans`, `/api/other-loans/[id]/pay` |
| lib | [webapp/lib/finance/debt.ts](../webapp/lib/finance/debt.ts), [webapp/lib/other-loans/](../webapp/lib/other-loans/) |
| Tables | `loans`, `other_loans`, `credit_cards` |

---

### Insurance (`/insurance`)

**Purpose:** Non-ILP policies: cover, premiums, renewals. ILPs stay on `/wealth`.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabInsurance.tsx](../webapp/components/tabs/TabInsurance.tsx), [webapp/components/insurance/](../webapp/components/insurance/) |
| APIs | `/api/profile` (`insurancePolicies`, `deletedInsuranceIds`) |
| lib | [webapp/lib/insurance/](../webapp/lib/insurance/) |
| Tables | `insurance_policies` (details added in 110) |

`monthly_premium` is what Budget, projections, FIRE and Telegram count. `withBudgetPremium` sets it on save: the bill spread per month, or 0 when the policy has ended or `instalment_loan_id` names the card plan paying it (already counted as a loan). Premiums paid so far (also "Premiums paid to date" for ILPs on `/wealth`) come from `lib/insurance/premiums-paid.ts`: recorded payments, plus every due date before the policy's `created_at`, which counts as paid at the current price unless `paid_before_amount` gives the real total. No expenses are created for those, so past spending and balances don't change. Later due dates with no payment are listed on the policy card.

Recurring and the calendar use `insurancePremiumDue`, which bills a non-monthly premium in full in its due month.

---

## Configuration

### ME (`/me`)

**Purpose:** Salary, partner invites, and which optional pages show in the menu.

| Layer | Location |
|-------|----------|
| UI | [webapp/components/tabs/TabMe.tsx](../webapp/components/tabs/TabMe.tsx) |
| APIs | `/api/profile`, `/api/household`, `/api/partner/*`, `/api/state` (PATCH, `prefs.hiddenPages`) |
| lib | [webapp/lib/profile/load.ts](../webapp/lib/profile/load.ts), [webapp/lib/household/](../webapp/lib/household/) |

**Customise your app** ([CustomiseAppCard.tsx](../webapp/components/me/CustomiseAppCard.tsx)) takes optional pages out of the menu. The list of optional pages is `OPTIONAL_PAGES` in [hidden-pages.ts](../webapp/lib/app/hidden-pages.ts); to make another page optional, add it there. [HiddenPagesContext.tsx](../webapp/contexts/HiddenPagesContext.tsx) saves the choices in `dashboard_state.data.prefs.hiddenPages`, with a copy in `localStorage` so the menu is right from the first paint. A hidden page keeps its data and still opens by link or menu search, with a notice offering to show it again. Hiding FIRE Planner also removes its Dashboard card.

---

## Cross-feature dependencies

```mermaid
flowchart LR
  Budget[budget_lines] --> Expenses[expenses]
  FinAcct[financial_accounts] --> Expenses
  FinAcct --> CardSpend[card tracked spend]
  Expenses --> SavingsTx[savings_transactions]
  Expenses --> BudgetTx[budget_transactions]
  Cards[credit_cards] --> FinAcct
  Cards --> Statements[card_statements]
  Loans[loans] --> Recurring[recurring payments]
```

## Related docs

- [03-routes-and-api.md](./03-routes-and-api.md)
- [05-database-schema.md](./05-database-schema.md)
- [06-ledgers-and-transactions.md](./06-ledgers-and-transactions.md)
