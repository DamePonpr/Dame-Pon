-- Waiting time at pickup (approved by the owner: 1:50 free, then $1.00/min).
-- The driver taps "Llegué" (driver_arrived) only when the server sees a recent
-- GPS position near the pickup. The wait runs from arrived_at until start_trip.
-- The fee is prorated per second, capped, added to the fixed fare at completion,
-- and split like the ride (70 % driver / 30 % platform by default).

alter table public.fare_settings
  add column if not exists wait_free_seconds integer not null default 110 check (wait_free_seconds between 0 and 1800),
  add column if not exists wait_per_min_cents integer not null default 100 check (wait_per_min_cents between 0 and 1000),
  add column if not exists wait_max_billable_seconds integer not null default 1200 check (wait_max_billable_seconds between 0 and 7200);

alter table public.trips
  add column if not exists wait_seconds integer,
  add column if not exists wait_fee_cents integer;

-- Driver marks arrival at the pickup. Requires a GPS fix under 2 minutes old
-- within 300 m of the pickup, so the wait cannot start before really arriving.
create or replace function public.driver_arrived(p_trip_id uuid)
returns setof public.openride_trip_result
language plpgsql security definer set search_path = ''
as $$
declare
  t public.trips%rowtype;
  d record;
  v_m double precision;
begin
  select * into t from public.trips where id = p_trip_id and driver_id = auth.uid() for update;
  if not found or t.status <> 'accepted'::public.trip_status then
    raise exception 'Solo el conductor asignado puede marcar la llegada de un viaje aceptado' using errcode = '42501';
  end if;
  select current_lat, current_lng, location_updated_at into d from public.drivers where id = auth.uid();
  if d.current_lat is null or d.current_lng is null or d.location_updated_at is null
     or d.location_updated_at < clock_timestamp() - interval '2 minutes' then
    raise exception 'driver_location_stale' using errcode = 'P0001',
      hint = 'Activa el GPS y espera unos segundos antes de marcar que llegaste.';
  end if;
  if t.pickup_lat is not null and t.pickup_lng is not null then
    v_m := 2 * 6371000 * asin(sqrt(
      power(sin(radians(t.pickup_lat - d.current_lat) / 2), 2)
      + cos(radians(d.current_lat)) * cos(radians(t.pickup_lat))
        * power(sin(radians(t.pickup_lng - d.current_lng) / 2), 2)));
    if v_m > 300 then
      raise exception 'driver_not_at_pickup' using errcode = 'P0001',
        hint = 'Todavía no estás en el punto de recogida.';
    end if;
  end if;

  update public.trips set status = 'arrived'::public.trip_status, arrived_at = clock_timestamp()
   where id = p_trip_id;

  return query
  select tr.id, tr.status, tr.passenger_id, tr.driver_id,
    tr.pickup_address, tr.pickup_lat, tr.pickup_lng,
    tr.dropoff_address, tr.dropoff_lat, tr.dropoff_lng,
    tr.fare_estimate, tr.fare_final, tr.distance_km,
    tr.requested_at, tr.accepted_at, tr.started_at, tr.completed_at,
    tr.municipio, tr.allow_cross_municipio, tr.municipio_origen,
    tr.municipio_destino, tr.arrived_at, tr.cancelled_at,
    tr.cancelled_by, tr.cancel_reason, tr.payment_status
  from public.trips tr where tr.id = p_trip_id;
end;
$$;
revoke all on function public.driver_arrived(uuid) from public, anon, authenticated;
grant execute on function public.driver_arrived(uuid) to authenticated;

-- Extends the fixed-fare trigger: clients cannot write arrival/wait fields;
-- the wait fee is fixed when the trip starts and added when it completes.
-- SECURITY INVOKER on purpose: current_user must be the role doing the UPDATE
-- ('authenticated' for direct API writes, the owner inside start_trip/
-- complete_trip/driver_arrived). As SECURITY DEFINER the guard never fired.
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
        'final_platform_cents', (new.fare_breakdown->>'platform_cents')::integer + coalesce(new.wait_fee_cents, 0) - v_wait_driver);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.finalize_trip_fare() from public, anon, authenticated;
