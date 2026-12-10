-- Payments, part 1 (owner-approved plan): payment method per trip and
-- "Fiar el viaje" (Pa'Hora credit with a per-passenger limit approved by an
-- admin). Card / ATH Móvil / PayPal / Zelle come later and are shown as
-- "Próximamente" in the app; the check constraint grows with them.
--
-- Credit math (cents):
--   owed      = Σ fare_final of completed credit trips − Σ credit payments
--   reserved  = Σ fare_estimate of credit trips still in progress
--   available = limit − owed − reserved           (never below 0)
-- A credit request is refused on the server when its fixed fare exceeds
-- `available`. The passenger owes Pa'Hora; Pa'Hora owes the driver his share.

alter table public.trips
  add column if not exists payment_method text not null default 'cash'
    check (payment_method in ('cash', 'credit'));

create table if not exists public.passenger_credit (
  passenger_id uuid primary key references public.profiles(id) on delete cascade,
  limit_cents integer not null check (limit_cents between 0 and 100000),
  active boolean not null default true,
  note text,
  approved_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.credit_payments (
  id uuid primary key default gen_random_uuid(),
  passenger_id uuid not null references public.profiles(id) on delete cascade,
  amount_cents integer not null check (amount_cents between 1 and 100000),
  method text not null check (method in ('cash', 'ath_movil', 'zelle', 'card', 'other')),
  note text,
  recorded_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create index if not exists credit_payments_passenger on public.credit_payments (passenger_id);
create index if not exists trips_credit_passenger on public.trips (passenger_id) where payment_method = 'credit';

alter table public.passenger_credit enable row level security;
alter table public.credit_payments enable row level security;
revoke all on public.passenger_credit, public.credit_payments from anon, authenticated;
grant select on public.passenger_credit, public.credit_payments to authenticated;
drop policy if exists passenger_reads_own_credit on public.passenger_credit;
create policy passenger_reads_own_credit on public.passenger_credit
  for select to authenticated using ((select auth.uid()) = passenger_id);
drop policy if exists passenger_reads_own_credit_payments on public.credit_payments;
create policy passenger_reads_own_credit_payments on public.credit_payments
  for select to authenticated using ((select auth.uid()) = passenger_id);

grant insert (payment_method) on public.trips to authenticated;

-- Internal: one passenger's credit position.
create or replace function public.passenger_credit_summary(p_passenger uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with c as (select * from public.passenger_credit where passenger_id = p_passenger),
  owed as (
    select coalesce(sum(round(t.fare_final * 100)), 0)::integer
      - coalesce((select sum(amount_cents) from public.credit_payments where passenger_id = p_passenger), 0)::integer as cents
    from public.trips t
    where t.passenger_id = p_passenger and t.payment_method = 'credit'
      and t.status = 'completed'::public.trip_status and t.fare_final is not null
  ),
  reserved as (
    select coalesce(sum(round(t.fare_estimate * 100)), 0)::integer as cents
    from public.trips t
    where t.passenger_id = p_passenger and t.payment_method = 'credit'
      and t.status in ('requested'::public.trip_status, 'offered'::public.trip_status,
                       'accepted'::public.trip_status, 'arrived'::public.trip_status,
                       'in_progress'::public.trip_status)
  )
  select jsonb_build_object(
    'active', coalesce((select active from c), false),
    'limit_cents', coalesce((select limit_cents from c), 0),
    'owed_cents', (select cents from owed),
    'reserved_cents', (select cents from reserved),
    'available_cents', case when coalesce((select active from c), false)
      then greatest(0, (select limit_cents from c) - greatest((select cents from owed), 0) - (select cents from reserved))
      else 0 end)
$$;
revoke all on function public.passenger_credit_summary(uuid) from public, anon, authenticated;

-- The signed-in passenger's own credit (for the "Paga con" screen).
create or replace function public.get_my_credit()
returns jsonb
language sql stable security definer set search_path = ''
as $$ select public.passenger_credit_summary((select auth.uid())) $$;
revoke all on function public.get_my_credit() from public, anon;
grant execute on function public.get_my_credit() to authenticated;

-- Runs after lock_trip_fare (triggers fire in name order) so the fixed fare is known.
create or replace function public.trip_payment_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_summary jsonb;
begin
  if new.payment_method is distinct from 'credit' then return new; end if;
  if new.fare_estimate is null then
    raise exception 'credit_requires_fixed_fare' using errcode = 'P0001',
      hint = 'Para fiar el viaje hace falta el precio fijo. Escoge efectivo o vuelve a calcular la ruta.';
  end if;
  -- Serialize credit requests of the same passenger so two at once cannot both pass.
  perform 1 from public.passenger_credit where passenger_id = new.passenger_id for update;
  v_summary := public.passenger_credit_summary(new.passenger_id);
  if (v_summary->>'active')::boolean is not true then
    raise exception 'credit_not_approved' using errcode = 'P0001',
      hint = 'Tu cuenta no tiene crédito aprobado para fiar viajes.';
  end if;
  if round(new.fare_estimate * 100) > (v_summary->>'available_cents')::integer then
    raise exception 'credit_limit_exceeded' using errcode = 'P0001',
      hint = 'El viaje pasa del crédito disponible. Escoge efectivo o abona a tu cuenta.';
  end if;
  return new;
end;
$$;
revoke all on function public.trip_payment_guard() from public, anon, authenticated;
drop trigger if exists zz_trip_payment_guard on public.trips;
create trigger zz_trip_payment_guard
  before insert on public.trips
  for each row execute function public.trip_payment_guard();

-- Admin: passengers with their credit position (search by name, email or phone).
create or replace function public.admin_credit_list(p_search text default null)
returns table (passenger_id uuid, full_name text, email text, phone text, credit jsonb)
language plpgsql stable security definer set search_path = ''
as $$
declare v_q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  perform public.admin_console_assert();
  return query
  select p.id, p.full_name, u.email::text, p.phone, public.passenger_credit_summary(p.id)
  from public.profiles p join auth.users u on u.id = p.id
  left join public.passenger_credit c on c.passenger_id = p.id
  where p.role::text = 'pasajero'
    and (v_q is null or p.full_name ilike '%' || v_q || '%' or u.email ilike '%' || v_q || '%' or p.phone ilike '%' || v_q || '%')
  order by (c.passenger_id is null), p.full_name nulls last
  limit 50;
end;
$$;
revoke all on function public.admin_credit_list(text) from public, anon;
grant execute on function public.admin_credit_list(text) to authenticated;

create or replace function public.admin_set_credit(p_passenger uuid, p_limit_cents integer, p_active boolean, p_reason text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_before jsonb;
begin
  perform public.admin_console_assert();
  if not exists (select 1 from public.profiles where id = p_passenger and role::text = 'pasajero') then
    raise exception 'passenger_not_found' using errcode = 'P0002';
  end if;
  if p_limit_cents is null or p_limit_cents not between 0 and 100000 or p_active is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_before := public.passenger_credit_summary(p_passenger);
  insert into public.passenger_credit (passenger_id, limit_cents, active, note, approved_by)
  values (p_passenger, p_limit_cents, p_active, btrim(p_reason), auth.uid())
  on conflict (passenger_id) do update set limit_cents = excluded.limit_cents, active = excluded.active,
    note = excluded.note, approved_by = excluded.approved_by, updated_at = now();
  insert into public.admin_console_audit (actor_id, section, record_id, action, reason, from_status, to_status, request_key, request_hash)
  values (auth.uid(), 'credit', p_passenger, 'set_credit', btrim(p_reason),
    (v_before->>'limit_cents') || case when (v_before->>'active')::boolean then ' activo' else ' inactivo' end,
    p_limit_cents::text || case when p_active then ' activo' else ' inactivo' end,
    gen_random_uuid(), 'credit');
  return public.passenger_credit_summary(p_passenger);
end;
$$;
revoke all on function public.admin_set_credit(uuid, integer, boolean, text) from public, anon;
grant execute on function public.admin_set_credit(uuid, integer, boolean, text) to authenticated;

create or replace function public.admin_record_credit_payment(p_passenger uuid, p_amount_cents integer, p_method text, p_reason text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  perform public.admin_console_assert();
  if not exists (select 1 from public.profiles where id = p_passenger) then
    raise exception 'passenger_not_found' using errcode = 'P0002';
  end if;
  insert into public.credit_payments (passenger_id, amount_cents, method, note, recorded_by)
  values (p_passenger, p_amount_cents, p_method, btrim(p_reason), auth.uid()) returning id into v_id;
  insert into public.admin_console_audit (actor_id, section, record_id, action, reason, to_status, request_key, request_hash)
  values (auth.uid(), 'credit', p_passenger, 'credit_payment', btrim(p_reason),
    p_amount_cents::text || ' ' || p_method, gen_random_uuid(), 'credit');
  return public.passenger_credit_summary(p_passenger);
end;
$$;
revoke all on function public.admin_record_credit_payment(uuid, integer, text, text) from public, anon;
grant execute on function public.admin_record_credit_payment(uuid, integer, text, text) to authenticated;

-- Clients cannot rewrite the payment method after the request.
create or replace function public.finalize_trip_fare()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare
  s public.fare_settings%rowtype;
  v_billable integer;
  v_commission numeric;
  v_wait_driver integer;
begin
  if current_user in ('anon', 'authenticated') then
    new.route_distance_m := old.route_distance_m;
    new.route_duration_s := old.route_duration_s;
    new.fare_breakdown := old.fare_breakdown;
    new.fare_estimate := old.fare_estimate;
    new.distance_km := old.distance_km;
    new.arrived_at := old.arrived_at;
    new.wait_seconds := old.wait_seconds;
    new.wait_fee_cents := old.wait_fee_cents;
    new.cancellation_fee_cents := old.cancellation_fee_cents;
    new.cancellation_fee_reason := old.cancellation_fee_reason;
    new.cancellation_fee_settled_trip_id := old.cancellation_fee_settled_trip_id;
    new.pending_fees_cents := old.pending_fees_cents;
    new.payment_method := old.payment_method;
  end if;

  if new.status = 'in_progress'::public.trip_status and old.status = 'arrived'::public.trip_status
     and new.arrived_at is not null and new.wait_seconds is null then
    select * into s from public.fare_settings where singleton;
    new.wait_seconds := greatest(0, floor(extract(epoch from coalesce(new.started_at, clock_timestamp()) - new.arrived_at)))::integer;
    v_billable := least(greatest(new.wait_seconds - coalesce(s.wait_free_seconds, 110), 0), coalesce(s.wait_max_billable_seconds, 1200));
    new.wait_fee_cents := round(v_billable * coalesce(s.wait_per_min_cents, 100) / 60.0)::integer;
  end if;

  if new.status = 'completed'::public.trip_status and old.status is distinct from new.status then
    new.fare_final := coalesce(new.fare_final, new.fare_estimate);
    if new.fare_final is not null and coalesce(new.wait_fee_cents, 0) > 0 then
      new.fare_final := new.fare_final + new.wait_fee_cents / 100.0;
    end if;
    if new.fare_breakdown is not null then
      v_commission := coalesce((new.fare_breakdown->>'commission_pct')::numeric, 30);
      v_wait_driver := round(coalesce(new.wait_fee_cents, 0) * (100 - v_commission) / 100.0);
      new.fare_breakdown := new.fare_breakdown || jsonb_build_object(
        'wait_seconds', coalesce(new.wait_seconds, 0),
        'wait_cents', coalesce(new.wait_fee_cents, 0),
        'final_total_cents', (new.fare_breakdown->>'total_cents')::integer + coalesce(new.wait_fee_cents, 0),
        'final_driver_cents', (new.fare_breakdown->>'driver_cents')::integer + v_wait_driver,
        'final_platform_cents', (new.fare_breakdown->>'platform_cents')::integer
          + coalesce((new.fare_breakdown->>'pending_fees_cents')::integer, 0)
          + coalesce(new.wait_fee_cents, 0) - v_wait_driver);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.finalize_trip_fare() from public, anon, authenticated;

-- The passenger app reads trips through this view.
create or replace view public.passenger_trips with (security_invoker = true) as
 select id, status, passenger_id, driver_id, pickup_address, pickup_lat, pickup_lng,
    dropoff_address, dropoff_lat, dropoff_lng, fare_estimate, fare_final, distance_km,
    requested_at, accepted_at, started_at, completed_at, municipio, allow_cross_municipio,
    municipio_origen, municipio_destino, arrived_at, cancelled_at, cancelled_by, cancel_reason,
    payment_status, passenger_pin, wait_seconds, wait_fee_cents,
    cancellation_fee_cents, cancellation_fee_reason, pending_fees_cents, payment_method
   from public.trips
  where passenger_id = auth.uid();
