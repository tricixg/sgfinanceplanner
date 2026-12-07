# FIRE Planner (`/fire`)

A Singapore-specific early-retirement planner: FIRE numbers, investment and CPF projections, and the
**bridge** from an early retirement to CPF LIFE. Built on the user's existing records; every figure
shows where it came from.

Rules and figures are as at **7 Dec 2026** (`FIRE_ASSUMPTIONS_AS_OF` in
[`lib/fire/assumptions.ts`](../webapp/lib/fire/assumptions.ts)). Review them each January, when CPF
publishes the next cohort's retirement sums.

## Sections

| View (`?view=`) | What it does |
|-----------------|--------------|
| Overview (default) | FIRE progress against the Coast/Lean/Regular/Fat targets, estimated FIRE age, six KPI tiles with source tags, projected wealth vs FIRE number, accessible vs restricted assets, milestone timeline, budget and bridge summaries |
| `calculator` | The six shared plan controls; the five FIRE types with progress; the withdrawal rate table (3%, 3.5%, 4%, custom); Barista income |
| `expenses` | Spending lines from the user's records: change the group, set the retirement amount, mark as stopping at retirement, add or remove custom lines; Basic/Comfortable/Premium budget levels; general and healthcare inflation; spending by age (real and nominal) |
| `investments` | Contributions, yearly increase, return, fees, inflation; starting balance vs contributions vs growth (today's or future dollars); nominal vs real; three return paths; fee drag |
| `home` (BTO & home) | The BTO planner's flat inside the FIRE plan: headline tiles, a BTO what-if (unsaved edits to the BTO planner's own fields, with "Save to BTO plan"), how the purchase is paid for, monthly cash flow before vs after keys, the purchase timeline, FIRE age by flat price, CPF OA and the flat, where your wealth sits (property in net worth), long-term wealth, and the housing settings. See [BTO planner integration](#bto-planner-integration) |
| `cpf` | "Not accessible" notice; CPF balances from the profile, with an "Update balances" link that opens CPF Outlook's editor (`/cpf?edit=balances&from=fire`) and returns here; SRS inputs; salary growth, OA housing use (taken from the BTO planner when a plan is included; a manual figure otherwise), retirement sum growth, withdrawal at 55, CPF LIFE start age; balances by age; RA at 55 vs BRS/FRS/ERS; CPF LIFE payout for starts at 65–70 |
| `bridge` | Bridge length, capital needed to reach CPF LIFE and to last to the planning age, projected portfolio, surplus or shortfall; who pays each year (portfolio, CPF LIFE, SRS, unfunded); a test of a 25% fall at retirement; the phases |
| `scenarios` | Base-case controls plus the conservative and optimistic spreads; FIRE age per scenario; portfolio under each; side-by-side table |

**On phones** (≤ 760px) nothing on the page scrolls sideways:
- The section tabs wrap onto two or three rows, so every tab is always visible.
- Tables tighten to fit their card (≤ 560px).
- Each retirement expense line stacks into a small block: name; group and amount in retirement; today's amount and "Stops".
- Below 400px, the withdrawal table moves its "Typical use" note under each rate.
- `.app-content` clips horizontal overflow on this page as a backstop.
- Table wrappers are `position: relative`, so absolutely positioned children (e.g. screen-reader labels) can't widen the page.

## Architecture

```
FireRoute (DomainPage: prefs, profile, loans, otherLoans, budget, cards, holdings)
 └─ FirePage                                  components/fire/FirePage.tsx
     ├─ useFirePlan(userId)                   plan inputs → prefs.firePlanner (debounced) + localStorage
     ├─ useFireData(state, userId, today)     wealthSummary, 12-month cashflow, Budget investing
     ├─ useBtoPlannerData()                   the BTO planner's own prefs, payments, partner OA, save
     ├─ resolveBtoPlan()                      lib/finance/bto-plan.ts — the same call TabBTO makes
     ├─ buildFireHousing()                    lib/fire/housing.ts — your side of that plan, in time
     ├─ buildFireSnapshot()                   records → sourced figures (or labelled sample)
     ├─ buildExpenseLines()                   spending categories + saved edits + custom lines
     ├─ runFireEngine()                       one pure call → FireResult (in useMemo, deferred)
     └─ FireOverview | FireCalculator | FireExpensePlanner | FireInvestments | FireHome
        | FireCpfPlanner | FireBridge | FireScenarios     (all read one FireCtx)
```

- **Calculation layer** — [`webapp/lib/fire/`](../webapp/lib/fire/): pure TypeScript, no React, no I/O.
  `assumptions.ts` (dated rules and sources), `plan.ts` (inputs and `normalizeFirePlan`, which clamps
  and never throws), `math.ts`, `expenses.ts`, `cpf.ts`, `simulate.ts`, `engine.ts`, `snapshot.ts`,
  `housing.ts` (BTO plan → FIRE schedules), `bto-scenarios.ts` (FIRE age by flat price).
- **Persistence** — plan inputs live in `dashboard_state.data.prefs.firePlanner` (JSONB). There is no
  migration and nothing new is duplicated: CPF balances stay in the profile and are edited only in CPF Outlook (see `lib/app/cpf-links.ts`), spending
  stays in the ledgers. SRS isn't tracked anywhere else in the app, so it is entered in the plan.
  Edits are written to localStorage at once and to Supabase after 900 ms; a pending save is flushed
  if the page is left.
- **Performance** — sliders update `plan` immediately; the projection reads `useDeferredValue(plan)`.
  The CPF-aware FIRE age uses a binary search over retirement ages.

## Data hierarchy

Each figure carries a `FigureSource` shown as a tag: `actual` (records) → `budget` (Budget lines) →
`manual` (entered in the planner) → `assumption` → `sample`, or `missing`.

| Figure | Source, in order of preference |
|--------|-------------------------------|
| Age | Date of birth (Me) → manual age in the planner → assumed 35, flagged as missing |
| Current spending by category | Average of the last 12 complete months of recorded spending (cashflow analytics, active months only) → current Budget lines → none |
| Retirement expenses | Spending lines with the user's edits → manual yearly figure → none (prompted) |
| Monthly investing | Planner override → Budget investing lines plus ILP premiums |
| Salary | Profile monthly salary |
| Savings rate | Recorded income and spending over the same 12 months |
| Investments, cash, debts | `wealthSummary()`: the same personal position as Financial Health, with joint pools excluded and card balances from open cycles |
| CPF | Profile OA/SA/MA (shared with CPF Outlook) |
| SRS | Planner input |

Sample figures appear only after the user chooses "Explore with sample figures". They're labelled
"Sample" on every tile and in a banner, and never mixed with records.

## Asset classification

- **Accessible** = stocks/ETFs + funds + ILPs past lock-in + (cash − emergency reserve) − liabilities.
  The emergency reserve is `emergencyMonths` × average monthly spending (default 6).
- **Restricted** = CPF OA + SA + MA + SRS + ILPs still locked in. These are never added to the
  accessible portfolio. CPF enters the projection only as the 55 withdrawal and CPF LIFE income, so
  nothing is counted twice.
- **Property** (your BTO flat, from the BTO planner) counts in **net worth only**: your share of its
  value less your share of the outstanding loan. Equity is never accessible FIRE capital unless the
  optional sell/downgrade scenario is on (see below).
- **Net worth** = accessible components (gross cash) + restricted − liabilities + property equity.

## Formulas

All money is nominal inside the simulation and converted to today's dollars once, with general
inflation.

| Quantity | Formula |
|----------|---------|
| Return after fees | `(1 + r)(1 − fee) − 1` |
| Monthly rate | `(1 + annual)^(1/12) − 1` (no ÷12 approximation) |
| Real return | `(1 + nominal) / (1 + inflation) − 1` (Fisher) |
| Today's dollars | `nominal / (1 + inflation)^years` |
| Expenses in today's $ at year t | `general + healthcare × ((1 + h) / (1 + i))^t` (only healthcare drifts) |
| Expenses in future $ at year t | the line above × `(1 + i)^t` |
| FIRE number | `annual expenses at retirement / withdrawal rate` (null if the rate ≤ 0; 0 if expenses ≤ 0) |
| Lean / Regular / Fat | FIRE number for the Basic / Comfortable / Premium budget |
| Budget levels | essential groups × essential multiplier + discretionary groups × discretionary multiplier (defaults: Basic 1 / 0.5, Comfortable 1 / 1, Premium 1.15 / 1.75) |
| Coast FIRE | `Regular FIRE / (1 + real net return)^(years to retirement)` |
| Barista FIRE | `(comfortable expenses − part-time income × 12) / withdrawal rate` |
| Progress | `accessible assets / target FIRE number` |
| Classic FIRE age | first month at which the portfolio alone, with contributions continuing, reaches that age's FIRE number (no CPF, no SRS) |
| CPF-aware FIRE age | earliest whole retirement age at which the full simulation lasts to the planning age (binary search) |
| Required capital | smallest portfolio at retirement for which the drawdown lasts to the target age (binary search over the same simulation): to the CPF LIFE start age for **bridge capital**, to the planning age for **total capital** |

**Monthly simulation** (`simulateFire`). Accumulation: `P ← P × (1 + m) + C`, with C rising once a
year by the contribution increase. Retirement: spending each month is paid in this order: CPF LIFE,
then SRS (drawn evenly over 10 years from the access age, with tax on the taxable half), then the
portfolio. Anything left over is "unfunded". The CPF 55 withdrawal is added to the portfolio in its
month. The optional shock cuts the portfolio and SRS once, in the first month of retirement.

**CPF projection** (`projectCpf`), reusing `cpfAllocate` and `monthlyCpfInterest` from
`lib/finance`:
- Contributions use age-based rates and allocations up to the wage ceiling, and stop at the retirement age.
- MediSave is capped at the Basic Healthcare Sum; the overflow goes to SA, then OA.
- OA housing payments leave the account each month until the loan ends.
- Interest is credited each December.
- At 55 the RA is formed from SA, then OA, up to the cohort's FRS. If the FRS is met, the rest of OA can be withdrawn; if not, $5,000 (from OA first, then RA).
- After 55, RA contributions above the FRS go to OA.

**CPF LIFE estimate**: interpolate CPF's published Standard Plan anchors (in FRS multiples: 0.5 →
$950, 1 → $1,780, 2 → $3,440 a month for the 2026 cohort), scale by the user's cohort FRS, then ×
`1.07^(start − 65)` for deferral. The payout is level and nominal.

