-- Pa'Hora dispatch, Wayride model:
--  * Each request is offered to ONE driver at a time: the nearest approved, online,
--    free driver with a fresh GPS position, within 25 km of the pickup.
--  * The driver has 25 seconds to accept. Decline or timeout -> next driver.
--  * Drivers only see the trip offered to them (no broadcast list).
--  * Driver zone (municipio / limítrofes / isla) is stored server-side and
--    respected: in-zone drivers first; out-of-zone only for drivers who asked
--    for those alerts; a driver returning to the zone gets trips that end there.

-- ---------------------------------------------------------------- driver zone
alter table public.drivers
  add column if not exists zone_mode text not null default 'isla',
  add column if not exists zone_km numeric not null default 25,
  add column if not exists zone_lat double precision,
  add column if not exists zone_lng double precision,
  add column if not exists zone_label text,
  add column if not exists out_of_zone_alerts boolean not null default true,
  add column if not exists zone_returning boolean not null default false;

do $$ begin
  alter table public.drivers add constraint drivers_zone_valid check (
    zone_mode in ('municipio', 'limitrofes', 'isla')
    and zone_km between 1 and 100
    and (zone_lat is null) = (zone_lng is null)
    and (zone_lat is null or (zone_lat between -90 and 90 and zone_lng between -180 and 180))
    and (zone_label is null or length(zone_label) <= 60));
exception when duplicate_object then null; end $$;

create or replace function public.km_between(a_lat double precision, a_lng double precision,
  b_lat double precision, b_lng double precision)
returns double precision language sql immutable parallel safe set search_path = '' as $$
  select 2 * 6371 * asin(sqrt(least(1,
    power(sin(radians(b_lat - a_lat) / 2), 2)
    + cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2))))
$$;

create or replace function public.zone_contains(p_mode text, p_km numeric,
  p_zone_lat double precision, p_zone_lng double precision, p_lat double precision, p_lng double precision)
returns boolean language sql immutable parallel safe set search_path = '' as $$
  select p_mode = 'isla' or p_zone_lat is null or p_lat is null
    or public.km_between(p_zone_lat, p_zone_lng, p_lat, p_lng) <= p_km
$$;

