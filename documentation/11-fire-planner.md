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
| `cpf` | "Not accessible" notice; CPF balances from the profile, with an "Update balances" link that opens CPF Outlook's editor (`/cpf?edit=balances&from=fire`) and returns here; SRS inputs; salary growth, OA housing use, retirement sum growth, withdrawal at 55, CPF LIFE start age; balances by age; RA at 55 vs BRS/FRS/ERS; CPF LIFE payout for starts at 65–70 |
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
     ├─ buildFireSnapshot()                   records → sourced figures (or labelled sample)
     ├─ buildExpenseLines()                   spending categories + saved edits + custom lines
     ├─ runFireEngine()                       one pure call → FireResult (in useMemo, deferred)
     └─ FireOverview | FireCalculator | FireExpensePlanner | FireInvestments
        | FireCpfPlanner | FireBridge | FireScenarios     (all read one FireCtx)
```

- **Calculation layer** — [`webapp/lib/fire/`](../webapp/lib/fire/): pure TypeScript, no React, no I/O.
  `assumptions.ts` (dated rules and sources), `plan.ts` (inputs and `normalizeFirePlan`, which clamps
  and never throws), `math.ts`, `expenses.ts`, `cpf.ts`, `simulate.ts`, `engine.ts`, `snapshot.ts`.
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
- **Property** isn't tracked and isn't counted.
- **Net worth** = accessible components (gross cash) + restricted − liabilities.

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
- **Housing.** OA use for housing is an input (default 0). Without it, the projected OA, and so the 55 withdrawal, will be overstated for most homeowners.
- **Inflation.** One general rate plus healthcare; per-category rates aren't modelled.
- **Taxes.** Income tax on employment and investment returns isn't modelled (Singapore has no capital gains tax; dividends are mostly untaxed for individuals).

## Tests

`webapp/lib/fire/*.test.ts` (70 tests) cover compounding, fees, nominal and real conversion, FIRE
formulas, expense tiers and classification, CPF allocation, MediSave cap, RA formation, the 55
withdrawal, CPF LIFE deferral, drawdown order, depletion, the shock, required capital, classic and
CPF-aware FIRE ages, the snapshot data hierarchy, and zero/negative/missing input handling.
`webapp/components/fire/shared.test.ts` covers formatters and chart-label placement.
