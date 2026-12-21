-- 085: Mark income categories as taxable, for the Income Tax page's estimate of next
-- year's tax (deposits in taxable categories are added up for the income year).
-- Run after 084_tax_instalment_marked_paid.sql

alter table income_categories
  add column if not exists taxable boolean not null default false;
