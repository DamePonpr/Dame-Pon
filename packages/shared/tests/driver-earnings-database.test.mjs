// ONLY a disposable local PostgreSQL, Unix socket and TCP disabled. Never remote.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'driver-earn-pg-'));
const env = { PATH: `${process.env.PATH}:/usr/lib/postgresql/16/bin`, HOME: dir, LC_ALL: 'C' };
const args = ['-X', '-q', '-A', '-t', '-h', dir, '-p', '55478', '-U', 'earn_owner', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
const A = '00000000-0000-0000-0000-0000000000ad', P = '00000000-0000-0000-0000-000000000003', D = '00000000-0000-0000-0000-000000000001', X = '00000000-0000-0000-0000-000000000009';
let running = false;
function run(cmd, argv, input = '') { const r = spawnSync(cmd, argv, { env, input, encoding: 'utf8', timeout: 30000 }); if (r.error || r.status !== 0) throw Error(`${cmd}: ${r.error ?? r.stderr}`); return r.stdout.trim(); }
const sql = q => run('psql', args, q);
const as = (user, q) => sql(`set request.jwt.claims='${JSON.stringify({ sub: user })}';set role authenticated;\n${q}`);
const migration = name => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), 'utf8');

const caguas = [18.2341, -66.0485], coliseo = [18.4268, -66.0607];