## Singapore figures used

| Item | Value | Source |
|------|-------|--------|
| BRS / FRS / ERS, 55 in 2025 | $106,500 / $213,000 / $426,000 | [CPF retirement sums](https://www.cpf.gov.sg/member/infohub/educational-resources/your-complete-guide-to-retirement-planning-in-singapore) |
| BRS / FRS / ERS, 55 in 2026 | $110,200 / $220,400 / $440,800 | same |
| BRS / FRS / ERS, 55 in 2027 | $114,100 / $228,200 / $456,400 | same |
| Later cohorts | FRS +3.5% a year (editable); BRS = FRS ÷ 2, ERS = FRS × 2 | assumption |
| CPF LIFE start | 65 at the earliest, 70 at the latest; up to +7% a year deferred | [CPF: deferring payouts](https://www.cpf.gov.sg/member/infohub/educational-resources/should-you-defer-your-cpf-life-payouts) |
| CPF LIFE payouts (2026 cohort) | ~$950 (BRS), ~$1,780 (FRS), ~$3,440 (ERS) a month | [CPF: payouts](https://www.cpf.gov.sg/service/article/how-much-cpf-payouts-can-i-get-every-month) |
| Withdrawal at 55 | Above the FRS, or $5,000 | [CPF: withdrawing at 55](https://cpf.gov.sg/member/infohub/educational-resources/can-you-withdraw-your-cpf-at-55) |
| Interest | OA 2.5%, SA/MA/RA 4% floor (to 31 Dec 2027) | [CPF interest rates](https://www.cpf.gov.sg/service/article/what-are-the-cpf-interest-rates) |
| Extra interest | Below 55: +1% on the first $60,000 of combined balances; 55+: +2% on the first $30,000 and +1% on the next $30,000; OA counted up to $20,000 | [CPF: extra interest](https://www.cpf.gov.sg/service/article/how-much-extra-interest-can-i-earn-on-my-cpf-savings) |
| Basic Healthcare Sum 2026 | $79,000 | [CPF: BHS](https://www.cpf.gov.sg/service/article/what-is-the-basic-healthcare-sum) |
| SRS | Cap $15,300 a year (citizens/PRs); 50% of withdrawals taxable from the statutory retirement age; 5% penalty before; spread over 10 years | [IRAS: SRS withdrawals](https://www.iras.gov.sg/taxes/individual-income-tax/employees/deductions-for-individuals/special-tax-schemes/tax-on-srs-withdrawal) |
| Retirement / re-employment age | 64 / 69 from 1 Jul 2026; CPF payout age stays 65 | [CPF: retirement age](https://www.cpf.gov.sg/member/infohub/educational-resources/does-raising-the-singapore-retirement-age-affect-the-cpf-payout-eligibility-age) |
| Inflation outlook | MAS core inflation 1.5–2.5% for 2027; planner default 2.5% | [MAS Macroeconomic Review](https://www.mas.gov.sg/publications/macroeconomic-review/2026/volume-xxv-issue-4-oct-2026) |
| Retirement needs | Plan healthcare separately; start from current spending | [MoneySense](https://www.moneysense.gov.sg/legacy-planning/retirement-needs/) |

Planner defaults (all editable): return 6.5% before fees, fees 0.4%, inflation 2.5%, healthcare
inflation 5%, withdrawal rate 3.5%, contribution and salary growth 3%, emergency reserve 6 months,
planning age 95, retirement age 50, Barista income $1,500 a month.

## Limitations

- **Deterministic.** Single return paths, not Monte Carlo; sequence risk is shown only through the 25% shock test.
- **CPF LIFE.** Estimated by scaling CPF's illustrative Standard Plan figures. Basic and Escalating Plans, and gender differences, aren't modelled. Use CPF's Monthly Payout Estimator for official figures.
- **After CPF LIFE starts,** the RA isn't shown as balances (it becomes the annuity premium). MediSave isn't drawn on for healthcare spending.
- **Not modelled:** retirement sum top-ups, the Matched Retirement Savings Scheme, CPF Investment Scheme, voluntary housing refunds and pledging property to the BRS.
- **SRS.** One effective tax rate; withdrawals over the 10-year window are level; the statutory retirement age is a single input (62–64 depending on when the account was opened).
- **Housing.** Only a BTO flat planned in the BTO planner is modelled. An existing resale flat, a private property or a second property isn't: for those, OA housing use is a manual input (default 0), and without it the projected OA, and so the 55 withdrawal, will be overstated. See also the BTO limitations below.
- **Inflation.** One general rate plus healthcare; per-category rates aren't modelled.
- **Taxes.** Income tax on employment and investment returns isn't modelled (Singapore has no capital gains tax; dividends are mostly untaxed for individuals).

## Tests

`webapp/lib/fire/*.test.ts` (98 tests) cover compounding, fees, nominal and real conversion, FIRE
formulas, expense tiers and classification, CPF allocation, MediSave cap, RA formation, the 55
withdrawal, CPF LIFE deferral, drawdown order, depletion, the shock, required capital, classic and
CPF-aware FIRE ages, the snapshot data hierarchy, and zero/negative/missing input handling.
`housing.test.ts` (28) covers the BTO integration: the plan matches `computeBTO`, no double counting
of OA mortgage payments, the cash/CPF split, key-collection timing, property value and loan, the CPF
refund ledger and its cap at the sale proceeds, grants, the after-keys investing override, price
scenarios, the minimum occupation period (sale moved to its end, or not modelled past 70) and the live link (a price change moves every figure).
`webapp/lib/finance/bto-plan.test.ts` (8) checks that `resolveBtoPlan` gives what the BTO tab gave
before the refactor. The browser test `documentation/audit/perf-harness/fire-bto-e2e.js` runs the
whole loop against the mock (see that README).
`webapp/components/fire/shared.test.ts` covers formatters and chart-label placement.

## BTO planner integration

The FIRE planner and the BTO planner are one system: the BTO planner costs the flat, the FIRE
planner places those costs in your life. There is **no BTO calculator inside FIRE**.

### Single source of truth

```
BTO planner prefs (user_finance_profile.bto_planner + household_bto_planner shared fields)
CPF balances (profile), partner OA, logged BTO payments (cpf_transactions), loans
        │
        ▼
resolveBtoPlan(sources)           lib/finance/bto-plan.ts — used by TabBTO AND FirePage
  btoProjectionAdjustments → resolveBtoOAMonthly → resolveBTOMonthOffsets / MilestoneDates
  → btoLoanTerms → computeBTO()   (unchanged BTO maths)
        │  ResolvedBtoPlan { inputs, loanTerms, offsets, milestones, stages, result, payments }
        ▼
buildFireHousing(plan, settings, ctx)    lib/fire/housing.ts — no BTO maths, only timing and your share
        │  FireHousing { schedule: oneOff, recurring, oaDraws, grantCredits, value, loan, investOverride, sale }
        ▼
runFireEngine({ ...input, housing })     projectCpf (OA draws, refund ledger) + simulateFire (cash flows)
```

- Dependencies run one way: `lib/fire` imports `lib/finance`; nothing in `lib/finance` or the BTO tab
  imports FIRE. The BTO tab's inline wiring moved into `resolveBtoPlan()` without changing results
  (`bto-plan.test.ts`). `computeBTO` only gained two extra outputs (`cpfUsedAFLSelf`, `cpfUsedKCSelf`:
  your own OA at each stage, already computed inside).
- **Live link.** FIRE recalculates whenever the BTO plan changes: on the BTO tab (saved prefs
  dispatch `profile:changed`, and FirePage re-reads them), or in the **BTO what-if** on the BTO & home
  view. The what-if is an unsaved draft of the BTO planner's own `BtoPlannerPrefs` (price, rate,
  tenure, grant, years to keys, loan type, staggered scheme, minimum occupation period, incomes). **Save to BTO plan** writes it
  through the BTO planner's own `savePrefs` (profile + shared household plan); **Discard** drops it.
  While a draft is open, every FIRE view uses it and a banner says so.
- Triggers that move the FIRE figures: price, downpayment (via the staggered scheme and loan type),
  minimum occupation period (when the sale scenario is on),
  CPF OA balances and growth, tenure, rate, grants, years to keys / key collection date, both
  incomes (household income drives the CPF-first split and your default share), FIRE expenses and
  investing.

### Variable mapping (BTO → FIRE)

| BTO planner (`ResolvedBtoPlan`) | FIRE (`FireHousing` / engine) |
|---|---|
| `prefs.price`, `result.loan`, `loanTerms.rate`, `loanTerms.tenure` | `price`; loan balance over time via `btoLoanSchedule` (same annuity formula); `household.mortgage`, `totalInterest` |
| `stages[]` (Booking, Sign AFL, Key collection) with `cash` / `cpf` | `oneOff` cash (your share) and `oaDraws` (your own OA: `cpfUsedAFLSelf`, `cpfUsedKCSelf`) at each stage's month |
| `offsets` / `milestones` (AFL, keys) | months of each event; `kcOffsetMonths` — the before/after keys switch |
| `result.monthlyMortgage`, `result.oaInflow` | OA part = min(instalment, OA inflow) × `mortgageFromOa`; the rest is cash (`recurring`) |
| Grants (`schemes`, EHG) | `grantCredits` into OA, then out as part of the downpayment; never cash |
| `payments` (logged rows) | stages already paid aren't drawn again; your logged OA use seeds the refund ledger (`cpfUsedBefore`) |
| `tSal` / `pSal` | default share = your income ÷ household income (`autoHousingShare`) |
| `mopYears` (shared household field, default 10) | `mop.endMonth` = keys + MOP; on the timeline; the earliest month a sale can be modelled |
| `result.tOAAfterKC` | "Your OA right after key collection" |
| — (FIRE settings) | share override, mortgage from OA, renovation, rent saved, home costs, investing after keys, appreciation, sell/downgrade |

### Household vs personal

The BTO planner costs the **household**; FIRE is **personal**. Your OA draws are your own (the BTO
planner's per-person split). Cash payments, the cash part of the mortgage, value, loan and equity are
your **share** (default: your share of household income; editable). The partner's OA is used only by
the BTO planner, to decide how much of the instalment the household pays from CPF.

### CPF OA treatment

| Bucket | Where it shows |
|---|---|
| OA before purchase | Profile OA, projected monthly (`projectCpf`) |
| OA used for downpayments | `oaDraws` at Sign AFL / key collection (and grants credited then drawn) |
| OA used for the mortgage | `oaDraws` every month from keys to the end of the loan |
| Future contributions | Age-based allocations into OA, as before |
| OA after housing | The projected OA balance net of every draw; drives the 55 withdrawal and CPF LIFE |

- An OA shortfall (a draw larger than the balance) is paid in cash instead, so nothing goes negative.
- **Refund ledger.** Every OA housing withdrawal is recorded as principal plus accrued interest at
  2.5% compounded monthly (`housingPrincipal`, `housingAccrued`). It's shown as "CPF used for the
  flat (+ accrued interest)". On a sale, principal + accrued is refunded to OA first, **capped at the
  sale proceeds** (CPF doesn't ask for more than the flat sells for, after the loan).
- Housing OA is never accessible FIRE capital and isn't part of the CPF balances either: it sits in
  the flat.

### Property in net worth

For each month: your share of **value** (price × (1 + appreciation)^years, appreciation default 0%),
**loan** outstanding, **equity** = value − loan, **CPF principal used**, **accrued interest**, and
**net equity** = equity − CPF principal − accrued (what a sale would leave in cash). Equity counts in
net worth only; accessible assets and FIRE progress exclude it. Before key collection, "equity" is
what has been paid towards the flat so far.

### Cash flow before and after keys

Before keys: salary, CPF contributions, spending and investing as the FIRE plan has them; the
option fee and cash parts of the downpayments come out of the portfolio when due. After keys: the
cash part of the instalment, new home costs and renovation (once) come out; rent you stop paying
comes back. Monthly investing after keys = before-keys investing − cash part of the instalment −
home costs + rent saved, unless "investing after keys" is set. A shortfall before retirement is
reported (`preRetirementShortfallReal`) instead of producing negative wealth. The classic FIRE age
adds the housing still owed after retirement to the target, so a loan running past retirement
isn't ignored.

### Sell or downgrade (optional)

Off by default. The sale happens at the chosen age (45–70), or when the **minimum occupation
period** ends if that's later. The MOP comes from the BTO planner: 10 years from key collection by
default (Plus and Prime flats), 5 for Standard flats. If the MOP ends after 70, the last age the
CPF projection covers, the sale isn't modelled and the settings say so. Gross equity = value − loan; the CPF refund (principal
+ accrued, capped) goes back to OA; `releaseShare` of what's left goes to the portfolio; the rest is
assumed to be in the next home, bought outright, and stays in net worth.

### What-if by price

`compareBtoPrices()` re-runs the whole chain (`resolveBtoPlan` at that price → `buildFireHousing` →
`runFireEngine` in `lite` mode) for at least three prices (default −7.5%, plan, +5%, editable) plus
"No flat". Each column shows downpayment, total cash and CPF needed, your cash/OA still to pay,
instalment, interest, your OA after keys, investing after keys, accessible assets at retirement,
FIRE progress and FIRE age. Every other assumption is the same.

### No double counting

- An instalment paid from OA leaves OA only; only its cash part leaves the portfolio.
- Grants pass through OA into the downpayment; they're never income.
- CPF used for the flat is in the flat (refund ledger), not in CPF balances or accessible assets.
- Property equity is excluded from accessible assets and progress; it enters the portfolio only
  through the optional sale, net of the loan and the CPF refund.
- Logged payments aren't drawn again; unspent grants still in OA aren't counted twice
  (`btoProjectionAdjustments`).
- Property and the HDB loan aren't tracked anywhere else in the app (Loans holds other debts), so
  they aren't in `wealthSummary()` liabilities twice.

### Missing data and limitations

- Flat type and a market valuation aren't recorded by the BTO planner: value is the purchase price
  grown at the chosen appreciation rate.
- Rent today, renovation, S&CC and property tax aren't recorded elsewhere: they're FIRE housing
  settings (default 0).
- The resale levy, HDB concessionary-rate changes, bank-loan refinancing after keys and selling
  costs aren't modelled. The sale's CPF refund is modelled only up to age 70 (the CPF projection's end).
- The partner's FIRE plan isn't modelled; only your share is.
- The BTO tab's price finder doesn't apply logged payments the way the main projection does
  (unchanged, predates this work).
