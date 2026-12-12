// ONLY a disposable local PostgreSQL, Unix socket and TCP disabled. Never remote.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'wayride-dispatch-pg-'));
const env = { PATH: `${process.env.PATH}:/usr/lib/postgresql/16/bin`, HOME: dir, LC_ALL: 'C' };
const args = ['-X', '-q', '-A', '-t', '-h', dir, '-p', '55479', '-U', 'wr_owner', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
let running = false;
function run(cmd, argv, input = '') {
  const r = spawnSync(cmd, argv, { env, input, encoding: 'utf8', timeout: 30000 });
  if (r.error || r.status !== 0) throw Error(`${cmd}: ${r.error ?? r.stderr}`);
  return r.stdout.trim();
}
const sql = q => run('psql', args, q);
const as = (user, q) => sql(`set request.jwt.claims='${JSON.stringify({ sub: user })}';set role authenticated;\n${q}`);
const fails = (user, q, pattern) => assert.throws(() => as(user, q), pattern);
const migration = name => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), 'utf8');

const P = '00000000-0000-0000-0000-00000000000a';
const NEAR = '00000000-0000-0000-0000-000000000001'; // Caguas, 1 km from pickup
const MID = '00000000-0000-0000-0000-000000000002';  // 6 km from pickup
const FAR = '00000000-0000-0000-0000-000000000003';  // San Juan, ~25+ km
const caguas = [18.2341, -66.0485];

before(() => {
  run('initdb', ['-D', join(dir, 'data'), '-U', 'wr_owner', '-A', 'trust', '--no-locale']);
  run('pg_ctl', ['-D', join(dir, 'data'), '-l', join(dir, 'log'), '-o', `-k ${dir} -h '' -p 55479`, '-w', 'start']); running = true;
  sql(`
    create role anon nologin; create role authenticated nologin;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::json->>'sub','')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    create type public.trip_status as enum ('requested','offered','accepted','arrived','in_progress','completed','cancelled');
    create type public.vehicle_type as enum ('sedan','suv');
    create type public.user_role as enum ('pasajero','conductor','admin');
    create type public.driver_approval_status as enum ('pending_review','approved');
    create type public.driver_status_kind as enum ('offline','online','on_trip');
    create table public.profiles (id uuid primary key, role public.user_role not null);
    create table public.drivers (id uuid primary key references public.profiles(id), is_online boolean default false,
      approval_status public.driver_approval_status default 'approved', status_kind public.driver_status_kind default 'offline',
      current_lat double precision, current_lng double precision, location_updated_at timestamptz);
    create table public.vehicles (driver_id uuid, status text, seat_capacity int);
    create function public.driver_requires_fresh_gps(uuid) returns boolean language sql as $$ select false $$;
    create function public.driver_presence_is_fresh(uuid) returns boolean language sql as $$ select true $$;
    create table public.trips (id uuid primary key default gen_random_uuid(), status public.trip_status not null default 'requested',
      passenger_id uuid not null, driver_id uuid, pickup_address text, pickup_lat double precision, pickup_lng double precision,
      dropoff_address text, dropoff_lat double precision, dropoff_lng double precision, fare_estimate numeric, fare_final numeric,
      distance_km numeric, requested_at timestamptz default clock_timestamp(), accepted_at timestamptz, started_at timestamptz,
      completed_at timestamptz, municipio text, allow_cross_municipio boolean, municipio_origen text, municipio_destino text,
      arrived_at timestamptz, cancelled_at timestamptz, cancelled_by text, cancel_reason text, payment_status text,
      requested_vehicle_type public.vehicle_type default 'sedan');
    create type public.openride_trip_result as (id uuid, status public.trip_status, passenger_id uuid, driver_id uuid,
      pickup_address text, pickup_lat double precision, pickup_lng double precision, dropoff_address text, dropoff_lat double precision,
      dropoff_lng double precision, fare_estimate numeric, fare_final numeric, distance_km numeric, requested_at timestamptz,
      accepted_at timestamptz, started_at timestamptz, completed_at timestamptz, municipio text, allow_cross_municipio boolean,
      municipio_origen text, municipio_destino text, arrived_at timestamptz, cancelled_at timestamptz, cancelled_by text,
      cancel_reason text, payment_status text);
    alter table public.trips enable row level security;
    grant select, insert, update on public.trips to authenticated;
    grant select on public.drivers to authenticated;
    create policy approved_online_drivers_read_openride_requests on public.trips for select to authenticated using (status in ('requested','offered'));
    create policy participants on public.trips for select to authenticated using (auth.uid() in (passenger_id, driver_id));
    create policy passengers_insert on public.trips for insert to authenticated with check (auth.uid() = passenger_id);
    insert into public.profiles values ('${P}','pasajero'),('${NEAR}','conductor'),('${MID}','conductor'),('${FAR}','conductor');
    insert into public.drivers (id) values ('${NEAR}'),('${MID}'),('${FAR}');`);
  sql(migration('20261212120000_wayride_dispatch.sql'));
});
after(() => { if (running) run('pg_ctl', ['-D', join(dir, 'data'), '-m', 'immediate', 'stop']); rmSync(dir, { recursive: true, force: true }); });

const online = (id, lat, lng) => `update public.drivers set is_online = true, status_kind = 'online', current_lat = ${lat}, current_lng = ${lng}, location_updated_at = clock_timestamp() where id = '${id}';`;
beforeEach(() => sql(`
  delete from public.trip_dispatch_offers; delete from public.trips; delete from public.vehicles;
  update public.drivers set is_online = false, status_kind = 'offline', zone_mode = 'isla', zone_km = 25, zone_lat = null, zone_lng = null,
    out_of_zone_alerts = true, zone_returning = false;
  ${online(NEAR, 18.2430, -66.0485)} ${online(MID, 18.2880, -66.0485)} ${online(FAR, 18.4655, -66.1057)}`));