before(() => {
  run('initdb', ['-D', join(dir, 'data'), '-U', 'earn_owner', '-A', 'trust', '--no-locale']);
  run('pg_ctl', ['-D', join(dir, 'data'), '-l', join(dir, 'log'), '-o', `-k ${dir} -h '' -p 55478`, '-w', 'start']); running = true;
  sql(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::json->>'sub','')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    create type public.trip_status as enum ('requested','offered','accepted','arrived','in_progress','completed','cancelled');
    create type public.vehicle_type as enum ('sedan','suv','van','wagon','wheelchair_accessible');
    create function public.is_admin() returns boolean language sql stable as $$ select auth.uid() = '00000000-0000-0000-0000-0000000000ad'::uuid $$;
    create table auth.users (id uuid primary key, email text);
    create table public.profiles (id uuid primary key, role text not null, full_name text, phone text);
    create table public.admin_console_audit (id uuid primary key default gen_random_uuid(), actor_id uuid not null references public.profiles(id),
      section text not null, record_id uuid not null, action text not null, reason text not null check (length(btrim(reason)) between 10 and 1000),
      from_status text, to_status text, created_at timestamptz not null default now(), request_key uuid not null, request_hash text not null,
      evidence_path text, record_revision integer, parent_audit_id uuid, unique (actor_id, request_key));
    create function public.admin_console_assert() returns void language plpgsql as $$ begin
      if auth.uid() is null or public.is_admin() is distinct from true then raise exception 'admin_required' using errcode='42501'; end if; end $$;
    grant execute on function public.admin_console_assert() to authenticated;
    create table public.fare_rules (id uuid primary key default gen_random_uuid(), nombre text not null, municipio_id text,
      vehicle_type public.vehicle_type not null, base_cents int not null, per_km_cents int not null, per_min_cents int not null,
      minimum_cents int not null, night_surcharge_pct int not null default 0, is_active boolean not null default true,
      active_from timestamptz default now(), active_to timestamptz, created_at timestamptz default now(), updated_at timestamptz default now());
    insert into public.fare_rules(nombre,vehicle_type,base_cents,per_km_cents,per_min_cents,minimum_cents) values ('Regla de ejemplo','sedan',300,125,25,500);
    create table public.drivers (id uuid primary key, current_lat double precision, current_lng double precision, location_updated_at timestamptz);
    create table public.trips (id uuid primary key default gen_random_uuid(), status public.trip_status not null default 'requested',
      passenger_id uuid not null, driver_id uuid, pickup_address text, pickup_lat double precision, pickup_lng double precision,
      dropoff_address text, dropoff_lat double precision, dropoff_lng double precision, fare_estimate numeric, fare_final numeric,
      distance_km numeric, passenger_pin text, requested_at timestamptz default now(), accepted_at timestamptz, started_at timestamptz,
      completed_at timestamptz, municipio text, allow_cross_municipio boolean, municipio_origen text, municipio_destino text,
      arrived_at timestamptz, cancelled_at timestamptz, cancelled_by text, cancel_reason text, payment_status text);
    create type public.openride_trip_result as (id uuid, status public.trip_status, passenger_id uuid, driver_id uuid,
      pickup_address text, pickup_lat double precision, pickup_lng double precision, dropoff_address text, dropoff_lat double precision,
      dropoff_lng double precision, fare_estimate numeric, fare_final numeric, distance_km numeric, requested_at timestamptz,
      accepted_at timestamptz, started_at timestamptz, completed_at timestamptz, municipio text, allow_cross_municipio boolean,
      municipio_origen text, municipio_destino text, arrived_at timestamptz, cancelled_at timestamptz, cancelled_by text,
      cancel_reason text, payment_status text);
    alter table public.trips enable row level security;
    alter table public.trips add column if not exists status_legacy text;
    grant select, insert on public.trips to authenticated;
    grant update (status, arrived_at, fare_final) on public.trips to authenticated;
    create policy reads_own on public.trips for select to authenticated using (auth.uid() in (passenger_id, driver_id));
    create policy driver_updates_own on public.trips for update to authenticated using (auth.uid() = driver_id);
    create policy authenticated_passengers_insert_openride_requests on public.trips for insert to authenticated
      with check (auth.uid() = passenger_id and driver_id is null and status = 'requested' and fare_estimate is null and distance_km is null);
    create function public.start_trip(p_trip_id uuid) returns void language sql security definer set search_path = '' as $$
      update public.trips set status = 'in_progress', started_at = clock_timestamp() where id = p_trip_id and status in ('accepted','arrived') $$;
    create function public.complete_trip(p_trip_id uuid) returns void language sql security definer set search_path = '' as $$
      update public.trips set status = 'completed', completed_at = clock_timestamp() where id = p_trip_id $$;
    grant execute on function public.start_trip(uuid), public.complete_trip(uuid) to authenticated;`);
  sql(migration('20261209010000_dame_pon_fare_table_v1.sql'));
  sql(migration('20261209020000_trip_fixed_fare.sql'));
  sql(migration('20261209130000_trip_wait_fee.sql'));
  sql(migration('20261210140000_trip_cancellation_fee.sql'));
  sql(migration('20261210160000_trip_payment_methods.sql'));
  sql(`alter table public.profiles add column avatar_url text, add column rating numeric;
    create type public.driver_approval_status as enum ('pending_documents','pending_review','approved','suspended','offboarded');
    create type public.vehicle_status as enum ('pending','active','out_of_service','retired');
    alter table public.drivers add column is_online boolean default false, add column approval_status public.driver_approval_status default 'approved';
    create table public.vehicles (id uuid primary key default gen_random_uuid(), driver_id uuid, make text, model text, year int, plate text,
      color text, vehicle_type public.vehicle_type default 'sedan', seat_capacity int default 4, status public.vehicle_status default 'active');
    insert into public.fare_rules(nombre,vehicle_type,base_cents,per_km_cents,per_min_cents,minimum_cents) values ('XL de ejemplo','suv',250,84,30,1000);`);
  sql(migration('20261211030000_trip_request_expiry.sql'));
  sql(migration('20261211140000_passenger_uber_flow.sql'));
  sql(migration('20261212020000_driver_earnings_summary.sql'));
  sql(`insert into auth.users values ('${P}','pasajera@example.com'),('${D}','chofer@example.com'),('${A}','admin@example.com');
    insert into public.profiles values ('${P}','pasajero','Ana Rivera','7875550001'),('${D}','conductor','Luis Chofer',null),('${A}','admin','Admin',null);`);
});
after(() => { if (running) run('pg_ctl', ['-D', join(dir, 'data'), '-m', 'immediate', '-w', 'stop']); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => sql(`truncate public.trips, public.passenger_credit, public.credit_payments, public.scheduled_rides, public.saved_places, public.vehicles; truncate public.drivers;
  insert into public.vehicles(driver_id,make,model,year,plate,color,seat_capacity) values ('${D}','Hyundai','Elantra',2022,'KAS658','Negro',4);
  insert into public.drivers values ('${D}', ${caguas[0]}, ${caguas[1]}, now()), ('${X}', ${caguas[0]}, ${caguas[1]}, now());`));

function acceptedTrip() {
  const id = as(P, `insert into public.trips(passenger_id,pickup_address,pickup_lat,pickup_lng,dropoff_address,dropoff_lat,dropoff_lng,passenger_pin,route_distance_m,route_duration_s)
    values('${P}','Caguas',${caguas[0]},${caguas[1]},'Coliseo',${coliseo[0]},${coliseo[1]},'1234',26400,1500) returning id`);
  sql(`update public.trips set driver_id='${D}', status='accepted', accepted_at=now() where id='${id}'`);
  return id;
}
// Moves the arrival back in time as the database owner (simulates waiting).
const waited = (id, seconds) => sql(`update public.trips set arrived_at = clock_timestamp() - interval '${seconds} seconds' where id='${id}'`);
const row = id => JSON.parse(sql(`select row_to_json(t) from (select status, wait_seconds, wait_fee_cents, fare_estimate, fare_final, fare_breakdown from public.trips where id='${id}') t`));


function trip() {
  return as(P, `insert into public.trips(passenger_id,pickup_address,pickup_lat,pickup_lng,dropoff_address,dropoff_lat,dropoff_lng,passenger_pin,route_distance_m,route_duration_s)
    values('${P}','Caguas',${caguas[0]},${caguas[1]},'Coliseo',${coliseo[0]},${coliseo[1]},'1234',26400,1500) returning id`);
}
const summary = who => JSON.parse(as(who, `select public.driver_earnings_summary()`));

test('ganancias del día y la semana: solo viajes completados del conductor, con su 70 %', () => {
  const a = trip(), b = trip(), c = trip();
  for (const id of [a, b]) {
    sql(`update public.trips set driver_id='${D}', status='accepted', accepted_at=now() where id='${id}'`);
    sql(`update public.trips set status='in_progress', started_at=now() where id='${id}'`);
    sql(`update public.trips set status='completed', completed_at=now() where id='${id}'`);
  }
  sql(`update public.trips set driver_id='${D}', status='cancelled', cancelled_at=now() where id='${c}'`);
  const expected = Number(sql(`select sum((fare_breakdown->>'final_driver_cents')::int) from public.trips where id in ('${a}','${b}')`));
  const s = summary(D);
  assert.equal(s.today_trips, 2);
  assert.equal(s.today_cents, expected);
  assert.equal(s.week_cents, expected);
  assert.ok(expected > 0);
  assert.equal(summary(X).today_cents, 0);
  assert.equal(summary(P).today_trips, 0);
});

test('un viaje de la semana pasada no cuenta', () => {
  const id = trip();
  sql(`update public.trips set driver_id='${D}', status='completed', completed_at=now() - interval '8 days', fare_final = 20 where id='${id}'`);
  assert.equal(summary(D).week_trips, 0);
});
