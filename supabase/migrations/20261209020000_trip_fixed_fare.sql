-- Fixed, server-computed fare stored on every trip (upfront price).
-- The passenger app sends the road route it showed (distance and duration).
-- The server checks that route against the straight-line distance, computes
-- the fare from fare_rules + fare_settings, and stores it. Clients can never
-- write fare columns: the trigger overwrites them. At completion the fixed
-- fare becomes fare_final, the basis for the receipts.

alter table public.trips
  add column if not exists route_distance_m integer,
  add column if not exists route_duration_s integer,
  add column if not exists fare_breakdown jsonb;

-- Same formula as packages/shared/src/lib/fareEstimate.ts (estimateFare).
create or replace function public.compute_trip_fare(
  p_vehicle_type public.vehicle_type,
  p_distance_m integer,
  p_duration_s integer
) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  r public.fare_rules%rowtype;
  s public.fare_settings%rowtype;
  v_distance integer;
  v_time integer;
  v_subtotal integer;
  v_multiplier numeric;
  v_ride integer;
  v_insurance integer;
  v_commission numeric;
  v_driver integer;
begin
  if p_distance_m is null or p_duration_s is null or p_distance_m < 0 or p_duration_s < 0 then
    return null;
  end if;
  select * into r from public.fare_rules
   where municipio_id is null and is_active and vehicle_type = coalesce(p_vehicle_type, 'sedan'::public.vehicle_type)
   order by updated_at desc limit 1;
  if not found then
    select * into r from public.fare_rules
     where municipio_id is null and is_active and vehicle_type = 'sedan'::public.vehicle_type
     order by updated_at desc limit 1;
  end if;
  if not found then return null; end if;
  select * into s from public.fare_settings where singleton;

  v_distance := round(r.per_km_cents * p_distance_m / 1000.0);
  v_time := round(r.per_min_cents * p_duration_s / 60.0);
  v_subtotal := r.base_cents + v_distance + v_time;
  v_multiplier := least(greatest(coalesce(s.demand_multiplier, 1), 1), greatest(coalesce(s.demand_multiplier_cap, 1.5), 1));
  v_ride := round(greatest(v_subtotal, r.minimum_cents) * v_multiplier);
  v_insurance := greatest(coalesce(s.insurance_fee_cents, 20), 0);
  v_commission := least(greatest(coalesce(s.platform_commission_pct, 30), 0), 100);
  v_driver := round(v_ride * (100 - v_commission) / 100.0);

  return jsonb_build_object(
    'version', 'fare-v1',
    'name', r.nombre,
    'vehicle_type', r.vehicle_type,
    'distance_m', p_distance_m,
    'duration_s', p_duration_s,
    'base_cents', r.base_cents,
    'distance_cents', v_distance,
    'time_cents', v_time,
    'minimum_applied', v_subtotal < r.minimum_cents,
    'demand_multiplier', v_multiplier,
    'ride_cents', v_ride,
    'insurance_cents', v_insurance,
    'total_cents', v_ride + v_insurance,
    'commission_pct', v_commission,
    'driver_cents', v_driver,
    'platform_cents', v_ride - v_driver + v_insurance
  );
end;
$$;
revoke all on function public.compute_trip_fare(public.vehicle_type, integer, integer) from public, anon, authenticated;

create or replace function public.lock_trip_fare()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_straight_m double precision;
  v_fare jsonb;
begin
  -- Fare columns are server-owned: discard anything the client sent.
  new.fare_estimate := null;
  new.fare_final := null;
  new.distance_km := null;
  new.fare_breakdown := null;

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

  -- A road route is never shorter than the straight line, rarely 3x longer,
  -- and its average speed stays between ~3 km/h and 130 km/h.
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
    new.fare_breakdown := v_fare;
    new.fare_estimate := round((v_fare->>'total_cents')::numeric / 100, 2);
    new.distance_km := round(new.route_distance_m / 1000.0, 2);
  end if;
  return new;
end;
$$;
revoke all on function public.lock_trip_fare() from public, anon, authenticated;

drop trigger if exists lock_trip_fare on public.trips;
create trigger lock_trip_fare
  before insert on public.trips
  for each row execute function public.lock_trip_fare();

-- Completion and later updates: the fixed fare becomes the final fare, and the
-- route/fare fields can only change through server code (never via REST).
create or replace function public.finalize_trip_fare()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.route_distance_m := old.route_distance_m;
    new.route_duration_s := old.route_duration_s;
    new.fare_breakdown := old.fare_breakdown;
    new.fare_estimate := old.fare_estimate;
    new.distance_km := old.distance_km;
  end if;
  if new.status = 'completed'::public.trip_status and old.status is distinct from new.status then
    new.fare_final := coalesce(new.fare_final, new.fare_estimate);
  end if;
  return new;
end;
$$;
revoke all on function public.finalize_trip_fare() from public, anon, authenticated;

drop trigger if exists finalize_trip_fare on public.trips;
create trigger finalize_trip_fare
  before update on public.trips
  for each row execute function public.finalize_trip_fare();

-- The trigger writes fare_estimate/distance_km after the client's values are
-- discarded, so the insert policy no longer requires them to be NULL.
alter policy authenticated_passengers_insert_openride_requests on public.trips
with check (
  (select auth.uid()) = passenger_id
  and driver_id is null
  and status = 'requested'::public.trip_status
  and accepted_at is null
  and started_at is null
  and completed_at is null
  and fare_final is null
  and passenger_pin ~ '^[0-9]{4}$'
);

grant insert (route_distance_m, route_duration_s) on public.trips to authenticated;
