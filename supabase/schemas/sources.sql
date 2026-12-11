-- Run in the project's SQL Editor. This catalog contains only official
-- public links. The app never submits addresses or homeowner notes to it.
begin;

create table if not exists public.sources (
  slug text primary key,
  label text not null,
  purpose text not null,
  url text not null check (url like 'https://%'),
  sort_order integer not null
);

alter table public.sources enable row level security;
revoke all privileges on table public.sources from public, anon, authenticated;
grant select on table public.sources to anon, authenticated;

drop policy if exists "Anyone can read official sources" on public.sources;
create policy "Anyone can read official sources" on public.sources
  for select to anon, authenticated using (true);

insert into public.sources (slug, label, purpose, url, sort_order) values
  ('property', 'Property search', 'Confirm the property ID, tax year and appraisal record.', 'https://traviscad.org/propertysearch', 10),
  ('homestead', 'Homestead exemptions', 'Check eligibility and find the district''s application.', 'https://traviscad.org/homesteadexemptions', 20),
  ('filing', 'Protest process', 'Review filing instructions and evidence requirements.', 'https://traviscad.org/protests', 30),
  ('bill', 'Tax statements', 'Look up your tax bill and the amounts due to each taxing unit.', 'https://tax-office.traviscountytx.gov/properties/taxes/account-search', 40),
  ('export', 'Appraisal data', 'Find appraisal rolls and property reports for a specific tax year.', 'https://traviscad.org/publicinformation', 50)
on conflict (slug) do update set
  label = excluded.label,
  purpose = excluded.purpose,
  url = excluded.url,
  sort_order = excluded.sort_order;

commit;
