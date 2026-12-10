// ONLY a disposable local PostgreSQL, Unix socket and TCP disabled. Never remote.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'trip-pay-pg-'));
const env = { PATH: `${process.env.PATH}:/usr/lib/postgresql/16/bin`, HOME: dir, LC_ALL: 'C' };
const args = ['-X', '-q', '-A', '-t', '-h', dir, '-p', '55475', '-U', 'pay_owner', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
const A = '00000000-0000-0000-0000-0000000000ad', P = '00000000-0000-0000-0000-000000000003', D = '00000000-0000-0000-0000-000000000001', X = '00000000-0000-0000-0000-000000000009';
let running = false;
function run(cmd, argv, input = '') { const r = spawnSync(cmd, argv, { env, input, encoding: 'utf8', timeout: 30000 }); if (r.error || r.status !== 0) throw Error(`${cmd}: ${r.error ?? r.stderr}`); return r.stdout.trim(); }
const sql = q => run('psql', args, q);
const as = (user, q) => sql(`set request.jwt.claims='${JSON.stringify({ sub: user })}';set role authenticated;\n${q}`);
const migration = name => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), 'utf8');

const caguas = [18.2341, -66.0485], coliseo = [18.4268, -66.0607];

before(() => {
  run('initdb', ['-D', join(dir, 'data'), '-U', 'pay_owner', '-A', 'trust', '--no-locale']);
  run('pg_ctl', ['-D', join(dir, 'data'), '-l', join(dir, 'log'), '-o', `-k ${dir} -h '' -p 55475`, '-w', 'start']); running = true;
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
  sql(`insert into auth.users values ('${P}','pasajera@example.com'),('${D}','chofer@example.com'),('${A}','admin@example.com');
    insert into public.profiles values ('${P}','pasajero','Ana Rivera','7875550001'),('${D}','conductor','Luis Chofer',null),('${A}','admin','Admin',null);`);
});
after(() => { if (running) run('pg_ctl', ['-D', join(dir, 'data'), '-m', 'immediate', '-w', 'stop']); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => sql(`truncate public.trips, public.passenger_credit, public.credit_payments; truncate public.drivers;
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


function request(method = 'credit') {
  return as(P, `insert into public.trips(passenger_id,pickup_address,pickup_lat,pickup_lng,dropoff_address,dropoff_lat,dropoff_lng,passenger_pin,route_distance_m,route_duration_s,payment_method)
    values('${P}','Caguas',${caguas[0]},${caguas[1]},'Coliseo',${coliseo[0]},${coliseo[1]},'1234',26400,1500,'${method}') returning id`);
}
const credit = () => JSON.parse(as(P, `select public.get_my_credit()`));
const fare = id => Math.round(Number(sql(`select fare_estimate from public.trips where id='${id}'`)) * 100);

test('sin crédito aprobado no se puede fiar; en efectivo sí se puede pedir', () => {
  assert.throws(() => request('credit'), /credit_not_approved/);
  assert.ok(request('cash'));
  assert.equal(credit().available_cents, 0);
});

test('solo un admin aprueba el crédito, con motivo y queda auditado', () => {
  assert.throws(() => as(P, `select public.admin_set_credit('${P}', 5000, true, 'Me lo apruebo yo mismo')`), /admin_required/);
  assert.throws(() => as(A, `select public.admin_set_credit('${P}', 5000, true, 'corto')`), /admin_console_audit_reason_check/);
  as(A, `select public.admin_set_credit('${P}', 5000, true, 'Cliente frecuente, aprobado por el dueño')`);
  assert.deepEqual(credit(), { active: true, limit_cents: 5000, owed_cents: 0, reserved_cents: 0, available_cents: 5000 });
  assert.equal(sql(`select count(*) from public.admin_console_audit where section='credit' and action='set_credit'`), '1');
});

test('el viaje fiado reserva crédito y no deja pasar del límite', () => {
  as(A, `select public.admin_set_credit('${P}', 3000, true, 'Límite de prueba de treinta dólares')`);
  const first = request('credit');
  const price = fare(first);
  assert.ok(price > 0 && price <= 3000);
  assert.equal(credit().reserved_cents, price);
  assert.throws(() => request('credit'), /credit_limit_exceeded/);
});

test('al completar pasa a deuda; los abonos la bajan y liberan crédito', () => {
  as(A, `select public.admin_set_credit('${P}', 5000, true, 'Cliente frecuente, aprobado por el dueño')`);
  const id = request('credit');
  sql(`update public.trips set driver_id='${D}', status='accepted', accepted_at=now() where id='${id}'`);
  sql(`update public.trips set status='in_progress', started_at=now() where id='${id}'`);
  sql(`update public.trips set status='completed', completed_at=now() where id='${id}'`);
  const owed = credit().owed_cents;
  assert.equal(owed, fare(id));
  assert.equal(credit().reserved_cents, 0);
  assert.throws(() => as(P, `select public.admin_record_credit_payment('${P}', 500, 'cash', 'Intento de pasajero')`), /admin_required/);
  as(A, `select public.admin_record_credit_payment('${P}', 1000, 'ath_movil', 'Abono por ATH Móvil del día')`);
  assert.equal(credit().owed_cents, owed - 1000);
  assert.equal(credit().available_cents, 5000 - (owed - 1000));
});

test('crédito suspendido: no puede fiar aunque tenga límite', () => {
  as(A, `select public.admin_set_credit('${P}', 5000, false, 'Suspendido por atraso en pagos')`);
  assert.throws(() => request('credit'), /credit_not_approved/);
});

test('el pasajero solo ve su propio crédito y no puede cambiarlo', () => {
  as(A, `select public.admin_set_credit('${P}', 5000, true, 'Cliente frecuente, aprobado por el dueño')`);
  assert.equal(as(D, `select count(*) from public.passenger_credit`), '0');
  assert.throws(() => as(P, `update public.passenger_credit set limit_cents = 100000`), /permission denied/);
  assert.throws(() => as(P, `insert into public.credit_payments(passenger_id,amount_cents,method,recorded_by) values ('${P}',5000,'cash','${P}')`), /permission denied/);
});

test('método de pago inválido es rechazado', () => {
  assert.throws(() => request('bitcoin'), /payment_method_check|violates check/);
});

test('el admin busca pasajeros por nombre o correo', () => {
  const rows = as(A, `select count(*) from public.admin_credit_list('ana')`);
  assert.equal(rows, '1');
  assert.throws(() => as(P, `select * from public.admin_credit_list(null)`), /admin_required/);
});
