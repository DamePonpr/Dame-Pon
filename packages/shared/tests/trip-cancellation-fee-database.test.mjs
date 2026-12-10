// ONLY a disposable local PostgreSQL, Unix socket and TCP disabled. Never remote.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'trip-cancel-pg-'));
const env = { PATH: `${process.env.PATH}:/usr/lib/postgresql/16/bin`, HOME: dir, LC_ALL: 'C' };
const args = ['-X', '-q', '-A', '-t', '-h', dir, '-p', '55474', '-U', 'cancel_owner', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
const P = '00000000-0000-0000-0000-000000000003', D = '00000000-0000-0000-0000-000000000001', X = '00000000-0000-0000-0000-000000000009';
let running = false;
function run(cmd, argv, input = '') { const r = spawnSync(cmd, argv, { env, input, encoding: 'utf8', timeout: 30000 }); if (r.error || r.status !== 0) throw Error(`${cmd}: ${r.error ?? r.stderr}`); return r.stdout.trim(); }
const sql = q => run('psql', args, q);
const as = (user, q) => sql(`set request.jwt.claims='${JSON.stringify({ sub: user })}';set role authenticated;\n${q}`);
const migration = name => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), 'utf8');

const caguas = [18.2341, -66.0485], coliseo = [18.4268, -66.0607];

before(() => {
  run('initdb', ['-D', join(dir, 'data'), '-U', 'cancel_owner', '-A', 'trust', '--no-locale']);
  run('pg_ctl', ['-D', join(dir, 'data'), '-l', join(dir, 'log'), '-o', `-k ${dir} -h '' -p 55474`, '-w', 'start']); running = true;
  sql(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::json->>'sub','')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    create type public.trip_status as enum ('requested','offered','accepted','arrived','in_progress','completed','cancelled');
    create type public.vehicle_type as enum ('sedan','suv','van','wagon','wheelchair_accessible');
    create function public.is_admin() returns boolean language sql stable as $$ select false $$;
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
});
after(() => { if (running) run('pg_ctl', ['-D', join(dir, 'data'), '-m', 'immediate', '-w', 'stop']); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => sql(`truncate public.trips; truncate public.drivers;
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


const ago = (id, column, seconds) => sql(`update public.trips set ${column} = clock_timestamp() - interval '${seconds} seconds' where id='${id}'`);
const fee = id => JSON.parse(sql(`select row_to_json(t) from (select status, cancelled_by, cancellation_fee_cents, cancellation_fee_reason, cancellation_fee_settled_trip_id from public.trips where id='${id}') t`));
function requested() {
  return as(P, `insert into public.trips(passenger_id,pickup_address,pickup_lat,pickup_lng,dropoff_address,dropoff_lat,dropoff_lng,passenger_pin,route_distance_m,route_duration_s)
    values('${P}','Caguas',${caguas[0]},${caguas[1]},'Coliseo',${coliseo[0]},${coliseo[1]},'1234',26400,1500) returning id`);
}

test('cancelar antes de que un conductor acepte no cuesta nada', () => {
  const id = requested();
  as(P, `select * from public.cancel_trip('${id}', null)`);
  assert.equal(fee(id).cancellation_fee_cents, null);
});

test('cancelar dentro de 2 minutos después de aceptado no cuesta nada', () => {
  const id = acceptedTrip();
  ago(id, 'accepted_at', 60);
  as(P, `select * from public.cancel_trip('${id}', null)`);
  assert.equal(fee(id).cancellation_fee_cents, null);
});

test('cancelar pasados 2 minutos o con el conductor ya en el lugar cuesta $5', () => {
  const late = acceptedTrip();
  ago(late, 'accepted_at', 180);
  as(P, `select * from public.cancel_trip('${late}', 'cambié de planes')`);
  assert.deepEqual([fee(late).cancellation_fee_cents, fee(late).cancellation_fee_reason], [500, 'late_cancel']);
  sql(`truncate public.trips`);
  const arrived = acceptedTrip();
  as(D, `select * from public.driver_arrived('${arrived}')`);
  as(P, `select * from public.cancel_trip('${arrived}', null)`);
  assert.equal(fee(arrived).cancellation_fee_cents, 500);
});

test('"no se presentó": solo tras 5 minutos de espera, y cobra $5', () => {
  const id = acceptedTrip();
  as(D, `select * from public.driver_arrived('${id}')`);
  assert.throws(() => as(D, `select * from public.cancel_trip('${id}', 'no_show')`), /no_show_too_early/);
  ago(id, 'arrived_at', 301);
  as(D, `select * from public.cancel_trip('${id}', 'no_show')`);
  assert.deepEqual([fee(id).cancelled_by, fee(id).cancellation_fee_cents, fee(id).cancellation_fee_reason], ['driver', 500, 'no_show']);
});

test('el conductor que cancela por otra razón no le cobra al pasajero', () => {
  const id = acceptedTrip();
  ago(id, 'accepted_at', 600);
  as(D, `select * from public.cancel_trip('${id}', 'goma vacía')`);
  assert.equal(fee(id).cancellation_fee_cents, null);
});

test('el cargo se suma al próximo viaje y vuelve a quedar pendiente si ese viaje se cancela gratis', () => {
  const first = acceptedTrip();
  ago(first, 'accepted_at', 180);
  as(P, `select * from public.cancel_trip('${first}', null)`);
  const next = requested();
  const row = JSON.parse(sql(`select row_to_json(t) from (select fare_estimate, pending_fees_cents, fare_breakdown from public.trips where id='${next}') t`));
  assert.equal(row.pending_fees_cents, 500);
  assert.equal(row.fare_breakdown.total_cents, row.fare_breakdown.ride_cents + row.fare_breakdown.insurance_cents + 500);
  assert.equal(Math.round(Number(row.fare_estimate) * 100), row.fare_breakdown.total_cents);
  assert.equal(fee(first).cancellation_fee_settled_trip_id, next);
  as(P, `select * from public.cancel_trip('${next}', null)`);
  assert.equal(fee(first).cancellation_fee_settled_trip_id, null);
  const third = requested();
  assert.equal(fee(first).cancellation_fee_settled_trip_id, third);
});

test('nadie puede borrarse el cargo por la API', () => {
  sql(`create policy passenger_updates_own on public.trips for update to authenticated using (auth.uid() = passenger_id)`);
  sql(`grant update (cancellation_fee_cents, pending_fees_cents) on public.trips to authenticated`);
  const first = acceptedTrip();
  ago(first, 'accepted_at', 180);
  as(P, `select * from public.cancel_trip('${first}', null)`);
  as(P, `update public.trips set cancellation_fee_cents = 0 where id='${first}'`);
  assert.equal(fee(first).cancellation_fee_cents, 500);
  sql(`drop policy passenger_updates_own on public.trips`);
});