create or replace function public.set_driver_zone(p_mode text, p_km numeric,
  p_lat double precision, p_lng double precision, p_label text,
  p_alerts boolean default true, p_returning boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (select 1 from public.drivers where id = auth.uid()) then
    raise exception 'driver_required' using errcode = '42501';
  end if;
  if p_mode not in ('municipio', 'limitrofes', 'isla') or p_km is null or p_km not between 1 and 100
     or (p_lat is null) <> (p_lng is null) then
    raise exception 'invalid_zone' using errcode = '22023', hint = 'Zona inválida.';
  end if;
  update public.drivers
     set zone_mode = p_mode, zone_km = p_km, zone_lat = p_lat, zone_lng = p_lng,
         zone_label = left(nullif(btrim(p_label), ''), 60),
         out_of_zone_alerts = coalesce(p_alerts, true), zone_returning = coalesce(p_returning, false)
   where id = auth.uid();
end $$;

-- --------------------------------------------------------------- offer state
alter table public.trips
  add column if not exists offered_driver_id uuid references public.drivers(id) on delete set null,
  add column if not exists offer_expires_at timestamptz;
create index if not exists trips_offered_driver_idx on public.trips (offered_driver_id) where status = 'offered';
create index if not exists trips_waiting_dispatch_idx on public.trips (requested_at) where status = 'requested' and driver_id is null;

create table if not exists public.trip_dispatch_offers (
  trip_id uuid not null references public.trips(id) on delete cascade,
  driver_id uuid not null references public.drivers(id) on delete cascade,
  status text not null default 'offered' check (status in ('offered', 'accepted', 'declined', 'expired')),
  offered_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  decided_at timestamptz,
  primary key (trip_id, driver_id));
-- A driver never holds two live offers.
create unique index if not exists trip_dispatch_offers_one_live_per_driver on public.trip_dispatch_offers (driver_id) where status = 'offered';
alter table public.trip_dispatch_offers enable row level security;
drop policy if exists drivers_read_own_offers on public.trip_dispatch_offers;
create policy drivers_read_own_offers on public.trip_dispatch_offers for select to authenticated
  using (driver_id = (select auth.uid()));
revoke all on public.trip_dispatch_offers from anon, authenticated;
grant select on public.trip_dispatch_offers to authenticated;

-- Clients may never write the offer columns directly.
create or replace function public.guard_trip_offer_fields()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.offered_driver_id := null; new.offer_expires_at := null;
    else
      new.offered_driver_id := old.offered_driver_id; new.offer_expires_at := old.offer_expires_at;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists a_guard_trip_offer_fields on public.trips;
create trigger a_guard_trip_offer_fields before insert or update on public.trips
  for each row execute function public.guard_trip_offer_fields();

create or replace function public.dispatch_offer_seconds() returns integer
language sql immutable set search_path = '' as $$ select 25 $$;

-- Offer the trip to the best driver. Caller must not hold driver locks.
create or replace function public.dispatch_trip(p_trip_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  t public.trips%rowtype;
  v_driver uuid;
  v_expires timestamptz;
begin
  select * into t from public.trips where id = p_trip_id for update skip locked;
  if not found or t.status <> 'requested' or t.driver_id is not null or t.pickup_lat is null then
    return null;
  end if;

  select d.id into v_driver
    from public.drivers d
    join public.profiles p on p.id = d.id and p.role::text = 'conductor'
   where d.approval_status::text = 'approved' and d.is_online and d.status_kind::text = 'online'
     and d.id <> t.passenger_id
     and d.current_lat is not null and d.current_lng is not null
     and case when public.driver_requires_fresh_gps(d.id) then public.driver_presence_is_fresh(d.id)
              else d.location_updated_at > clock_timestamp() - interval '90 seconds' end
     and not exists (select 1 from public.trips a where a.driver_id = d.id
                       and a.status::text in ('accepted', 'arrived', 'in_progress'))
     and not exists (select 1 from public.trip_dispatch_offers o where o.driver_id = d.id and o.status = 'offered')
     and not exists (select 1 from public.trip_dispatch_offers o where o.trip_id = t.id and o.driver_id = d.id)
     and (t.requested_vehicle_type is null or t.requested_vehicle_type::text = 'sedan'
          or exists (select 1 from public.vehicles v where v.driver_id = d.id
                       and v.status::text = 'active' and v.seat_capacity >= 6))
     and public.km_between(d.current_lat, d.current_lng, t.pickup_lat, t.pickup_lng) < 25
     and (d.out_of_zone_alerts
          or public.zone_contains(d.zone_mode, d.zone_km, d.zone_lat, d.zone_lng, t.pickup_lat, t.pickup_lng)
          or (d.zone_returning
              and public.zone_contains(d.zone_mode, d.zone_km, d.zone_lat, d.zone_lng, t.dropoff_lat, t.dropoff_lng)))
   order by
     case when public.zone_contains(d.zone_mode, d.zone_km, d.zone_lat, d.zone_lng, t.pickup_lat, t.pickup_lng)
            or (d.zone_returning
                and public.zone_contains(d.zone_mode, d.zone_km, d.zone_lat, d.zone_lng, t.dropoff_lat, t.dropoff_lng))
          then 0 else 1 end,
     power(d.current_lat - t.pickup_lat, 2)
       + power((d.current_lng - t.pickup_lng) * cos(radians(t.pickup_lat)), 2),
     d.id
   limit 1
   for update of d skip locked;

  if v_driver is null then return null; end if;

  v_expires := clock_timestamp() + make_interval(secs => public.dispatch_offer_seconds());
  begin
    insert into public.trip_dispatch_offers (trip_id, driver_id, expires_at) values (t.id, v_driver, v_expires);
  exception when unique_violation then
    return null; -- another transaction just reserved this driver; the next tick retries
  end;
  update public.trips
     set status = 'offered'::public.trip_status, offered_driver_id = v_driver, offer_expires_at = v_expires
   where id = t.id;
  return v_driver;
end $$;

-- Expire stale offers, then offer every waiting trip. Runs every few seconds.
create or replace function public.dispatch_tick()
returns integer language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('pahora-dispatch')::bigint) then return 0; end if;

  for r in
    select t.id, t.offered_driver_id
      from public.trips t
      left join public.drivers d on d.id = t.offered_driver_id
     where t.status = 'offered' and t.driver_id is null
       and (t.offer_expires_at is null or t.offer_expires_at <= clock_timestamp()
            or d.id is null or not d.is_online or d.approval_status::text <> 'approved'
            or (public.driver_requires_fresh_gps(d.id) and not public.driver_presence_is_fresh(d.id)))
     order by t.requested_at
     for update of t skip locked
  loop
    update public.trip_dispatch_offers set status = 'expired', decided_at = clock_timestamp()
     where trip_id = r.id and driver_id = r.offered_driver_id and status = 'offered';
    update public.trips
       set status = 'requested'::public.trip_status, offered_driver_id = null, offer_expires_at = null
     where id = r.id;
  end loop;

  -- Offers whose trip moved on (accepted elsewhere, cancelled, expired).
  update public.trip_dispatch_offers o set status = 'expired', decided_at = clock_timestamp()
   where o.status = 'offered' and not exists (
     select 1 from public.trips t where t.id = o.trip_id and t.status = 'offered' and t.offered_driver_id = o.driver_id);

  for r in select id from public.trips where status = 'requested' and driver_id is null order by requested_at loop
    if public.dispatch_trip(r.id) is not null then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- A new request is offered immediately; a dispatch failure never blocks the request.
create or replace function public.dispatch_new_trip()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform public.dispatch_trip(new.id);
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists zz_dispatch_new_trip on public.trips;
create trigger zz_dispatch_new_trip after insert on public.trips
  for each row when (new.status = 'requested' and new.driver_id is null)
  execute function public.dispatch_new_trip();

create or replace function public.decline_trip_offer(p_trip_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.trips
     set status = 'requested'::public.trip_status, offered_driver_id = null, offer_expires_at = null
   where id = p_trip_id and status = 'offered' and driver_id is null and offered_driver_id = auth.uid();
  if not found then
    raise exception 'offer_unavailable' using errcode = 'P0001', hint = 'Esta oferta ya no está disponible.';
  end if;
  update public.trip_dispatch_offers set status = 'declined', decided_at = clock_timestamp()
   where trip_id = p_trip_id and driver_id = auth.uid() and status = 'offered';
  perform public.dispatch_trip(p_trip_id);
end $$;

-- Only the driver holding a live offer can accept it.
create or replace function public.accept_trip(p_trip_id uuid)
returns setof public.openride_trip_result language plpgsql security definer set search_path = public as $$
declare v_trip public.trips%rowtype;
begin
  select * into v_trip from public.trips where id = p_trip_id for update;
  if not found or v_trip.status <> 'offered' or v_trip.driver_id is not null
     or v_trip.offered_driver_id is distinct from auth.uid() then
    raise exception 'offer_unavailable' using errcode = 'P0001', hint = 'Esta oferta ya no está disponible.';
  end if;
  if v_trip.offer_expires_at is null or v_trip.offer_expires_at <= clock_timestamp() then
    raise exception 'offer_expired' using errcode = 'P0001', hint = 'Se acabó el tiempo para aceptar esta oferta.';
  end if;

  update public.trips
     set driver_id = auth.uid(), status = 'accepted'::public.trip_status, accepted_at = clock_timestamp(),
         offer_expires_at = null
   where id = p_trip_id
     and exists (
       select 1 from public.profiles join public.drivers on drivers.id = profiles.id
        where profiles.id = auth.uid() and profiles.role = 'conductor'::public.user_role
          and drivers.approval_status = 'approved'::public.driver_approval_status
          and drivers.status_kind = 'online'::public.driver_status_kind and drivers.is_online = true);
  if not found then
    raise exception 'Only an approved online driver can accept an open trip' using errcode = '42501';
  end if;
  update public.trip_dispatch_offers set status = 'accepted', decided_at = clock_timestamp()
   where trip_id = p_trip_id and driver_id = auth.uid() and status = 'offered';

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
end $$;

-- Drivers read only the trip offered to them (plus their own trips).
drop policy if exists approved_online_drivers_read_openride_requests on public.trips;
drop policy if exists offered_driver_reads_offer on public.trips;
create policy offered_driver_reads_offer on public.trips for select to authenticated
  using (status = 'offered' and offered_driver_id = (select auth.uid()));

revoke all on function public.dispatch_trip(uuid), public.dispatch_tick(), public.dispatch_new_trip(),
  public.guard_trip_offer_fields() from public, anon, authenticated;
revoke all on function public.set_driver_zone(text, numeric, double precision, double precision, text, boolean, boolean),
  public.decline_trip_offer(uuid), public.accept_trip(uuid) from public, anon;
grant execute on function public.set_driver_zone(text, numeric, double precision, double precision, text, boolean, boolean),
  public.decline_trip_offer(uuid), public.accept_trip(uuid) to authenticated;
grant execute on function public.km_between(double precision, double precision, double precision, double precision),
  public.zone_contains(text, numeric, double precision, double precision, double precision, double precision) to authenticated;

do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'pahora-dispatch-tick';
    perform cron.schedule('pahora-dispatch-tick', '5 seconds', 'select public.dispatch_tick()');
  end if;
end $$;
