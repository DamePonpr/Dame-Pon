-- Cancellation / no-show fee (owner-approved: $5).
--  * Passenger cancels more than 2 min after a driver accepted, or once the
--    driver has arrived  -> fee.
--  * Driver marks "no se presentó" after arrived_at + 5 min (p_reason='no_show')
--    -> fee. A no-show before 5 min is refused so the driver keeps waiting.
--  * Cash only: the fee is added to the passenger's next trip (pending_fees_cents)
--    and linked to it; if that next trip is cancelled the fee is released again.
-- Amounts live in fare_settings so they can be changed without code.

alter table public.fare_settings
  add column if not exists cancel_fee_cents integer not null default 500 check (cancel_fee_cents between 0 and 5000),
  add column if not exists cancel_grace_seconds integer not null default 120 check (cancel_grace_seconds between 0 and 1800),
  add column if not exists no_show_wait_seconds integer not null default 300 check (no_show_wait_seconds between 60 and 3600);

alter table public.trips
  add column if not exists cancellation_fee_cents integer,
  add column if not exists cancellation_fee_reason text check (cancellation_fee_reason in ('late_cancel', 'no_show')),
  -- Deferred: the next trip claims the fee in its BEFORE INSERT trigger, before its row exists.
  add column if not exists cancellation_fee_settled_trip_id uuid references public.trips(id) on delete set null deferrable initially deferred,
  add column if not exists pending_fees_cents integer;

create index if not exists trips_unsettled_cancellation_fees
  on public.trips (passenger_id)
  where cancellation_fee_cents > 0 and cancellation_fee_settled_trip_id is null;

create or replace function public.cancel_trip(p_trip_id uuid, p_reason text default null)
returns setof public.openride_trip_result
language plpgsql security definer set search_path = ''
as $$
declare
  trip_row public.trips;
  actor text;
  s public.fare_settings%rowtype;
  v_fee integer := null;
  v_fee_reason text := null;
  v_reason text := nullif(trim(p_reason), '');
begin
  if auth.uid() is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;

  select * into trip_row from public.trips where id = p_trip_id for update;
  if not found then
    raise exception 'Trip not found' using errcode = 'P0002';
  end if;

  if public.is_admin() then
    actor := 'admin';
  elsif trip_row.passenger_id = auth.uid()
    and trip_row.status in ('requested'::public.trip_status, 'offered'::public.trip_status,
                            'accepted'::public.trip_status, 'arrived'::public.trip_status) then
    actor := 'passenger';
  elsif trip_row.driver_id = auth.uid()
    and trip_row.status in ('accepted'::public.trip_status, 'arrived'::public.trip_status,
                            'in_progress'::public.trip_status) then
    actor := 'driver';
  else
    raise exception 'Only the passenger, assigned driver or an admin can cancel this trip' using errcode = '42501';
  end if;

  select * into s from public.fare_settings where singleton;

  if actor = 'passenger' and (
       trip_row.status = 'arrived'::public.trip_status
       or (trip_row.status = 'accepted'::public.trip_status and trip_row.accepted_at is not null
           and trip_row.accepted_at < clock_timestamp() - make_interval(secs => coalesce(s.cancel_grace_seconds, 120)))) then
    v_fee := coalesce(s.cancel_fee_cents, 500);
    v_fee_reason := 'late_cancel';
  elsif actor = 'driver' and v_reason = 'no_show' then
    if trip_row.status <> 'arrived'::public.trip_status or trip_row.arrived_at is null
       or trip_row.arrived_at > clock_timestamp() - make_interval(secs => coalesce(s.no_show_wait_seconds, 300)) then
      raise exception 'no_show_too_early' using errcode = 'P0001',
        hint = 'Marca "Llegué" y espera 5 minutos antes de reportar que el pasajero no se presentó.';
    end if;
    v_fee := coalesce(s.cancel_fee_cents, 500);
    v_fee_reason := 'no_show';
  end if;
  if v_fee = 0 then v_fee := null; v_fee_reason := null; end if;

  update public.trips
  set status = 'cancelled'::public.trip_status,
      cancelled_at = clock_timestamp(),
      cancelled_by = actor,
      cancel_reason = v_reason,
      cancellation_fee_cents = v_fee,
      cancellation_fee_reason = v_fee_reason
  where id = p_trip_id
  returning * into trip_row;

  -- Fees this trip was going to collect go back to "pending" for the next trip.
  update public.trips set cancellation_fee_settled_trip_id = null
   where cancellation_fee_settled_trip_id = p_trip_id;

  return query
  select t.id, t.status, t.passenger_id, t.driver_id,
    t.pickup_address, t.pickup_lat, t.pickup_lng,
    t.dropoff_address, t.dropoff_lat, t.dropoff_lng,
    t.fare_estimate, t.fare_final, t.distance_km,
    t.requested_at, t.accepted_at, t.started_at, t.completed_at,
    t.municipio, t.allow_cross_municipio, t.municipio_origen,
    t.municipio_destino, t.arrived_at, t.cancelled_at,
    t.cancelled_by, t.cancel_reason, t.payment_status
  from public.trips t where t.id = p_trip_id;
