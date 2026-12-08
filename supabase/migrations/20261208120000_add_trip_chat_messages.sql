-- Chat between the passenger and the assigned driver of a trip.
-- Only the two participants can read the conversation. Messages can be sent
-- only while the trip is accepted, arrived or in progress, and they cannot be
-- edited or deleted by clients (an audit trail for support and safety).

create table if not exists public.trip_messages (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  sender_id uuid not null references auth.users (id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  constraint trip_messages_body_length
    check (char_length(btrim(body)) between 1 and 500)
);

create index if not exists trip_messages_trip_created_idx
  on public.trip_messages (trip_id, created_at);
create index if not exists trip_messages_sender_idx
  on public.trip_messages (sender_id);

-- Participant check without depending on the trips table RLS of the caller.
create or replace function public.is_trip_participant(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.trips
    where trips.id = p_trip_id
      and (select auth.uid()) is not null
      and (
        trips.passenger_id = (select auth.uid())
        or trips.driver_id = (select auth.uid())
      )
  );
$$;

create or replace function public.trip_chat_is_open(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.trips
    where trips.id = p_trip_id
      and trips.driver_id is not null
      and trips.status in (
        'accepted'::public.trip_status,
        'arrived'::public.trip_status,
        'in_progress'::public.trip_status
      )
  );
$$;

revoke all on function public.is_trip_participant(uuid) from public, anon;
revoke all on function public.trip_chat_is_open(uuid) from public, anon;
grant execute on function public.is_trip_participant(uuid) to authenticated;
grant execute on function public.trip_chat_is_open(uuid) to authenticated;

alter table public.trip_messages enable row level security;

revoke all on public.trip_messages from public, anon, authenticated;
grant select, insert on public.trip_messages to authenticated;

drop policy if exists trip_participants_read_messages on public.trip_messages;
create policy trip_participants_read_messages
  on public.trip_messages
  for select
  to authenticated
  using ((select public.is_trip_participant(trip_id)));

drop policy if exists trip_participants_send_messages on public.trip_messages;
create policy trip_participants_send_messages
  on public.trip_messages
  for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and (select public.is_trip_participant(trip_id))
    and (select public.trip_chat_is_open(trip_id))
  );

-- Server-side timestamp: clients cannot backdate or reorder messages.
create or replace function public.trip_messages_set_created_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_at := now();
  new.body := btrim(new.body);
  return new;
end;
$$;

revoke all on function public.trip_messages_set_created_at() from public, anon, authenticated;

drop trigger if exists trg_trip_messages_set_created_at on public.trip_messages;
create trigger trg_trip_messages_set_created_at
  before insert on public.trip_messages
  for each row execute function public.trip_messages_set_created_at();

-- Live delivery to the other participant (Realtime applies the select policy).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'trip_messages'
     ) then
    alter publication supabase_realtime add table public.trip_messages;
  end if;
end;
$$;