const request = (dropoff = [18.4268, -66.0607], type = 'sedan') => as(P, `insert into public.trips (passenger_id, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, requested_vehicle_type)
  values ('${P}', ${caguas[0]}, ${caguas[1]}, ${dropoff[0]}, ${dropoff[1]}, '${type}') returning id`).split('\n').pop();
const trip = id => sql(`select status || '|' || coalesce(offered_driver_id::text, '-') || '|' || coalesce(driver_id::text, '-') from public.trips where id = '${id}'`);

test('una solicitud se ofrece a un solo conductor, el más cercano, con 25 s', () => {
  const id = request();
  assert.equal(trip(id), `offered|${NEAR}|-`);
  const secs = Number(sql(`select round(extract(epoch from offer_expires_at - requested_at)) from public.trips where id = '${id}'`));
  assert.ok(secs >= 24 && secs <= 26, `offer window ${secs}`);
  assert.equal(as(NEAR, `select count(*) from public.trips where id = '${id}'`), '1');
  assert.equal(as(MID, `select count(*) from public.trips where id = '${id}'`), '0', 'otros conductores no ven la oferta');
  assert.equal(sql(`select count(*) from public.trips where status = 'requested'`), '0');
});

test('rechazar pasa la oferta al siguiente más cercano; vencida también', () => {
  const id = request();
  as(NEAR, `select public.decline_trip_offer('${id}')`);
  assert.equal(trip(id), `offered|${MID}|-`);
  sql(`update public.trips set offer_expires_at = clock_timestamp() - interval '1 second' where id = '${id}'`);
  sql(`select public.dispatch_tick()`);
  assert.equal(trip(id), 'requested|-|-', 'el de San Juan está a más de 25 km: no se le ofrece');
  assert.equal(sql(`select string_agg(status, ',' order by offered_at) from public.trip_dispatch_offers where trip_id = '${id}'`), 'declined,expired');
  fails(NEAR, `select public.accept_trip('${id}')`, /offer_unavailable/);
});

test('solo el conductor con la oferta viva puede aceptar', () => {
  const id = request();
  fails(MID, `select public.accept_trip('${id}')`, /offer_unavailable/);
  as(NEAR, `select public.accept_trip('${id}')`);
  assert.equal(trip(id), `accepted|${NEAR}|${NEAR}`);
  assert.equal(sql(`select status from public.trip_dispatch_offers where trip_id = '${id}'`), 'accepted');
  const second = request();
  assert.equal(trip(second), `offered|${MID}|-`, 'un conductor ocupado no recibe ofertas');
});

test('oferta vencida no se puede aceptar', () => {
  const id = request();
  sql(`update public.trips set offer_expires_at = clock_timestamp() - interval '1 second' where id = '${id}'`);
  fails(NEAR, `select public.accept_trip('${id}')`, /offer_expired/);
});

test('zonas: dentro de zona primero; fuera solo con avisos; regresando recibe viajes hacia su zona', () => {
  const sanJuan = [18.4655, -66.1057];
  // NEAR works only San Juan (pickup Caguas is outside) and does not want alerts.
  as(NEAR, `select public.set_driver_zone('municipio', 10, ${sanJuan[0]}, ${sanJuan[1]}, 'San Juan', false, false)`);
  let id = request();
  assert.equal(trip(id), `offered|${MID}|-`, 'NEAR se salta: fuera de su zona y sin avisos');
  sql(`delete from public.trip_dispatch_offers; delete from public.trips;`);
  // With alerts on, NEAR is still offered after in-zone MID (MID is isla = always in zone).
  as(NEAR, `select public.set_driver_zone('municipio', 10, ${sanJuan[0]}, ${sanJuan[1]}, 'San Juan', true, false)`);
  id = request();
  assert.equal(trip(id), `offered|${MID}|-`, 'los de su zona van primero');
  as(MID, `select public.decline_trip_offer('${id}')`);
  assert.equal(trip(id), `offered|${NEAR}|-`, 'fuera de zona con avisos sí recibe');
  sql(`delete from public.trip_dispatch_offers; delete from public.trips;`);
  // Returning, alerts off: a trip that ends in San Juan counts as heading home and wins over MID.
  as(NEAR, `select public.set_driver_zone('municipio', 10, ${sanJuan[0]}, ${sanJuan[1]}, 'San Juan', false, true)`);
  id = request(sanJuan);
  assert.equal(trip(id), `offered|${NEAR}|-`);
});

test('XL solo a vehículos de 6+ asientos', () => {
  sql(`insert into public.vehicles values ('${MID}', 'active', 7), ('${NEAR}', 'active', 4)`);
  const id = request(undefined, 'suv');
  assert.equal(trip(id), `offered|${MID}|-`);
});

test('el cliente no puede escribir los campos de la oferta', () => {
  sql(`update public.drivers set is_online = false`);
  const id = as(P, `insert into public.trips (passenger_id, pickup_lat, pickup_lng, offered_driver_id, offer_expires_at)
    values ('${P}', ${caguas[0]}, ${caguas[1]}, '${NEAR}', clock_timestamp() + interval '1 hour') returning id`).split('\n').pop();
  assert.equal(trip(id), 'requested|-|-');
  fails(P, `select public.dispatch_tick()`, /permission denied/);
  fails(NEAR, `select public.set_driver_zone('pueblo', 10, null, null, null)`, /invalid_zone/);
});
