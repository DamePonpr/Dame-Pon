-- Passenger flow like Uber (owner's 27 reference screens):
--  * Pa'Hora XL: the trip carries the requested vehicle type; the fare is
--    locked with that type's rule; only a driver with an active 6+ seat
--    vehicle can accept it.
--  * "Para otra persona": who rides (name + phone) when it is not the account owner.
--  * Reservas: rides scheduled ahead; a job turns each one into a normal request
--    10 minutes before the pickup time.
--  * Ubicaciones guardadas (Casa, Trabajo, favoritos).
--  * Cars near the pickup (rounded positions + minutes away) and the driver
--    card (name, rating, trips, car, plate, phone during the trip).

-- 1. New trip fields -------------------------------------------------------
alter table public.trips
  add column if not exists requested_vehicle_type public.vehicle_type not null default 'sedan',
  add column if not exists rider_name text check (rider_name is null or length(btrim(rider_name)) between 2 and 80),
  add column if not exists rider_phone text check (rider_phone is null or rider_phone ~ '^[0-9+() -]{7,20}$'),
  add column if not exists scheduled_ride_id uuid;
alter table public.trips drop constraint if exists trips_requested_vehicle_type_offered;
alter table public.trips add constraint trips_requested_vehicle_type_offered
  check (requested_vehicle_type in ('sedan'::public.vehicle_type, 'suv'::public.vehicle_type));
grant insert (requested_vehicle_type, rider_name, rider_phone) on public.trips to authenticated;

-- 2. Fare locked with the requested type -----------------------------------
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

  v_fare := public.compute_trip_fare(coalesce(new.requested_vehicle_type, 'sedan'::public.vehicle_type),
    new.route_distance_m, new.route_duration_s);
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

-- 3. Clients cannot rewrite these after the request -------------------------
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
    new.requested_vehicle_type := old.requested_vehicle_type;
    new.rider_name := old.rider_name;
    new.rider_phone := old.rider_phone;
    new.scheduled_ride_id := old.scheduled_ride_id;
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

-- 4. Expiry and acceptance rules -------------------------------------------
-- Reserved rides are dispatched 10 minutes early, so they get 15 minutes.
create or replace function public.trip_request_timeout(p_scheduled boolean)
returns integer language sql stable security definer set search_path = '' as $$
  select case when p_scheduled then greatest(coalesce((select request_timeout_seconds from public.fare_settings where singleton), 300), 900)
              else coalesce((select request_timeout_seconds from public.fare_settings where singleton), 300) end
$$;
revoke all on function public.trip_request_timeout(boolean) from public, anon, authenticated;

create or replace function public.expire_stale_trip_requests()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare v_ids uuid[];
begin
  with expired as (
    update public.trips
       set status = 'cancelled'::public.trip_status, cancelled_at = clock_timestamp(),
           cancelled_by = 'system', cancel_reason = 'no_driver'
     where status in ('requested'::public.trip_status, 'offered'::public.trip_status)
       and driver_id is null
       and requested_at < clock_timestamp()
         - make_interval(secs => public.trip_request_timeout(scheduled_ride_id is not null))
    returning id)
  select coalesce(array_agg(id), '{}') into v_ids from expired;
  if cardinality(v_ids) > 0 then
    update public.trips set cancellation_fee_settled_trip_id = null
     where cancellation_fee_settled_trip_id = any (v_ids);
  end if;
  return cardinality(v_ids);
end;
$$;
revoke all on function public.expire_stale_trip_requests() from public, anon, authenticated;

create or replace function public.reject_expired_trip_accept()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'accepted'::public.trip_status
     and old.status in ('requested'::public.trip_status, 'offered'::public.trip_status) then
    if old.requested_at < clock_timestamp()
         - make_interval(secs => public.trip_request_timeout(old.scheduled_ride_id is not null)) then
      raise exception 'request_expired' using errcode = 'P0001',
        hint = 'Esta solicitud ya venció. El pasajero puede pedir otra vez.';
    end if;
    if old.requested_vehicle_type <> 'sedan'::public.vehicle_type and not exists (
         select 1 from public.vehicles v
          where v.driver_id = new.driver_id and v.status = 'active'::public.vehicle_status and v.seat_capacity >= 6) then
      raise exception 'xl_vehicle_required' using errcode = 'P0001',
        hint = 'Este viaje es Pa’Hora XL: hace falta un vehículo activo de 6 asientos o más.';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.reject_expired_trip_accept() from public, anon, authenticated;

-- 5. Saved places -----------------------------------------------------------
create table if not exists public.saved_places (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null default 'favorite' check (kind in ('home', 'work', 'favorite')),
  label text not null check (length(btrim(label)) between 1 and 40),
  address text not null check (length(btrim(address)) between 3 and 300),
  latitude double precision not null check (latitude between 17.8 and 18.6),
  longitude double precision not null check (longitude between -68 and -65.1),
  created_at timestamptz not null default now()
);
create unique index if not exists saved_places_one_home_work on public.saved_places (user_id, kind) where kind in ('home', 'work');
create index if not exists saved_places_user on public.saved_places (user_id);
alter table public.saved_places enable row level security;
revoke all on public.saved_places from anon, authenticated;
grant select, insert, update, delete on public.saved_places to authenticated;
drop policy if exists saved_places_own on public.saved_places;
create policy saved_places_own on public.saved_places for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- 6. Reservations -------------------------------------------------------------
create table if not exists public.scheduled_rides (
  id uuid primary key default gen_random_uuid(),
  passenger_id uuid not null references public.profiles(id) on delete cascade,
  pickup_address text not null, pickup_lat double precision not null, pickup_lng double precision not null,
  dropoff_address text not null, dropoff_lat double precision not null, dropoff_lng double precision not null,
  route_distance_m integer not null, route_duration_s integer not null,
  requested_vehicle_type public.vehicle_type not null default 'sedan'
    check (requested_vehicle_type in ('sedan'::public.vehicle_type, 'suv'::public.vehicle_type)),
  payment_method text not null default 'cash' check (payment_method = 'cash'),
  rider_name text, rider_phone text,
  scheduled_for timestamptz not null,
  fare_estimate numeric,
  status text not null default 'scheduled' check (status in ('scheduled', 'dispatched', 'cancelled', 'failed')),
  trip_id uuid,
  failure_reason text,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz
);
create index if not exists scheduled_rides_due on public.scheduled_rides (scheduled_for) where status = 'scheduled';
create index if not exists scheduled_rides_passenger on public.scheduled_rides (passenger_id);
alter table public.scheduled_rides enable row level security;
revoke all on public.scheduled_rides from anon, authenticated;
grant select on public.scheduled_rides to authenticated;
drop policy if exists scheduled_rides_own on public.scheduled_rides;
create policy scheduled_rides_own on public.scheduled_rides for select to authenticated
  using ((select auth.uid()) = passenger_id);

create or replace function public.schedule_ride(
  p_pickup_address text, p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_address text, p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_route_distance_m integer, p_route_duration_s integer, p_scheduled_for timestamptz,
  p_vehicle_type text default 'sedan', p_rider_name text default null, p_rider_phone text default null)
returns public.scheduled_rides
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.scheduled_rides;
  v_straight double precision;
  v_fare jsonb;
  v_type public.vehicle_type;
begin
  if auth.uid() is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and role::text = 'pasajero') then
    raise exception 'passenger_required' using errcode = '42501';
  end if;
  if p_scheduled_for < clock_timestamp() + interval '20 minutes' or p_scheduled_for > clock_timestamp() + interval '30 days' then
    raise exception 'schedule_window' using errcode = 'P0001',
      hint = 'Reserva con al menos 20 minutos y hasta 30 días de anticipación.';
  end if;
  if p_vehicle_type not in ('sedan', 'suv') then raise exception 'invalid_vehicle_type' using errcode = '22023'; end if;
  v_type := p_vehicle_type::public.vehicle_type;
  if (select count(*) from public.scheduled_rides where passenger_id = auth.uid() and status = 'scheduled') >= 5 then
    raise exception 'too_many_reservations' using errcode = 'P0001', hint = 'Tienes 5 reservas activas. Cancela una para reservar otra.';
  end if;
  if not (p_pickup_lat between 17.8 and 18.6 and p_dropoff_lat between 17.8 and 18.6
      and p_pickup_lng between -68 and -65.1 and p_dropoff_lng between -68 and -65.1) then
    raise exception 'outside_puerto_rico' using errcode = '22023';
  end if;
  v_straight := 2 * 6371000 * asin(sqrt(power(sin(radians(p_dropoff_lat - p_pickup_lat) / 2), 2)
    + cos(radians(p_pickup_lat)) * cos(radians(p_dropoff_lat)) * power(sin(radians(p_dropoff_lng - p_pickup_lng) / 2), 2)));
  if p_route_distance_m is null or p_route_duration_s is null
     or p_route_distance_m < v_straight * 0.95 - 50 or p_route_distance_m > v_straight * 3 + 3000
     or p_route_distance_m > 400000 or p_route_duration_s < p_route_distance_m / 36.0
     or p_route_duration_s > p_route_distance_m / 0.8 + 900 then
    raise exception 'La ruta enviada no coincide con el origen y el destino del viaje' using errcode = '22023';
  end if;
  if p_rider_name is not null and length(btrim(p_rider_name)) not between 2 and 80 then
    raise exception 'invalid_rider' using errcode = '22023';
  end if;
  if p_rider_phone is not null and p_rider_phone !~ '^[0-9+() -]{7,20}$' then
    raise exception 'invalid_rider_phone' using errcode = '22023';
  end if;
  v_fare := public.compute_trip_fare(v_type, p_route_distance_m, p_route_duration_s);
  insert into public.scheduled_rides (passenger_id, pickup_address, pickup_lat, pickup_lng, dropoff_address, dropoff_lat, dropoff_lng,
    route_distance_m, route_duration_s, requested_vehicle_type, rider_name, rider_phone, scheduled_for, fare_estimate)
  values (auth.uid(), btrim(p_pickup_address), p_pickup_lat, p_pickup_lng, btrim(p_dropoff_address), p_dropoff_lat, p_dropoff_lng,
    p_route_distance_m, p_route_duration_s, v_type, nullif(btrim(p_rider_name), ''), nullif(btrim(p_rider_phone), ''), p_scheduled_for,
    case when v_fare is null then null else round((v_fare->>'total_cents')::numeric / 100, 2) end)
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function public.schedule_ride(text, double precision, double precision, text, double precision, double precision, integer, integer, timestamptz, text, text, text) from public, anon;
grant execute on function public.schedule_ride(text, double precision, double precision, text, double precision, double precision, integer, integer, timestamptz, text, text, text) to authenticated;

