-- Adopted 2026 rates in dollars per $100 of taxable value.
-- percentage_floor is the minimum dollar exemption when a fraction applies.
begin;

create table if not exists public.tax_rates (
  tax_year integer not null check (tax_year between 1900 and 2200),
  district text not null check (length(trim(district)) > 0),
  rate_per_100 numeric(9,6) not null check (rate_per_100 between 0 and 10),
  exemption_fraction numeric(6,5),
  exemption_fixed numeric(14,2),
  percentage_floor numeric(14,2),
  source_url text not null check (source_url like 'https://%'),
  primary key (tax_year, district),
  check (
    (exemption_fraction is not null and exemption_fraction > 0 and exemption_fraction <= 1
      and percentage_floor is not null and percentage_floor >= 0 and exemption_fixed is null)
    or
    (exemption_fixed is not null and exemption_fixed >= 0 and exemption_fraction is null
      and percentage_floor is null)
  )
);

alter table public.tax_rates enable row level security;
revoke all privileges on table public.tax_rates from public, anon, authenticated;
grant select (tax_year, district, rate_per_100, exemption_fraction, exemption_fixed, percentage_floor, source_url)
  on public.tax_rates to anon, authenticated;
drop policy if exists "Read published tax rates" on public.tax_rates;
create policy "Read published tax rates" on public.tax_rates
  for select to anon, authenticated using (true);

insert into public.tax_rates (
  tax_year, district, rate_per_100, exemption_fraction, exemption_fixed, percentage_floor, source_url
)
select 2026, rates.district, rates.rate_per_100, rates.fraction, rates.fixed, rates.minimum,
  'https://www.traviscountytx.gov/images/planning_budget/Docs/2027/FY_27_Budget_in_Brief--_English_FINAL.pdf#page=2'
from (values
  ('Travis County',            0.386210, 0.20, null, 5000),
  ('City of Austin',           0.579948, 0.20, null, 5000),
  ('Central Health',           0.132863, 0.20, null, 5000),
  ('Austin ISD',               0.918400, null, 140000, null),
  ('Austin Community College', 0.103643, 0.01, null, 5000)
) as rates(district, rate_per_100, fraction, fixed, minimum)
on conflict (tax_year, district) do update set
  rate_per_100 = excluded.rate_per_100,
  exemption_fraction = excluded.exemption_fraction,
  exemption_fixed = excluded.exemption_fixed,
  percentage_floor = excluded.percentage_floor,
  source_url = excluded.source_url;

commit;
