-- Dame Pon fare table v1 (approved by the owner on 2026-12-08).
-- Prices are shown to the passenger as an estimate before requesting (Ley 75,
-- Art. 77). Owner-editable later from the admin console.
--   Dame Pon (sedan) / Accesible: $1.50 base, $0.90/mi, $0.20/min, $6.00 minimum
--   Dame Pon XL (suv, van):       $2.50 base, $1.35/mi, $0.30/min, $10.00 minimum
-- per_km_cents keeps the existing column; per mile = per km x 1.609344.
-- Accessible vehicles cost the same as the standard ride (Art. 80: no
-- surcharge for disability).

update public.fare_rules
   set nombre = 'Dame Pon', base_cents = 150, per_km_cents = 56, per_min_cents = 20,
       minimum_cents = 600, night_surcharge_pct = 0
 where municipio_id is null and vehicle_type = 'sedan';

insert into public.fare_rules (nombre, municipio_id, vehicle_type, base_cents, per_km_cents, per_min_cents, minimum_cents, night_surcharge_pct, is_active)
select v.nombre, null, v.vehicle_type::public.vehicle_type, v.base, v.km, v.min, v.minimum, 0, true
from (values
  ('Dame Pon', 'sedan', 150, 56, 20, 600),
  ('Dame Pon XL', 'suv', 250, 84, 30, 1000),
  ('Dame Pon XL', 'van', 250, 84, 30, 1000),
  ('Dame Pon Accesible', 'wheelchair_accessible', 150, 56, 20, 600)
) as v(nombre, vehicle_type, base, km, min, minimum)
where not exists (
  select 1 from public.fare_rules r
  where r.municipio_id is null and r.vehicle_type = v.vehicle_type::public.vehicle_type
);

-- Platform settings: one row.
create table if not exists public.fare_settings (
  singleton boolean primary key default true check (singleton),
  platform_commission_pct numeric(5,2) not null default 30 check (platform_commission_pct between 0 and 60),
  insurance_fee_cents integer not null default 20 check (insurance_fee_cents between 0 and 500),
  demand_multiplier numeric(4,2) not null default 1.00 check (demand_multiplier >= 1.00),
  demand_multiplier_cap numeric(4,2) not null default 1.50 check (demand_multiplier_cap between 1.00 and 3.00),
  updated_at timestamptz not null default now(),
  constraint fare_settings_multiplier_within_cap check (demand_multiplier <= demand_multiplier_cap)
);
insert into public.fare_settings (singleton) values (true) on conflict (singleton) do nothing;

alter table public.fare_settings enable row level security;
revoke all on public.fare_settings from public, anon, authenticated;
grant select on public.fare_settings to authenticated;
grant update on public.fare_settings to authenticated;

drop policy if exists fare_settings_authenticated_read on public.fare_settings;
create policy fare_settings_authenticated_read on public.fare_settings
  for select to authenticated using (true);

drop policy if exists fare_settings_admin_update on public.fare_settings;
create policy fare_settings_admin_update on public.fare_settings
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
