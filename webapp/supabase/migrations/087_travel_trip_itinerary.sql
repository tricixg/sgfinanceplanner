-- 087: Trip itinerary on travel_trips: a list of flights (jsonb array of
-- { id, airline, flightNo, from, to, departAt, arriveAt, confirmation }, local
-- wall-clock times as YYYY-MM-DDTHH:mm) and where you're staying. Shown on the
-- trip page and the Travel dashboard's next-trip card. No money moves.
-- Run after 086_tax_income_extras.sql

alter table travel_trips add column if not exists flights jsonb not null default '[]'::jsonb;
alter table travel_trips add column if not exists accommodation text not null default '';
