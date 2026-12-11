-- Public appraisal-roll fields and statistics computed from other eligible
-- parcels. No owner, mailing address, account credential or homeowner submission.
begin;

create table if not exists public.parcel_evidence (
  property_id bigint not null check (property_id > 0),
  tax_year smallint not null check (tax_year between 1900 and 2200),
  subdivision_code text,
  neighborhood_code text,
  land_method text,
  land_class text,
  lot_sqft bigint check (lot_sqft > 0),
  land_value bigint check (land_value >= 0),
  market_value bigint check (market_value >= 0),
  appraised_value bigint check (appraised_value >= 0),
  assessed_value bigint check (assessed_value >= 0),
  homestead_applied boolean,
  peer_count integer not null check (peer_count >= 0),
  lower_count integer not null check (lower_count >= 0),
  equal_count integer not null check (equal_count >= 0),
  higher_count integer not null check (higher_count >= 0),
  median_land_value numeric check (median_land_value >= 0),
  lower_tier_value bigint check (lower_tier_value >= 0),
  lower_tier_count integer not null check (lower_tier_count between 0 and lower_count),
  source_id text not null check (length(trim(source_id)) > 0),
  primary key (property_id, tax_year),
  check (peer_count = lower_count + equal_count + higher_count),
  check ((peer_count = 0) = (median_land_value is null)),
  check ((lower_tier_count = 0) = (lower_tier_value is null)),
  check (lower_tier_value is null or (land_value is not null and lower_tier_value < land_value)),
  check (peer_count = 0 or (land_value is not null and lot_sqft is not null
    and nullif(trim(subdivision_code), '') is not null and nullif(trim(neighborhood_code), '') is not null
    and nullif(trim(land_method), '') is not null and nullif(trim(land_class), '') is not null))
);

alter table public.parcel_evidence enable row level security;
revoke all privileges on table public.parcel_evidence from public, anon, authenticated;
grant select (
  property_id, tax_year, subdivision_code, neighborhood_code, land_method,
  land_class, lot_sqft, land_value, market_value, appraised_value, assessed_value,
  homestead_applied, peer_count, lower_count, equal_count, higher_count,
  median_land_value, lower_tier_value, lower_tier_count, source_id
) on table public.parcel_evidence to anon, authenticated;

drop policy if exists "Read published parcel evidence" on public.parcel_evidence;
create policy "Read published parcel evidence" on public.parcel_evidence
  for select to anon, authenticated using (true);

commit;
