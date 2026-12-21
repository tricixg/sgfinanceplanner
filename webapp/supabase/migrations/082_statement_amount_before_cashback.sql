-- 082: Statement amount entered before cashback (from December 2026 statements).
--
-- From December 2026 the statement amount is keyed in as the bank's statement due,
-- before cashback, and the amount to pay is statement due minus that statement's
-- cashback (card_cashback, 081). Statements before December 2026 were keyed in as the
-- amount to pay (cashback already taken off) and keep that meaning.
--
-- actual_amount stays "the amount to pay" on every row, so payments, interest,
-- carry-forward and the calendar read it unchanged. On rows with
-- amount_before_cashback = true, statement_amount holds what was keyed in and the
-- app keeps actual_amount = statement_amount - cashback.
-- Run after 081_card_cashback.sql

alter table card_statements
  add column if not exists amount_before_cashback boolean not null default true,
  add column if not exists statement_amount numeric(14, 2);

-- Statements before December 2026 were entered as the amount to pay.
update card_statements
set amount_before_cashback = false
where statement_close_date < date '2026-12-01'
  and amount_before_cashback;

-- December 2026 onward, already entered: rebuild the statement due as the amount to
-- pay plus that statement's cashback (none entered = 0), so nothing owed changes.
update card_statements s
set statement_amount = s.actual_amount + coalesce(
  (select k.amount from card_cashback k where k.card_statement_id = s.id), 0)
where s.amount_before_cashback
  and s.actual_amount is not null
  and s.statement_amount is null;
