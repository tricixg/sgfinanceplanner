-- Store every money column at exactly 2 decimal places (follows 056).
--
-- Amounts are added up and rounded in JS (floating point), so values like
-- 34786.920000000006 (CPF OA) and 594.5799999999999 (card statement) were
-- being saved as-is into plain `numeric` columns. numeric(14,2) makes Postgres
-- round every write to cents, and the type change rounds existing rows too.
--
-- Prices, quantities and FX rates legitimately need more than 2 dp (e.g. a
-- 0.955 share price, a 0.0268 dividend per share, a 1.2776 FX rate), so they
-- get 6 dp instead: enough for any real value, and still strips float noise
-- like 163.92000000000002.
--
-- Left unchanged: interest rates / percentages, poker hours and miles points
-- (entered directly, never summed in JS).
--
-- Run after 079_income_interest_category.sql. Safe to run more than once.

-- ---------------------------------------------------------------------------
-- Money: 2 dp
-- ---------------------------------------------------------------------------

alter table budget_lines
  alter column amount type numeric(14, 2) using round(amount, 2);

alter table budget_transactions
  alter column amount type numeric(14, 2) using round(amount, 2);

alter table card_statements
  alter column actual_amount type numeric(14, 2) using round(actual_amount, 2),
  alter column amount_paid type numeric(14, 2) using round(amount_paid, 2),
  alter column carried_forward_in type numeric(14, 2) using round(carried_forward_in, 2),
  alter column interest_accrued type numeric(14, 2) using round(interest_accrued, 2),
  alter column minimum_due type numeric(14, 2) using round(minimum_due, 2),
  alter column tracked_amount type numeric(14, 2) using round(tracked_amount, 2);

alter table cpf_contributions
  alter column oa type numeric(14, 2) using round(oa, 2),
  alter column sa type numeric(14, 2) using round(sa, 2),
  alter column ma type numeric(14, 2) using round(ma, 2);

alter table credit_cards
  alter column statement_amount type numeric(14, 2) using round(statement_amount, 2);

alter table expenses
  alter column amount type numeric(14, 2) using round(amount, 2);

alter table holding_dividends
  alter column amount type numeric(14, 2) using round(amount, 2);

alter table ilp_policies
  alter column account_value type numeric(14, 2) using round(account_value, 2),
  alter column initial_bonus type numeric(14, 2) using round(initial_bonus, 2),
  alter column insurance_cover type numeric(14, 2) using round(insurance_cover, 2),
  alter column monthly_premium type numeric(14, 2) using round(monthly_premium, 2);

alter table insurance_policies
  alter column monthly_premium type numeric(14, 2) using round(monthly_premium, 2);

-- Append-only, but a type change rewrites the table without firing the
-- no-update row trigger. Every entity it logs is a money balance.
alter table ledger_audit_log
  alter column delta type numeric(14, 2) using round(delta, 2),
  alter column balance_after type numeric(14, 2) using round(balance_after, 2);

alter table loans
  alter column monthly type numeric(14, 2) using round(monthly, 2),
  alter column outstanding type numeric(14, 2) using round(outstanding, 2),
  alter column principal type numeric(14, 2) using round(principal, 2);

alter table net_worth_snapshots
  alter column cpf type numeric(14, 2) using round(cpf, 2),
  alter column lnw type numeric(14, 2) using round(lnw, 2);

alter table other_loans
  alter column amount_paid type numeric(14, 2) using round(amount_paid, 2),
  alter column fees_paid type numeric(14, 2) using round(fees_paid, 2),
  alter column finance_charge type numeric(14, 2) using round(finance_charge, 2),
  alter column monthly type numeric(14, 2) using round(monthly, 2),
  alter column outstanding type numeric(14, 2) using round(outstanding, 2),
  alter column principal type numeric(14, 2) using round(principal, 2);

alter table poker_games
  alter column ante type numeric(14, 2) using round(ante, 2),
  alter column big_blind type numeric(14, 2) using round(big_blind, 2),
  alter column small_blind type numeric(14, 2) using round(small_blind, 2);

alter table poker_sessions
  alter column amount_won type numeric(14, 2) using round(amount_won, 2),
  alter column bounty_amount type numeric(14, 2) using round(bounty_amount, 2),
  alter column buy_in type numeric(14, 2) using round(buy_in, 2),
  alter column cash_out type numeric(14, 2) using round(cash_out, 2),
  alter column rebuy_amount type numeric(14, 2) using round(rebuy_amount, 2);

alter table portfolio_snapshots
  alter column total_cost type numeric(14, 2) using round(total_cost, 2),
  alter column total_value type numeric(14, 2) using round(total_value, 2);

alter table recurring_investments
  alter column amount type numeric(14, 2) using round(amount, 2);

alter table recurring_subscriptions
  alter column amount type numeric(14, 2) using round(amount, 2);

alter table savings_goals
  alter column monthly_contribution type numeric(14, 2) using round(monthly_contribution, 2),
  alter column target_amount type numeric(14, 2) using round(target_amount, 2);

alter table travel_companion_settlements
  alter column amount type numeric(14, 2) using round(amount, 2);

alter table travel_expense_split_shares
  alter column share_amount type numeric(14, 2) using round(share_amount, 2);

alter table travel_trip_budgets
  alter column budget_amount type numeric(14, 2) using round(budget_amount, 2);

alter table user_finance_profile
  alter column cash type numeric(14, 2) using round(cash, 2),
  alter column cc_debt type numeric(14, 2) using round(cc_debt, 2),
  alter column comms type numeric(14, 2) using round(comms, 2),
  alter column ma type numeric(14, 2) using round(ma, 2),
  alter column margin type numeric(14, 2) using round(margin, 2),
  alter column monthly_sal type numeric(14, 2) using round(monthly_sal, 2),
  alter column moo type numeric(14, 2) using round(moo, 2),
  alter column oa type numeric(14, 2) using round(oa, 2),
  alter column sa type numeric(14, 2) using round(sa, 2);

-- ---------------------------------------------------------------------------
-- Prices, quantities, FX rates: 6 dp
-- ---------------------------------------------------------------------------

alter table holdings
  alter column qty type numeric(20, 6) using round(qty, 6),
  alter column avg_cost type numeric(20, 6) using round(avg_cost, 6),
  alter column last_price type numeric(20, 6) using round(last_price, 6);

alter table holding_dividends
  alter column per_share type numeric(20, 6) using round(per_share, 6),
  alter column qty type numeric(20, 6) using round(qty, 6);

alter table poker_sessions
  alter column fx_rate_to_sgd type numeric(14, 6) using round(fx_rate_to_sgd, 6);
