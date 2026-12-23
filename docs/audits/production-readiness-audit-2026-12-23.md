# Production readiness and performance audit

23 December 2026 · commit `daec4a0` · app in `webapp/` · read-only audit; no app code, database row or setting was changed

> **Public version.** Security findings and details taken from the live database are left out. Finding IDs match the full report, so some numbers are missing. DATA-01 was fixed after this audit, in [pull request 60](https://github.com/tricixg/sgfinanceplanner/pull/60); the text below describes the code before that fix.

## 1. Executive summary

**Overall: 60 / 100.** The overall score includes areas left out of this version.

| Area | Score | Why |
|---|---|---|
| Correctness | 70 | CPF, tax, FIRE, cashflow and net-worth formulas are sound. Five confirmed calculation or period errors sit at the edges. |
| Data integrity | 52 | Core ledger writes are atomic. Card payments, poker edits and nine list saves are not. |
| Reliability | 58 | Load failures are mostly handled well. Several saves ignore database errors. |
| Testing | 68 | 1,417 unit tests and 127 SQL tests pass. The flows that are broken are the ones without tests. |
| Maintainability | 63 | Strict types, clean lint, good documentation. Some very large files. |
| Performance | 72 | API work is already well parallelised. JavaScript start-up now dominates. |

The scores are my judgement. The findings below are the evidence.

**What to fix first**

1. **Set up a scheduled export and rehearse a restore** (BKP-01).
2. **A failed page load followed by Edit → Save can wipe a list.** Reproduced in a browser on Benefits and Recurring.
3. **Undoing a card payment can restore the wrong loan balance.** Wrong in all 7 cases I ran.
4. **Card payments can be half-saved or double-saved.**

**How findings were checked.** *Reproduced* = I ran the real function, SQL or page and saw it. *Code* = established by reading, not run.

**Not covered**
- The live site could not be timed: this environment blocks its address. All page timings are from a local production build against a mock database.
- Read in part only: poker import, Telegram conversation flows, miles planner, FIRE housing internals, and most large UI components.
- Accessibility and mobile layout were not tested.

## 2. Architecture

The expected layering mostly holds, with one important difference: pages are static shells, and the browser fetches everything through API routes.

`Browser page → React providers (useAppData and others) → 112 API route files → lib/ business logic → Supabase (row-level security + SQL ledger functions)`

| Part | What it does |
|---|---|
| Next.js 16 / React 19 on Vercel, Singapore | UI, API, and a daily cron late in the month for snapshots |
| `proxy.ts` | Verifies the session locally and passes a signed identity header |
| Supabase Postgres, 94 migrations | Data, row-level security, atomic ledger functions, audit log |
| Edge function | Apple Pay tap logging |
| Telegram bot | Expense, poker and travel entry. |
| Yahoo, Frankfurter | Share prices and exchange rates |

**Where each number comes from**

| Metric | Source of truth | Concern |
|---|---|---|
| Cash balance | `user_savings_accounts.balance`, changed by ledger functions | Poker edits can make it differ from its ledger rows (DATA-03) |
| Monthly spending | `expenses`, `budget_transactions` | An expense edit does not change its linked cash row |
| Monthly income | Categorised deposits plus cashback | Months are cut at UTC, not Singapore time |
| Card owed | `card_statements` | Payment spans several unlinked writes |
| Loan owed | `loans`, `other_loans` | Undo can restore the wrong amount |
| Net worth history | Monthly snapshots | Good: written only from fully loaded data |
| Past salary and budget | Month-specific rows | Good: a salary change does not rewrite history |

## 3. Critical findings (P0 and P1)

### BKP-01 · P0 · Data loss · Scheduled export and restore drill
- **Decision:** a scheduled export, not a Supabase plan change.
- **Where:** `documentation/05-database-schema.md:350`; `documentation/user-guide/workflows.md:151`
- **Fix:** Scheduled encrypted `pg_dump` to private storage outside Supabase. Then restore once into a scratch project and time it. Correct the user guide.
- **Risk of fixing:** The dump holds sensitive data. This repository is public, so dumps must never be committed, attached to a release, or uploaded as a workflow artifact, and keys must live in secrets.
- **Test:** A monthly restore check comparing row counts and balances.

### DATA-01 · P1 · Data loss · List saves delete whatever is missing
- **Where:** `lib/recurring/load.ts:48,124,201` (subscriptions, recurring investments, instalment plans), `lib/benefits/load.ts:105`, `app/api/funds/route.ts:63`, `lib/other-loans/load.ts:605`, `lib/profile/load.ts:274,350` (insurance, ILP), `lib/income/load.ts:139`
- **Problem:** The server deletes any row not in the submitted list. The earlier fix covered accounts, instalment loans, holdings, cards, pools and goals, but not these nine lists.
- **Why it matters:** After a failed load the list is empty, yet Edit stays enabled on Benefits and Recurring. Saving sends an empty list. A second tab or device with an old list also silently deletes newer rows. Deleting a fund removes its whole transaction history; deleting a benefit removes its claims.
- **Reproduce:** Reproduced. Make `/api/benefits` fail once, open Benefits, Edit, Save: the browser sends `{"benefits":[]}`. Recurring sends `{"items":[]}` for subscriptions and investments. Instalment plans use the same code.
- **Fix:** Use the existing `deletedIds` pattern everywhere. Refuse to delete a fund or benefit with history. Disable Edit until the list has loaded.
- **Risk of fixing:** Low to medium. Client and server must change together.
- **Test:** Omitting a row never deletes it; an empty list deletes nothing; Edit is disabled after a failed load.

### FIN-01 · P1 · Calculation / data integrity · Undoing a card payment restores the wrong loan amount
- **Where:** `inferBtPaymentForUndo` in `lib/credit-cards/card-statements/pay.ts`
- **Problem:** The balance-transfer part of a payment is not stored. Undo guesses it, with a hard-coded `< 500` rule that matches the unit test's example.
- **Why it matters:** The loan ends up too low, so debt is understated and net worth overstated.
- **Reproduce:** Reproduced, 7 of 7 wrong. Statement 1,000 including a 300 transfer, paid in full, then undone: 0 restored instead of 300. Statement 3,000 with 1,200: 500 restored.
- **Fix:** Store the split with each payment and reverse exactly that.
- **Risk of fixing:** Medium. Old payments have no stored split, so undo should ask or refuse for those.
- **Test:** Pay-then-undo returns the exact original loan and statement across many amounts.

### DATA-02 · P1 · Data integrity · Card payments can be half-saved or doubled
- **Where:** `recordCardStatementPayment` and `applyPaymentGivenContext` in `lib/credit-cards/card-statements/pay.ts`; `app/api/credit-cards/statements/[id]/pay/route.ts`
- **Problem:** Cash withdrawal, loan update and statement update are three separate steps using values read earlier. There is no idempotency key. Only the latest payment is linked, so after two part-payments the first cannot be cleanly undone.
- **Why it matters:** A timeout midway takes the cash but leaves the bill unpaid; retrying takes it again.
- **Reproduce:** Code. Fail the statement update after the withdrawal succeeds.
- **Fix:** One SQL function for pay and one for undo, plus a payments table. This also fixes FIN-01.
- **Risk of fixing:** Medium.
- **Test:** Double submit creates one payment; a forced failure at each step leaves nothing changed.

## 4. Other findings

### Correctness

**FIN-02 · P2 · The housing grant table is out of date.** `lib/finance/bto-schemes.ts:4`. The app's top grant is $80,000. Current sources give $120,000 for the lowest band and $110,000 for the next, and HDB publishes an "Aug 2024" amount sheet. The planner therefore understates the grant. *Fix:* copy every tier from [HDB's sheet](https://www.hdb.gov.sg/-/media/buying-a-flat/flat-grant-and-loan-eligibility/couples-and-families/enhanced-cpf-housing-grant/EHG-amount-Couples-and-Families-Aug-2024.pdf) with an "as of" date. I confirmed only the top two bands, from [99.co](https://www.99.co/singapore/insider/hdb-grants-for-couples/) and, for the top one, [PropertyNet](https://propertynet.sg/enhanced-cpf-housing-grant-ehg-2026-income-tiers-payouts/). *Risk:* low. *Test:* one case per band edge.

**FIN-03 · P2 · Flat payments due this month are miscounted.** `computeBTO` in `lib/finance/bto.ts`. The loop starts at month 1, so a bill due in month 0 is never deducted from CPF. *Reproduced* with 200,000 in OA: a 58,100 agreement payment due now, keys in 2 months, leaves 125,000 instead of 66,900. If keys are also due now, all 75,000 is shown as cash despite enough CPF. Applies when the payment is due within about 15 days, or overdue and not logged. *Fix:* process month 0. *Risk:* medium, the planner feeds FIRE. *Test:* offsets 0 and 1 give the same draws when there is no inflow.

**FIN-04 · P2 · Income months are cut at UTC.** `lib/transactions/date-range.ts`, `lib/income/deposits-by-month.ts:31`, `lib/income/analytics.ts`, `lib/tax/estimate-load.ts:35,51`. *Reproduced:* 5,000 received at 07:00 on 1 August lands in July. On 1 January it would land in the wrong tax year. *Fix:* use the existing Singapore-time helper. *Risk:* low. *Test:* deposits at 00:00, 07:59 and 08:00 on the 1st.

**FIN-05 · P2 · Undo after an overpayment creates debt.** `ledger_adjust_loan_outstanding`, the goal saved amount and instalment months paid all stop at zero. *Reproduced for loans:* owe 100, pay 150, undo → owe 150. *Fix:* store the amount actually applied and reverse that, or refuse overpayments. *Risk:* medium. *Test:* pay-then-undo always returns the starting value.

**FIN-06 · P3 · Card interest may be overstated after a database error.** `loadBalanceTransferInterestExclusion` in `lib/other-loans/interest-free.ts` returns 0 on an error, and the higher interest can then be saved. *Code.* *Fix:* stop instead of continuing. *Risk:* low. *Test:* a load error leaves stored interest unchanged.

### Data integrity

**DATA-03 · P2 · Editing or deleting a poker session distorts the ledger.** `lib/poker/ledger-sync.ts`. It adds a reversal row and then deletes the original. *Reproduced:* balance 1,000, ledger rows total 1,200. *Fix:* use the existing ledger delete function. *Risk:* low. *Test:* balance equals the row total after edit and delete.

**DATA-04 · P2 · Some saves ignore database errors.** About 28 unchecked writes in `lib/other-loans/load.ts`, `lib/recurring/load.ts`, `lib/profile/load.ts` and others. A rejected edit can look saved. *Code.* *Fix:* check every result. *Risk:* low, though hidden errors may surface. *Test:* a refused write returns an error.

**DATA-05 · P2 · Editing an expense leaves its cash or card row unchanged.** `PATCH /api/expenses/[id]` changes only the expense, and accepts zero or negative amounts. *Reproduced:* the database accepts −50. *Fix:* one function that updates both, plus an amount rule. *Risk:* medium. *Test:* edits keep both rows equal.

**DATA-06 · P2 · Transaction totals can be cut off at 1,000 rows.** `lib/transactions/unified.ts`, `lib/transactions/category-filter.ts`, `lib/expenses/list-for-transactions.ts:178`. *Fix:* total in SQL or use the paging helper. *Risk:* low. *Test:* 1,001 rows give the right total.

**DATA-07 · P2 · Several multi-step writes can stop halfway.** Reimbursements, transaction deletes, travel splits, tax estimate extras, partner unlink (about 8 steps). Reimbursement also has no idempotency key. *Code.* *Fix:* move to SQL functions, reimbursement and unlink first. *Risk:* medium. *Test:* force a failure at each step.

**DATA-08 · P3 · Apple Pay taps can duplicate.** The edge function has no idempotency key, and on an account error it saves the expense without an account. *Fix:* drop repeats within a short window, or flag them. *Risk:* medium, two real purchases can look alike. *Test:* the same tap sent twice saves once.

**DATA-09 · P3 · Travel settlements are matched by note text.** Renaming a trip or companion can break the link. *Fix:* store the link. *Risk:* medium. *Test:* rename, then delete the settlement.

**DATA-10 · P3 · Few database rules on money columns, and broad cascading deletes.** Deleting an account, card, fund or holding at database level removes its history. *Fix:* add checks and restrict deletes, after checking existing rows. *Risk:* medium. *Test:* a delete with history is refused.

### Operations and maintenance

**OPS-01 · P2 · Alerting needs to be set up.** *Fix:* an error tracker with amounts removed, plus an uptime check on `/api/health` and on the month-end job. *Risk:* low. *Test:* a deliberate error triggers an alert.

**OPS-02 · P2 · No rehearsed database rollback.** Code can be rolled back on Vercel; migrations are applied by hand with no down scripts. *Fix:* back up, then add-only migrations first, deploy, and remove old columns later. *Risk:* low. *Test:* rehearse on a copy.



**DEP-01 · P4 · Packages are slightly behind.** *Fix:* update development tools first. `@supabase/ssr` 0.10 → 0.12 touches login, so do it alone. *Risk:* medium for that one. *Test:* full suite plus a login check.

**CODE-01 · P4 · Very large files and copied helpers.** `globals.css` 9,328 lines; TabRecurring 1,542; TabWealth 1,298; `useAppData` 1,126. Money rounding is duplicated in several modules. *Fix:* split only when you are already changing the file. *Risk:* medium. *Test:* existing tests.

## 5. Financial calculation audit

| Calculation | Current implementation | Expected formula | Correct? | Risk |
|---|---|---|---|---|
| CPF contributions | 2026 age-band rates, $8,000 monthly ceiling | Same | Yes, with noted limits: 65+ uses the 60–64 band, bonuses not modelled | Low |
| CPF interest | Lowest monthly balance, credited in December, extra-interest tiers | Same | Yes | Low |
| Income tax | Resident bands, $80,000 relief cap | Same | Yes | Low |
| Tax instalments | Rounding remainder on the last one | Total equals tax due | Yes | Low |
| FIRE target and projection | Expenses ÷ withdrawal rate, real returns, CPF LIFE | Same | Yes; constants need a refresh each January | Medium |
| Net worth | Assets less debts, card and transfer debt netted once | No double count | Yes | Low |
| Cashflow and savings | Month-specific salary, budget and deposits | Same | Yes, apart from the UTC boundary | Low |
| Monthly income | Deposits grouped by UTC month | Singapore month | **No**, FIN-04 | Medium |
| Card cycles | Calendar dates clamped to month end | Same | Yes; `2026-08-01` does not shift | Low |
| Card interest | Daily compounding | Depends on the bank | Not verified | Medium |
| Card payment | Splits between card and transfer | Exact split | Yes, but not stored | High |
| Card payment undo | Guesses the split | Reverse the stored split | **No**, FIN-01 | High |
| Loan payment undo | Balance stops at zero | Return to the original | **No** after overpaying, FIN-05 | Medium |
| BTO mortgage, stamp duty | Standard annuity; duty tiers to $3m | Same | Yes for the flat price range | Low |
| BTO grant | Old tier table | Aug 2024 tiers | **No**, FIN-02 | Medium |
| BTO CPF projection | Starts at month 1 | Include month 0 | **No** when due now, FIN-03 | Medium |
| Travel splits, content payouts | Remainder assigned; currencies kept apart | Same | Yes | Low |

**Money and dates.** Amounts are stored exactly as `numeric(14,2)`. JavaScript uses ordinary numbers and rounds at the edges. I found no material rounding error, so I don't recommend a rewrite to cents.

## 6 and 7. Security and data integrity audits

Left out of this version.

## 8. Performance audit

**Method.** Local production build, mock database, 4× slower CPU, median of 3 fresh loads, at 30 ms and 100 ms per database call. "Ready" is when the last API response arrives. These compare pages with each other; they are not your real-world times. This run used a different machine from the earlier baseline, so small differences between them are not regressions.

**Result.** The median page is ready in 0.92 s at 30 ms and 1.05 s at 100 ms. About 0.7 s passes before the first API call starts. **That start-up time, not the database, is the main cost.**

### Page scorecard

The score is a relative index from ready time at 100 ms, not a Lighthouse score. "JS start" is when the first API call begins. Database time is simulated, so the call count is shown instead.

| Page | Score | Ready 30 ms | Ready 100 ms | JS start | API calls | DB calls | Requests | Initial JS (gz) | Main bottleneck | Priority |
|---|---|---|---|---|---|---|---|---|---|---|
| /dashboard | 61 | 1089 | 1463 | 721 | 6 | 43 | 43 | 288 KB | Transactions endpoint takes 3 steps | P2 |
| /now | 51 | 1566 | 1735 | 882 | 9 | 28 | 27 | 281 KB | Waits for savings, then asks for extra income | P2 |
| /this-month | 70 | 1019 | 1252 | 646 | 7 | 11 | 23 | 216 KB | Second round of calls | P3 |
| /this-month-cashflow | 80 | 1010 | 1007 | 675 | 6 | 8 | 22 | 220 KB | JavaScript start-up | P4 |
| /past-cashflow | 76 | 1069 | 1111 | 877 | 4 | 28 | 23 | 285 KB | Income analytics takes 3 steps | P2 |
| /year | 69 | 1222 | 1278 | 750 | 10 | 25 | 27 | 283 KB | 10 API calls | P3 |
| /budget | 59 | 1382 | 1535 | 724 | 14 | 43 | 31 | 284 KB | 14 API calls in two rounds | P2 |
| /expenses | 85 | 670 | 882 | 591 | 2 | 16 | 18 | 218 KB | JavaScript start-up | P4 |
| /transactions | 79 | 887 | 1033 | 759 | 3 | 16 | 21 | 220 KB | JavaScript start-up | P4 |
| /recurring | 82 | 777 | 957 | 545 | 5 | 20 | 26 | 224 KB | JavaScript start-up | P4 |
| /cash-accounts | 69 | 1103* | 1278* | 705 | 14 | 29 | 31 | 288 KB | Accounts fetched twice; last call is a background save | P2 |
| /savings | 80 | 801 | 1010 | 707 | 3 | 11 | 20 | 286 KB | JavaScript start-up | P4 |
| /wealth | 75 | 934 | 1129 | 665 | 11 | 26 | 29 | 292 KB | JavaScript start-up | P4 |
| /cpf | 86 | 805 | 844 | 636 | 4 | 6 | 29 | 330 KB | Large JavaScript bundle | P3 |
| /debt | 81 | 756 | 970 | 555 | 5 | 8 | 23 | 330 KB | Large JavaScript bundle | P3 |
| /cards | 78 | 1183 | 1048 | 762 | 6 | 7 | 25 | 330 KB | Large JavaScript bundle | P3 |
| /bto | 71 | 917 | 1214 | 629 | 8 | 15 | 26 | 330 KB | Large JavaScript bundle | P3 |
| /financial-health | 71 | 1113 | 1231 | 645 | 15 | 51 | 50 | 285 KB | 50 requests | P3 |
| /fire | 54 | 1368 | 1643 | 731 | 21 | 79 | 44 | 328 KB | 21 API calls; spending and income each called 3 times | P2 |
| /tax | 87 | 678 | 837 | 510 | 4 | 12 | 21 | 231 KB | JavaScript start-up | P4 |
| /content | 82 | 783 | 942 | 712 | 3 | 6 | 22 | 291 KB | JavaScript start-up | P4 |
| /benefits | 87 | 710 | 836 | 659 | 2 | 2 | 18 | 218 KB | JavaScript start-up | P4 |
| /miles | 84 | 870 | 893 | 716 | 3 | 6 | 23 | 330 KB | Large JavaScript bundle | P3 |
| /oncall | 84 | 788 | 902 | 728 | 3 | 6 | 21 | 224 KB | JavaScript start-up | P4 |
| /poker | 83 | 826 | 934 | 731 | 2 | 4 | 26 | 228 KB | JavaScript start-up | P4 |
| /poker/stats | 86 | 734 | 849 | 679 | 1 | 1 | 24 | 311 KB | Large JavaScript bundle | P3 |
| /travel | 66 | 881 | 1349 | 588 | 2 | 8 | 20 | 294 KB | Trips endpoint takes 3 steps | P3 |
| /me | 66 | 933 | 1340 | 601 | 15 | 33 | 31 | 223 KB | 15 API calls | P3 |

\* Excludes a background net-worth save about 0.9 s later. The raw figures (1,968 and 2,211 ms) make this page look like the slowest; for the person waiting, it isn't.

### Five slowest pages and why

Waterfalls are in milliseconds at 100 ms per database call.

1. **/now, 1,735.** App start 0–784 → savings, accounts and funds 858–1,506 → extra income 1,409–1,735. The last call starts only once the page has rendered.
2. **/fire, 1,643.** App start 0–711 → 10 core calls → 11 more calls 1,270–1,643. Spending and income analytics are each called 3 times.
3. **/budget, 1,535.** App start 0–708 → core data to 1,353 → expense summary and recurring items 1,314–1,535.
4. **/dashboard, 1,463.** App start 0–775 → all calls start together at 919 → transactions finishes last at 1,463.
5. **/travel, 1,349.** The trips endpoint makes three database calls in a row.

### Endpoints, queries and payloads

- **Slowest endpoints at 100 ms per call:** income analytics 332 ms, trips 328 ms, transactions 325 ms. Each has three steps in a row. Income analytics was one step (110 ms) in the previous measurement; the change that added cashback as income is the likely cause.
- **JavaScript:** 216–330 KB compressed per page. Five pages load 330 KB, including Miles. CSS is 26 KB compressed.
- **Card calendar:** runs one query per card in sequence.
- **Payloads and rendering:** the mock data is small, so realistic payload sizes and chart rendering with full history were not measured.
- **Caching:** core data is held in memory for the session. I do not recommend server caching of balances. Safe to cache: static assets, card and award catalogues, and past exchange rates.

### What each page should load first

| Pages | Show first | Then | On demand |
|---|---|---|---|
| Dashboard, Now | Cash, bills due, month position | Charts, recent transactions | Full history |
| Budget, This month | Budget lines and spending | Recurring items | Comparisons |
| Cash, Savings, Wealth | Balances | Net-worth trend | Ledger rows |
| Cards, Debt | Amount owed and due dates | Rewards | Old statements |
| FIRE, BTO, Tax | Main result | Charts | Scenario detail |

**Targets, same test setup:** ready in under 1.0 s at 100 ms on Now, Dashboard, Budget and Cash; first API call before 500 ms; initial JavaScript under 220 KB.

### Performance findings

| ID | Severity | Now | Bottleneck | Fix | Expected gain (estimate) | How to measure |
|---|---|---|---|---|---|---|
| PERF-01 | P2 | About 700 ms before the first API call | JavaScript start-up | Profile start-up; load charts and heavy panels later | 100–250 ms on every page | JS start and bundle size |
| PERF-02 | P2 | Income analytics 332 ms | Three steps in a row | Run the cashback lookup in parallel | About 200 ms on that call | Endpoint timing |
| PERF-03 | P2 | Now 1,735 ms | Late second request | Start it with the first round | 200–300 ms | Page timing |
| PERF-04 | P2 | FIRE makes 21 calls | Three windows for two endpoints | One request covering all windows, results unchanged | 100–200 ms | Call count and result comparison |
| PERF-05 | P2 | Budget 1,535 ms | Late second round | Start with the first round | 150–200 ms | Page timing |
| PERF-06 | P3 | Trips 328, transactions 325 ms | Three steps in a row | Combine steps | About 100 ms each | Endpoint timing |
| PERF-07 | P3 | Accounts fetched twice on Cash | Duplicate request | Remove the second call only if it is not a freshness check | One fewer call | Request count |

No behaviour should change with any of these. The risk is low, except PERF-04, which needs a before-and-after comparison of FIRE results. Real-user timing on the live site should be collected first to confirm the priorities.

**Loading experience.** Core data that fails to load shows an error with retry and blocks editing. That protection is missing on the lists in DATA-01.

## 9. Testing audit

| Check | Result |
|---|---|
| Unit tests | 1,417 passed, in Singapore, UTC and New York time |
| SQL tests on Postgres 16 | 127 passed |
| Type check, production build | Passed |
| Lint | 0 errors, 1 warning |
| All 94 migrations on an empty database | Applied cleanly |

**Gaps, most important first**
- No browser tests at all.
- Only 9 route test files for 112 route files.
- Card pay then undo has a test, but it checks the one example the hard-coded rule was written for.
- No tests for: list saves after a failed load, poker edit and delete, deposits near midnight on the 1st, more than 1,000 rows, or a payment due this month.

## 10. Production readiness

| Question | Answer |
|---|---|
| Can you roll back code? | Yes, on Vercel |
| What if the deploy succeeds but the migration fails? | New code calls functions that do not exist yet; some calls name the missing migration, others fail |
| Does CI protect main? | It runs lint, tests, SQL tests and build. Whether merging is blocked on failure was not checked |

## 11. Edge cases

| Case | Result |
|---|---|
| Date-only values such as `2026-08-01` | Do not shift |
| 31st in a short month, leap years | Handled |
| Deposit before 08:00 on the 1st | Wrong month (FIN-04) |
| Payment larger than the loan, then undone | Wrong balance (FIN-05) |
| Double-click on expense or cash entry | Protected |
| Double-click on card payment or reimbursement | Not protected at the server |
| Page fails to load, then edited | List wiped on some pages (DATA-01) |
| Two tabs or devices | Stale lists can delete rows (DATA-01) |
| More than 1,000 transactions | Totals may be too low (DATA-06) |
| Zero or negative expense | Accepted by the database (DATA-05) |
| Salary changed mid-year | Past months keep their own figures |

## 12. API inventory

All 112 route files. Access details are left out of this version. "Review" means I noted a specific issue. For the rest, validation was sampled rather than checked field by field.

| Endpoints | Purpose | Validation and errors | Risk |
|---|---|---|---|
| credit-cards/statements/[id]/pay | Pay, undo | **Review:** not atomic, no idempotency | High |
| benefits, funds, other-loans, bnpl-plans, recurring-subscriptions, recurring-investments, income-categories, profile (PUT or PATCH) | Save lists | **Review:** missing rows deleted; some errors ignored | High |
| partner/unlink | Split household | **Review:** about 8 separate steps | Medium |
| expenses/[id], transactions/[recordType]/[id] | Edit, delete | **Review:** amount rule, linked rows | Medium |
| transactions/[recordType]/[id]/reimburse | Reimburse | **Review:** no idempotency | Medium |
| transactions, transactions/categories | List, add | **Review:** 1,000-row totals | Medium |
| poker, poker/[id], poker/import | Sessions | **Review:** reversal rows | Medium |
| income/analytics, cashflow/additive-income, tax/estimate | Income by month | **Review:** UTC months | Medium |
| travel/trips and its budgets, companions, expenses, settlements, balances | Trips | **Review:** several steps, note matching | Medium |
| household/bto-planner, household | Shared plan | Sampled | Low |
| household/partner-cpf, household/partner-bto-payments | Partner figures | Limited fields | Low |
| other-loans/[id]/add, pay, payments | Loan ledger | Atomic | Low |
| accounts, accounts/[id]/transactions, savings, savings/pools/[id]/transactions, savings/goals/[id]/deposits and transactions, savings/shared-contributions | Cash ledger | Atomic entries, idempotent | Low |
| cpf/contributions, cpf/transactions and their [id] routes | CPF ledger | Atomic | Low |
| funds/[id]/transactions and [transactionId] | Fund ledger | Atomic, idempotent | Low |
| expenses, expenses/summary | Add, summarise | Atomic, idempotent add | Low |
| loans, holdings, holdings/[id]/dividends and [dividendId], credit-cards | Save and list | Explicit deletes | Low |
| credit-cards/calendar, cashback, reward-caps, statements, statements/[id], statements/outstanding | Cards | Sampled | Low |
| benefits/[id]/claims and [claimId] | Claims | Checked | Low |
| content and its jobs, payouts, commissions, payment routes | Content income | Checked; multi-step with undo | Low |
| oncall and its entries, payments, settings, apply-rate routes | On-call pay | Checked | Low |
| tax, tax/[id], tax/instalments/[id] | Tax records | Checked | Low |
| budget-lines, recurring, recurring/deduction-day, financial-accounts | Planning | Sampled | Low |
| miles | Points ledger | Checked; atomic | Low |
| poker/games, poker/locations, poker/stats | Poker lists | Sampled | Low |
| summary, spending/analytics, income/interest, net-worth/snapshots, portfolio/snapshots | Reporting | Sampled | Low |
| state | Preferences | Two saves at once can overwrite each other | Low |
| quotes, fx | Prices and rates | Limited per server | Low |
| integrations/apple-pay/key, integrations/telegram/link, auth/password | Settings | Sampled | Low |
| auth/session, auth/signout, health | Session status, sign-out, uptime | Fine | Low |
| telegram/webhook | Bot | Retries can repeat an entry | Low |
| cron/month-end | Snapshots | Good | Low |

## 13. Prioritized findings

| ID | Severity | Category | Location | Problem | Recommended action |
|---|---|---|---|---|---|
| BKP-01 | P0 | Data loss | Supabase | Export and restore drill needed | Scheduled encrypted export |
| DATA-01 | P1 | Data loss | 9 list saves | Missing rows are deleted | Explicit deletes, block Edit |
| FIN-01 | P1 | Calculation | Card pay library | Undo guesses the split | Store the split |
| DATA-02 | P1 | Data integrity | Card pay route | Half or double payments | One SQL function |
| FIN-02 | P2 | Calculation | BTO schemes | Old grant tiers | Update the table |
| FIN-03 | P2 | Calculation | BTO projection | Month 0 skipped | Process month 0 |
| FIN-04 | P2 | Time | Income and tax | UTC months | Singapore bounds |
| FIN-05 | P2 | Calculation | Loan, goal undo | Stops at zero | Store applied amount |
| DATA-03 | P2 | Data integrity | Poker sync | Extra ledger rows | Use ledger delete |
| DATA-04 | P2 | Reliability | List saves | Errors ignored | Check results |
| DATA-05 | P2 | Data integrity | Expense edit | Linked row not updated | Update both |
| DATA-06 | P2 | Data integrity | Transactions | 1,000-row totals | Total in SQL |
| DATA-07 | P2 | Data integrity | Reimburse, unlink | Multi-step writes | SQL functions |
| OPS-01 | P2 | Operations | Logging | Alerting needed | Error and uptime alerts |
| OPS-02 | P2 | Operations | Migrations | No rollback rehearsal | Add-only first |
| PERF-01 to 05 | P2 | Performance | Start-up, five pages | See section 8 | See section 8 |
| FIN-06, DATA-08 to 10, PERF-06, PERF-07 | P3 | Mixed | See above | See above | See above |
| DEP-01, CODE-01 | P4 | Maintenance | See above | See above | Leave until convenient |

## 14. Recommended roadmap

Complexity: S = one small change, M = a few files, L = schema plus app changes.

| Phase | Item | Complexity | Risk | Depends on | Benefit |
|---|---|---|---|---|---|
| 0 Immediate safety | BKP-01 backup and restore drill | S–M | Low | Private storage | Mistakes become recoverable |
| 0 | DATA-01 stop list wipes | M | Low–medium | None | Removes the easiest way to lose data |
| 1 Correctness | FIN-01 and DATA-02 card payments | L | Medium | Backup | Correct debt, no doubles |
| 1 | FIN-02, FIN-03 BTO planner | S–M | Low–medium | HDB tiers | Correct flat plan |
| 1 | FIN-04 Singapore months | S | Low | None | Correct monthly and tax income |
| 1 | FIN-05, DATA-03 undo behaviour | M | Medium | Backup | Balances always return |
| 3 Performance | PERF-02, PERF-03, PERF-05 | S–M | Low | Live timings | Faster Now, Budget, Past cashflow |
| 3 | PERF-01, PERF-04 | M–L | Medium | Baseline | Faster everywhere |
| 4 Reliability | DATA-04 to DATA-07, OPS-01, OPS-02 | L | Medium | Phase 1 | No silent failures |
| 5 Testing | Browser tests for sign-in, expense, card pay and undo, list edit | M | Low | Phases 0–1 | Stops repeats |
| 6 Architecture | Split large files only when touched; DEP-01 | M | Medium | Phase 5 | Easier changes |
| 7 UX | In-app export; clearer planner "as of" dates | M | Low | Phase 0 | Confidence and control |

Each fix gets its own regression test in the same phase; Phase 5 adds the wider safety net.

## 15. Do not touch

- **The atomic ledger SQL functions and audit log**, except to store the amount applied. They work and are well tested.
- **CPF, tax and FIRE formulas.** They match their stated rules. Only refresh the yearly constants.
- **Month snapshots of salary, budget and net worth.** They keep history correct.
- **The 1,000-row paging helper and load-error guards.** Extend them; don't replace them.
- **Number storage.** No rewrite to cents, no new state library, no framework change.