create or replace function public.cancel_scheduled_ride(p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.scheduled_rides set status = 'cancelled', cancelled_at = clock_timestamp()
   where id = p_id and passenger_id = auth.uid() and status = 'scheduled';
  if not found then raise exception 'reservation_not_cancellable' using errcode = 'P0001'; end if;
end;
$$;
revoke all on function public.cancel_scheduled_ride(uuid) from public, anon;
grant execute on function public.cancel_scheduled_ride(uuid) to authenticated;

-- Turns due reservations into normal requests (run every minute).
create or replace function public.dispatch_scheduled_rides()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r public.scheduled_rides;
  v_trip uuid;
  v_count integer := 0;
begin
  for r in select * from public.scheduled_rides
            where status = 'scheduled' and scheduled_for <= clock_timestamp() + interval '10 minutes'
            order by scheduled_for for update skip locked loop
    if r.scheduled_for < clock_timestamp() - interval '30 minutes' then
      update public.scheduled_rides set status = 'failed', failure_reason = 'too_late' where id = r.id;
      continue;
    end if;
    if exists (select 1 from public.trips where passenger_id = r.passenger_id
                and status in ('requested'::public.trip_status, 'offered'::public.trip_status, 'accepted'::public.trip_status,
                               'arrived'::public.trip_status, 'in_progress'::public.trip_status)) then
      update public.scheduled_rides set status = 'failed', failure_reason = 'active_trip' where id = r.id;
      continue;
    end if;
    begin
      insert into public.trips (passenger_id, pickup_address, pickup_lat, pickup_lng, dropoff_address, dropoff_lat, dropoff_lng,
        route_distance_m, route_duration_s, requested_vehicle_type, payment_method, rider_name, rider_phone,
        passenger_pin, scheduled_ride_id)
      values (r.passenger_id, r.pickup_address, r.pickup_lat, r.pickup_lng, r.dropoff_address, r.dropoff_lat, r.dropoff_lng,
        r.route_distance_m, r.route_duration_s, r.requested_vehicle_type, r.payment_method, r.rider_name, r.rider_phone,
        lpad((floor(random() * 10000))::int::text, 4, '0'), r.id)
      returning id into v_trip;
      update public.scheduled_rides set status = 'dispatched', trip_id = v_trip where id = r.id;
      v_count := v_count + 1;
    exception when others then
      update public.scheduled_rides set status = 'failed', failure_reason = left(sqlerrm, 200) where id = r.id;
    end;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.dispatch_scheduled_rides() from public, anon, authenticated;

-- 7. Cars near the pickup (rounded, no identities) ----------------------------
create or replace function public.nearby_drivers(p_lat double precision, p_lng double precision)
returns table (latitude double precision, longitude double precision, minutes_away integer)
language sql stable security definer set search_path = ''
as $$
  select round(d.current_lat::numeric, 3)::double precision, round(d.current_lng::numeric, 3)::double precision,
         greatest(1, ceil(dist.km / 0.5))::integer
    from public.drivers d
    cross join lateral (select 2 * 6371 * asin(sqrt(power(sin(radians(d.current_lat - p_lat) / 2), 2)
      + cos(radians(p_lat)) * cos(radians(d.current_lat)) * power(sin(radians(d.current_lng - p_lng) / 2), 2))) as km) dist
   where auth.uid() is not null
     and d.is_online and d.approval_status = 'approved'::public.driver_approval_status
     and d.current_lat is not null and d.current_lng is not null
     and d.location_updated_at > clock_timestamp() - interval '2 minutes'
     and dist.km <= 15
     and not exists (select 1 from public.trips t where t.driver_id = d.id
                      and t.status in ('accepted'::public.trip_status, 'arrived'::public.trip_status, 'in_progress'::public.trip_status))
   order by dist.km
   limit 8
$$;
revoke all on function public.nearby_drivers(double precision, double precision) from public, anon;
grant execute on function public.nearby_drivers(double precision, double precision) to authenticated;

-- 8. The other party of a trip (driver card / passenger card) ------------------
create or replace function public.get_trip_party(p_trip_id uuid)
returns table (driver_name text, driver_avatar_url text, driver_rating numeric, driver_trips bigint, driver_phone text,
  vehicle_make text, vehicle_model text, vehicle_year integer, vehicle_color text, vehicle_plate text, vehicle_seats integer,
  passenger_name text, passenger_rating numeric, passenger_phone text, rider_name text, rider_phone text)
language plpgsql stable security definer set search_path = ''
as $$
declare t public.trips; v_active boolean;
begin
  select * into t from public.trips where id = p_trip_id;
  if t.id is null or auth.uid() is null or (auth.uid() not in (t.passenger_id, coalesce(t.driver_id, t.passenger_id)) and not public.is_admin()) then
    raise exception 'trip_not_found' using errcode = 'P0002';
  end if;
  v_active := t.status in ('accepted'::public.trip_status, 'arrived'::public.trip_status, 'in_progress'::public.trip_status);
  return query
  select dp.full_name, dp.avatar_url, dp.rating,
         (select count(*) from public.trips x where x.driver_id = t.driver_id and x.status = 'completed'::public.trip_status),
         case when v_active then dp.phone end,
         v.make, v.model, v.year, v.color, v.plate, v.seat_capacity,
         pp.full_name, pp.rating, case when v_active then pp.phone end,
         t.rider_name, case when v_active then t.rider_phone end
    from (select 1) one
    left join public.profiles dp on dp.id = t.driver_id
    left join lateral (select * from public.vehicles vv where vv.driver_id = t.driver_id
                        order by (vv.status = 'active'::public.vehicle_status) desc limit 1) v on true
    left join public.profiles pp on pp.id = t.passenger_id;
end;
$$;
revoke all on function public.get_trip_party(uuid) from public, anon;
grant execute on function public.get_trip_party(uuid) to authenticated;

-- 9. Passenger view ------------------------------------------------------------
create or replace view public.passenger_trips with (security_invoker = true) as
 select id, status, passenger_id, driver_id, pickup_address, pickup_lat, pickup_lng,
    dropoff_address, dropoff_lat, dropoff_lng, fare_estimate, fare_final, distance_km,
    requested_at, accepted_at, started_at, completed_at, municipio, allow_cross_municipio,
    municipio_origen, municipio_destino, arrived_at, cancelled_at, cancelled_by, cancel_reason,
    payment_status, passenger_pin, wait_seconds, wait_fee_cents,
    cancellation_fee_cents, cancellation_fee_reason, pending_fees_cents, payment_method,
    requested_vehicle_type, rider_name, rider_phone, scheduled_ride_id
   from public.trips
  where passenger_id = auth.uid();

-- 10. Jobs ------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.unschedule(jobid) from cron.job where jobname = 'dispatch-scheduled-rides';
    perform cron.schedule('dispatch-scheduled-rides', '* * * * *', 'select public.dispatch_scheduled_rides()');
  end if;
end $$;
