-- 084: Mark a tax instalment paid without a transaction.
-- For instalments paid before the app was used (or outside it): the instalment counts
-- as paid on marked_paid_on, but no expense is created and no account balance moves.
-- An instalment with a linked expense (expenses.tax_instalment_id) is paid either way.
-- Run after 083_tax_assessments.sql

alter table tax_instalments
  add column if not exists marked_paid_on date;
