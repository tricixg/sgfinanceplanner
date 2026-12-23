-- 103: Database limits on money columns, and the database itself keeps an
-- account's, card's, fund's or holding's history (DATA-10).
--
-- 1. Range checks on money columns that are never negative (amounts, premiums,
--    instalments, prices, quantities), plus APR and day-of-month ranges. Ledger
--    amounts and balances that can be negative are left alone. Every numeric(14,2)
--    column is already capped near 1e12 by its type, so no upper caps are added.
--    Live data was checked on 2026-12-23: no existing row breaks any check.
-- 2. These foreign keys change from ON DELETE CASCADE to NO ACTION, so deleting the
--    parent row directly (SQL editor, dashboard, a bad query) is refused while it still
--    has history, instead of silently deleting that history:
--      savings_transactions.account_id -> user_savings_accounts
--      savings_transactions.pool_id    -> savings_pools
--      card_statements.credit_card_id  -> credit_cards
--      card_cashback.credit_card_id    -> credit_cards
--      fund_transactions.fund_id       -> investment_funds
--      holding_dividends.holding_id    -> holdings
--    NO ACTION (not RESTRICT) is checked at the end of the statement, so deleting a
--    user or a household, which cascades to both the parent and its history, still works.
--    The app already refuses these deletes for accounts, pools, cards and funds with
--    history; deleting a holding now removes its dividends explicitly first (app change
--    in the same PR), so the app behaves as before.
--
-- contract: changing the delete rule of the six foreign keys above is a deliberate
--   tightening. App code from before this PR deletes a holding and relies on the cascade
--   for its dividends, so deploy the app first, then run this migration.
--
-- Run after 102. Idempotent: safe to re-run. Constraints are added NOT VALID, then validated.
-- Rollback: drop each constraint named below with "alter table ... drop constraint if exists",
--   and re-add the six foreign keys with "on delete cascade" (their definitions are below).

-- 1. Range checks --------------------------------------------------------------

