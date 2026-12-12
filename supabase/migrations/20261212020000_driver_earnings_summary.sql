-- Driver earnings for the Uber-style home ("$X hoy") and the Ganancias tab.
-- The driver's share is the locked breakdown (70 % plus wait share); older
-- trips without a breakdown fall back to 70 % of the final fare.
create or replace function public.driver_earnings_summary()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with mine as (
    select t.completed_at,
           coalesce((t.fare_breakdown->>'final_driver_cents')::integer, (t.fare_breakdown->>'driver_cents')::integer,
                    round(coalesce(t.fare_final, 0) * 70)::integer) as cents
      from public.trips t
     where t.driver_id = (select auth.uid()) and t.status = 'completed'::public.trip_status and t.completed_at is not null
       and t.completed_at >= (date_trunc('week', clock_timestamp() at time zone 'America/Puerto_Rico') at time zone 'America/Puerto_Rico')
  ), today as (
    select * from mine where completed_at >= (date_trunc('day', clock_timestamp() at time zone 'America/Puerto_Rico') at time zone 'America/Puerto_Rico')
  )
  select jsonb_build_object(
    'today_cents', coalesce((select sum(cents) from today), 0),
    'today_trips', (select count(*) from today),
    'week_cents', coalesce((select sum(cents) from mine), 0),
    'week_trips', (select count(*) from mine))
$$;
revoke all on function public.driver_earnings_summary() from public, anon;
grant execute on function public.driver_earnings_summary() to authenticated;