end;
$$;
revoke all on function public.cancel_trip(uuid, text) from public, anon;
grant execute on function public.cancel_trip(uuid, text) to authenticated;

-- The fixed fare of a new request also collects unpaid cancellation fees.
create or replace function public.lock_trip_fare()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_straight_m double precision;
  v_fare jsonb;
  v_pending integer;
begin
  new.fare_estimate := null;
  new.fare_final := null;
  new.distance_km := null;
  new.fare_breakdown := null;
  new.pending_fees_cents := null;
  new.cancellation_fee_cents := null;
  new.cancellation_fee_reason := null;
  new.cancellation_fee_settled_trip_id := null;

  if new.route_distance_m is null or new.route_duration_s is null
     or new.pickup_lat is null or new.pickup_lng is null
     or new.dropoff_lat is null or new.dropoff_lng is null then
    new.route_distance_m := null;
    new.route_duration_s := null;
    return new;
  end if;

  v_straight_m := 2 * 6371000 * asin(sqrt(
    power(sin(radians(new.dropoff_lat - new.pickup_lat) / 2), 2)
    + cos(radians(new.pickup_lat)) * cos(radians(new.dropoff_lat))
      * power(sin(radians(new.dropoff_lng - new.pickup_lng) / 2), 2)
  ));

  if new.route_distance_m < v_straight_m * 0.95 - 50
     or new.route_distance_m > v_straight_m * 3 + 3000
     or new.route_distance_m > 400000
     or new.route_duration_s < new.route_distance_m / 36.0
     or new.route_duration_s > new.route_distance_m / 0.8 + 900 then
    raise exception 'La ruta enviada no coincide con el origen y el destino del viaje'
      using errcode = '22023';
  end if;

  v_fare := public.compute_trip_fare('sedan'::public.vehicle_type, new.route_distance_m, new.route_duration_s);
  if v_fare is not null then
    with claimed as (
      update public.trips set cancellation_fee_settled_trip_id = new.id
       where passenger_id = new.passenger_id and cancellation_fee_cents > 0
         and cancellation_fee_settled_trip_id is null
      returning cancellation_fee_cents
    ) select coalesce(sum(cancellation_fee_cents), 0)::integer into v_pending from claimed;
    if v_pending > 0 then
      new.pending_fees_cents := v_pending;
      v_fare := v_fare || jsonb_build_object(
        'pending_fees_cents', v_pending,
        'total_cents', (v_fare->>'total_cents')::integer + v_pending);
    end if;
    new.fare_breakdown := v_fare;
    new.fare_estimate := round((v_fare->>'total_cents')::numeric / 100, 2);
    new.distance_km := round(new.route_distance_m / 1000.0, 2);
  end if;
  return new;
end;
$$;
revoke all on function public.lock_trip_fare() from public, anon, authenticated;

-- Clients cannot write any fee column directly (extends the wait-fee guard).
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
    cancellation_fee_cents, cancellation_fee_reason, pending_fees_cents
   from public.trips
  where passenger_id = auth.uid();