do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('expenses', 'expenses_amount_nonneg', 'amount >= 0'),
      ('expenses', 'expenses_loan_applied_amount_nonneg', 'loan_applied_amount >= 0'),
      ('benefit_claims', 'benefit_claims_amount_nonneg', 'amount >= 0'),
      ('benefits', 'benefits_limit_amount_nonneg', 'limit_amount >= 0'),
      ('bnpl_plans', 'bnpl_plans_total_amount_nonneg', 'total_amount >= 0'),
      ('bnpl_plans', 'bnpl_plans_amount_nonneg', 'amount >= 0'),
      ('budget_lines', 'budget_lines_amount_nonneg', 'amount >= 0'),
      ('budget_transactions', 'budget_transactions_amount_nonneg', 'amount >= 0'),
      ('card_statement_credits', 'card_statement_credits_amount_nonneg', 'amount >= 0'),
      ('card_statements', 'card_statements_amount_paid_nonneg', 'amount_paid >= 0'),
      ('card_statements', 'card_statements_interest_accrued_nonneg', 'interest_accrued >= 0'),
      ('card_statements', 'card_statements_minimum_due_nonneg', 'minimum_due >= 0'),
      ('credit_cards', 'credit_cards_interest_rate_apr_range', 'interest_rate_apr >= 0 and interest_rate_apr <= 100'),
      ('credit_cards', 'credit_cards_statement_day_range', 'statement_day between 1 and 31'),
      ('credit_cards', 'credit_cards_payment_due_day_range', 'payment_due_day between 1 and 31'),
      ('holding_dividends', 'holding_dividends_amount_nonneg', 'amount >= 0'),
      ('holding_dividends', 'holding_dividends_qty_nonneg', 'qty >= 0'),
      ('holdings', 'holdings_qty_nonneg', 'qty >= 0'),
      ('holdings', 'holdings_avg_cost_nonneg', 'avg_cost >= 0'),
      ('holdings', 'holdings_last_price_nonneg', 'last_price >= 0'),
      ('insurance_policies', 'insurance_policies_monthly_premium_nonneg', 'monthly_premium >= 0'),
      ('ilp_policies', 'ilp_policies_monthly_premium_nonneg', 'monthly_premium >= 0'),
      ('loans', 'loans_monthly_nonneg', 'monthly >= 0'),
      ('loans', 'loans_outstanding_nonneg', 'outstanding >= 0'),
      ('loans', 'loans_principal_nonneg', 'principal >= 0'),
      ('other_loans', 'other_loans_principal_nonneg', 'principal >= 0'),
      ('other_loans', 'other_loans_fees_paid_nonneg', 'fees_paid >= 0'),
      ('other_loans', 'other_loans_amount_paid_nonneg', 'amount_paid >= 0'),
      ('other_loans', 'other_loans_finance_charge_nonneg', 'finance_charge >= 0'),
      ('other_loans', 'other_loans_monthly_nonneg', 'monthly >= 0'),
      ('other_loans', 'other_loans_interest_rate_apr_range', 'interest_rate_apr >= 0 and interest_rate_apr <= 100'),
      ('recurring_investments', 'recurring_investments_amount_nonneg', 'amount >= 0'),
      ('recurring_subscriptions', 'recurring_subscriptions_amount_nonneg', 'amount >= 0'),
      ('savings_goals', 'savings_goals_target_amount_nonneg', 'target_amount >= 0'),
      ('savings_goals', 'savings_goals_monthly_contribution_nonneg', 'monthly_contribution >= 0'),
      ('oncall_entries', 'oncall_entries_daily_rate_nonneg', 'daily_rate >= 0'),
      ('oncall_payments', 'oncall_payments_amount_nonneg', 'amount >= 0'),
      ('oncall_settings', 'oncall_settings_daily_rate_nonneg', 'daily_rate >= 0'),
      ('oncall_settings', 'oncall_settings_cpf_rates_range', 'employee_cpf_rate between 0 and 100 and employer_cpf_rate between 0 and 100'),
      ('travel_trip_budgets', 'travel_trip_budgets_budget_amount_nonneg', 'budget_amount >= 0'),
      ('poker_sessions', 'poker_sessions_buy_in_nonneg', 'buy_in >= 0'),
      ('poker_sessions', 'poker_sessions_cash_out_nonneg', 'cash_out >= 0'),
      ('poker_sessions', 'poker_sessions_amount_won_nonneg', 'amount_won >= 0'),
      ('poker_sessions', 'poker_sessions_hours_nonneg', 'hours >= 0'),
      ('poker_sessions', 'poker_sessions_fx_rate_positive', 'fx_rate_to_sgd > 0'),
      ('poker_games', 'poker_games_stakes_nonneg', 'small_blind >= 0 and big_blind >= 0 and ante >= 0'),
      ('miles_activity', 'miles_activity_fee_nonneg', 'fee >= 0')
    ) as v(tbl, con, chk)
  loop
    if to_regclass('public.' || r.tbl) is null then
      continue;
    end if;
    if not exists (
      select 1 from pg_constraint
      where conname = r.con and conrelid = ('public.' || r.tbl)::regclass
    ) then
      execute format('alter table public.%I add constraint %I check (%s) not valid', r.tbl, r.con, r.chk);
    end if;
    execute format('alter table public.%I validate constraint %I', r.tbl, r.con);
  end loop;
end
$$;

-- 2. History is kept: no cascade from the parent row --------------------------

alter table public.savings_transactions
  drop constraint if exists savings_transactions_account_id_fkey,
  add constraint savings_transactions_account_id_fkey
    foreign key (account_id) references public.user_savings_accounts (id) not valid;
alter table public.savings_transactions validate constraint savings_transactions_account_id_fkey;

alter table public.savings_transactions
  drop constraint if exists savings_transactions_pool_id_fkey,
  add constraint savings_transactions_pool_id_fkey
    foreign key (pool_id) references public.savings_pools (id) not valid;
alter table public.savings_transactions validate constraint savings_transactions_pool_id_fkey;

alter table public.card_statements
  drop constraint if exists card_statements_credit_card_id_fkey,
  add constraint card_statements_credit_card_id_fkey
    foreign key (credit_card_id) references public.credit_cards (id) not valid;
alter table public.card_statements validate constraint card_statements_credit_card_id_fkey;

alter table public.card_cashback
  drop constraint if exists card_cashback_credit_card_id_fkey,
  add constraint card_cashback_credit_card_id_fkey
    foreign key (credit_card_id) references public.credit_cards (id) not valid;
alter table public.card_cashback validate constraint card_cashback_credit_card_id_fkey;

alter table public.fund_transactions
  drop constraint if exists fund_transactions_fund_id_fkey,
  add constraint fund_transactions_fund_id_fkey
    foreign key (fund_id) references public.investment_funds (id) not valid;
alter table public.fund_transactions validate constraint fund_transactions_fund_id_fkey;

alter table public.holding_dividends
  drop constraint if exists holding_dividends_holding_id_fkey,
  add constraint holding_dividends_holding_id_fkey
    foreign key (holding_id) references public.holdings (id) not valid;
alter table public.holding_dividends validate constraint holding_dividends_holding_id_fkey;
