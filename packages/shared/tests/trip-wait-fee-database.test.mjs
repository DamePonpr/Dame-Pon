// ONLY a disposable local PostgreSQL, Unix socket and TCP disabled. Never remote.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'trip-wait-pg-'));
const env = { PATH: `${process.env.PATH}:/usr/lib/postgresql/16/bin`, HOME: dir, LC_ALL: 'C' };
const args = ['-X', '-q', '-A', '-t', '-h', dir, '-p', '55473', '-U', 'wait_owner', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
const P = '00000000-0000-0000-0000-000000000003', D = '00000000-0000-0000-0000-000000000001', X = '00000000-0000-0000-0000-000000000009';
let running = false;
function run(cmd, argv, input = '') { const r = spawnSync(cmd, argv, { env, input, encoding: 'utf8', timeout: 30000 }); if (r.error || r.status !== 0) throw Error(`${cmd}: ${r.error ?? r.stderr}`); return r.stdout.trim(); }
const sql = q => run('psql', args, q);
const as = (user, q) => sql(`set request.jwt.claims='${JSON.stringify({ sub: user })}';set role authenticated;\n${q}`);
const migration = name => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), 'utf8');

const caguas = [18.2341, -66.0485], coliseo = [18.4268, -66.0607];

before(() => {
  run('initdb', ['-D', join(dir, 'data'), '-U', 'wait_owner', '-A', 'trust', '--no-locale']);
  run('pg_ctl', ['-D', join(dir, 'data'), '-l', join(dir, 'log'), '-o', `-k ${dir} -h '' -p 55473`, '-w', 'start']); running = true;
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
      arrived_at timestamptz, cancelled_at timestamptz, cancelled_by uuid, cancel_reason text, payment_status text);
    create type public.openride_trip_result as (id uuid, status public.trip_status, passenger_id uuid, driver_id uuid,
      pickup_address text, pickup_lat double precision, pickup_lng double precision, dropoff_address text, dropoff_lat double precision,
      dropoff_lng double precision, fare_estimate numeric, fare_final numeric, distance_km numeric, requested_at timestamptz,
      accepted_at timestamptz, started_at timestamptz, completed_at timestamptz, municipio text, allow_cross_municipio boolean,
      municipio_origen text, municipio_destino text, arrived_at timestamptz, cancelled_at timestamptz, cancelled_by uuid,
      cancel_reason text, payment_status text);
    alter table public.trips enable row level security;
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

test('1:50 gratis: esperar 1 minuto 40 segundos no cobra nada', () => {
  const id = acceptedTrip();
  as(D, `select * from public.driver_arrived('${id}')`);
  waited(id, 100);
  as(D, `select public.start_trip('${id}')`);
  as(D, `select public.complete_trip('${id}')`);
  const r = row(id);
  assert.equal(r.wait_fee_cents, 0);
  assert.equal(Number(r.fare_final), Number(r.fare_estimate));
});

test('después de 1:50 se cobra $1.00 por minuto, prorrateado, y se reparte 70/30', () => {
  const id = acceptedTrip();
  as(D, `select * from public.driver_arrived('${id}')`);
  waited(id, 290); // 4:50 → 3 minutos cobrables = $3.00
  as(D, `select public.start_trip('${id}')`);
  as(D, `select public.complete_trip('${id}')`);
  const r = row(id);
  assert.ok(r.wait_seconds >= 290 && r.wait_seconds <= 291);
  assert.ok(r.wait_fee_cents >= 300 && r.wait_fee_cents <= 302);
  assert.equal(Math.round((Number(r.fare_final) - Number(r.fare_estimate)) * 100), r.wait_fee_cents);
  assert.equal(r.fare_breakdown.final_total_cents, r.fare_breakdown.total_cents + r.wait_fee_cents);
  assert.equal(r.fare_breakdown.final_driver_cents - r.fare_breakdown.driver_cents, Math.round(r.wait_fee_cents * 0.7));
});

test('el cobro de espera tiene un tope de 20 minutos cobrables ($20)', () => {
  const id = acceptedTrip();
  as(D, `select * from public.driver_arrived('${id}')`);
  waited(id, 3 * 3600);
  as(D, `select public.start_trip('${id}')`);
  assert.equal(row(id).wait_fee_cents, 2000);
});

test('no se puede marcar "Llegué" lejos del punto de recogida ni con GPS viejo', () => {
  const id = acceptedTrip();
  sql(`update public.drivers set current_lat=${coliseo[0]}, current_lng=${coliseo[1]} where id='${D}'`);
  assert.throws(() => as(D, `select * from public.driver_arrived('${id}')`), /driver_not_at_pickup/);
  sql(`update public.drivers set current_lat=${caguas[0]}, current_lng=${caguas[1]}, location_updated_at=now()-interval '10 minutes' where id='${D}'`);
  assert.throws(() => as(D, `select * from public.driver_arrived('${id}')`), /driver_location_stale/);
  assert.equal(row(id).status, 'accepted');
});

test('solo el conductor asignado marca la llegada', () => {
  const id = acceptedTrip();
  assert.throws(() => as(X, `select * from public.driver_arrived('${id}')`), /Solo el conductor asignado/);
  assert.throws(() => as(P, `select * from public.driver_arrived('${id}')`), /Solo el conductor asignado/);
});

test('el conductor no puede inventarse la hora de llegada ni el cobro por la API', () => {
  const id = acceptedTrip();
  as(D, `update public.trips set status='arrived', arrived_at=now()-interval '2 hours' where id='${id}'`);
  assert.equal(sql(`select coalesce(arrived_at::text,'null') from public.trips where id='${id}'`), 'null');
  as(D, `select public.start_trip('${id}')`);
  assert.equal(row(id).wait_fee_cents, null);
});

test('si el conductor no marca "Llegué", el viaje funciona sin cobro de espera', () => {
  const id = acceptedTrip();
  as(D, `select public.start_trip('${id}')`);
  as(D, `select public.complete_trip('${id}')`);
  const r = row(id);
  assert.equal(r.wait_fee_cents, null);
  assert.equal(Number(r.fare_final), Number(r.fare_estimate));
  assert.equal(r.fare_breakdown.wait_cents, 0);
});
