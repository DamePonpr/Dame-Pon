-- Requests that no driver accepts expire on their own (owner-approved: 5 minutes).
-- The trip is cancelled by 'system' with reason 'no_driver' and no fee; any
-- earlier pending fee it had claimed is released back to the passenger.
-- Admins also get a list of trips in progress and an audited cancel.

alter table public.fare_settings
  add column if not exists request_timeout_seconds integer not null default 300
    check (request_timeout_seconds between 60 and 3600);

create or replace function public.expire_stale_trip_requests()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_timeout integer;
  v_ids uuid[];
begin
  select coalesce(request_timeout_seconds, 300) into v_timeout from public.fare_settings where singleton;
  v_timeout := coalesce(v_timeout, 300);
  with expired as (
    update public.trips
       set status = 'cancelled'::public.trip_status,
           cancelled_at = clock_timestamp(),
           cancelled_by = 'system',
           cancel_reason = 'no_driver'
     where status in ('requested'::public.trip_status, 'offered'::public.trip_status)
       and driver_id is null
       and requested_at < clock_timestamp() - make_interval(secs => v_timeout)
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

-- An expired request cannot be accepted even in the minute before the job runs.
create or replace function public.reject_expired_trip_accept()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_timeout integer;
begin
  if new.status = 'accepted'::public.trip_status
     and old.status in ('requested'::public.trip_status, 'offered'::public.trip_status) then
    select coalesce(request_timeout_seconds, 300) into v_timeout from public.fare_settings where singleton;
    if old.requested_at < clock_timestamp() - make_interval(secs => coalesce(v_timeout, 300)) then
      raise exception 'request_expired' using errcode = 'P0001',
        hint = 'Esta solicitud ya venció. El pasajero puede pedir otra vez.';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.reject_expired_trip_accept() from public, anon, authenticated;
drop trigger if exists a_reject_expired_trip_accept on public.trips;
create trigger a_reject_expired_trip_accept
  before update of status on public.trips
  for each row execute function public.reject_expired_trip_accept();

-- Admin: trips not yet finished, oldest first.
create or replace function public.admin_active_trips()
returns table (id uuid, status text, requested_at timestamptz, accepted_at timestamptz, started_at timestamptz,
  pickup_address text, dropoff_address text, fare_estimate numeric, passenger_name text, driver_name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.admin_console_assert();
  return query
  select t.id, t.status::text, t.requested_at, t.accepted_at, t.started_at, t.pickup_address, t.dropoff_address,
         t.fare_estimate::numeric, p.full_name, d.full_name
    from public.trips t
    left join public.profiles p on p.id = t.passenger_id
    left join public.profiles d on d.id = t.driver_id
   where t.status in ('requested'::public.trip_status, 'offered'::public.trip_status, 'accepted'::public.trip_status,
                      'arrived'::public.trip_status, 'in_progress'::public.trip_status)
   order by t.requested_at
   limit 100;
end;
$$;
revoke all on function public.admin_active_trips() from public, anon;
grant execute on function public.admin_active_trips() to authenticated;

-- Admin: cancel a stuck trip, without fee, with a reason kept in the audit log.
create or replace function public.admin_cancel_trip(p_trip uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_from text;
begin
  perform public.admin_console_assert();
  select status::text into v_from from public.trips where id = p_trip for update;
  if v_from is null then raise exception 'trip_not_found' using errcode = 'P0002'; end if;
  if v_from in ('completed', 'cancelled') then raise exception 'trip_already_closed' using errcode = 'P0001'; end if;
  insert into public.admin_console_audit (actor_id, section, record_id, action, reason, from_status, to_status, request_key, request_hash)
  values (auth.uid(), 'trips', p_trip, 'cancel_trip', btrim(coalesce(p_reason, '')), v_from, 'cancelled', gen_random_uuid(), 'trips');
  update public.trips
     set status = 'cancelled'::public.trip_status, cancelled_at = clock_timestamp(),
         cancelled_by = 'admin', cancel_reason = 'admin',
         cancellation_fee_cents = null, cancellation_fee_reason = null
   where id = p_trip;
  update public.trips set cancellation_fee_settled_trip_id = null where cancellation_fee_settled_trip_id = p_trip;
end;
$$;
revoke all on function public.admin_cancel_trip(uuid, text) from public, anon;
grant execute on function public.admin_cancel_trip(uuid, text) to authenticated;

-- Run the expiry every minute where pg_cron exists (Supabase). Local test
-- databases without it simply skip the schedule.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.unschedule(jobid) from cron.job where jobname = 'expire-trip-requests';
    perform cron.schedule('expire-trip-requests', '* * * * *', 'select public.expire_stale_trip_requests()');
  end if;
end $$;
