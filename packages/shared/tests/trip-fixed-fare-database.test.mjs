// ONLY a disposable local PostgreSQL, Unix socket and TCP disabled. Never remote.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'trip-fare-pg-'));
const env = { PATH: `${process.env.PATH}:/usr/lib/postgresql/16/bin`, HOME: dir, LC_ALL: 'C' };
const args = ['-X', '-q', '-A', '-t', '-h', dir, '-p', '55471', '-U', 'fare_owner', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
const P = '00000000-0000-0000-0000-000000000003', D = '00000000-0000-0000-0000-000000000001';
let running = false;
function run(cmd, argv, input = '') { const r = spawnSync(cmd, argv, { env, input, encoding: 'utf8', timeout: 30000 }); if (r.error || r.status !== 0) throw Error(`${cmd}: ${r.error ?? r.stderr}`); return r.stdout.trim(); }
const sql = q => run('psql', args, q);
const as = (user, q) => sql(`set request.jwt.claims='${JSON.stringify({ sub: user })}';set role authenticated;\n${q}`);
const migration = name => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), 'utf8');

// Caguas (pickup) → Coliseo de PR (dropoff): ~21.5 km in a straight line.
const caguas = [18.2341, -66.0485], coliseo = [18.4268, -66.0607];
const insert = (extra = '') => as(P, `insert into public.trips(passenger_id,pickup_address,pickup_lat,pickup_lng,dropoff_address,dropoff_lat,dropoff_lng,passenger_pin${extra ? ',' + extra.split('=')[0] : ''})
  values('${P}','Caguas',${caguas[0]},${caguas[1]},'Coliseo',${coliseo[0]},${coliseo[1]},'1234'${extra ? ',' + extra.split('=')[1] : ''}) returning id`);

before(() => {
  run('initdb', ['-D', join(dir, 'data'), '-U', 'fare_owner', '-A', 'trust', '--no-locale']);
  run('pg_ctl', ['-D', join(dir, 'data'), '-l', join(dir, 'log'), '-o', `-k ${dir} -h '' -p 55471`, '-w', 'start']); running = true;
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
    create table public.trips (id uuid primary key default gen_random_uuid(), status public.trip_status not null default 'requested',
      passenger_id uuid not null, driver_id uuid, pickup_address text, pickup_lat double precision, pickup_lng double precision,
      dropoff_address text, dropoff_lat double precision, dropoff_lng double precision, fare_estimate numeric, fare_final numeric,
      distance_km numeric, passenger_pin text, accepted_at timestamptz, started_at timestamptz, completed_at timestamptz);
    alter table public.trips enable row level security;
    grant select, insert on public.trips to authenticated;
    create policy passenger_reads_own on public.trips for select to authenticated using (passenger_id = auth.uid());
    create policy authenticated_passengers_insert_openride_requests on public.trips for insert to authenticated
      with check (auth.uid() = passenger_id and driver_id is null and status = 'requested' and fare_estimate is null and distance_km is null);
    create function public.complete_trip(p_trip_id uuid) returns void language sql security definer set search_path = '' as $$
      update public.trips set status = 'completed', completed_at = now() where id = p_trip_id $$;
    grant execute on function public.complete_trip(uuid) to authenticated;`);
  sql(migration('20261209010000_dame_pon_fare_table_v1.sql'));
  sql(migration('20261209020000_trip_fixed_fare.sql'));
});
after(() => { if (running) run('pg_ctl', ['-D', join(dir, 'data'), '-m', 'immediate', '-w', 'stop']); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => sql('truncate public.trips'));

test('el servidor guarda el precio fijo con la tarifa aprobada (Caguas → Coliseo)', () => {
  insert('route_distance_m,route_duration_s=26400,1500');
  const row = JSON.parse(sql(`select json_build_object('e',fare_estimate,'km',distance_km,'b',fare_breakdown) from public.trips`));
  assert.equal(Number(row.e), 21.48);
  assert.equal(Number(row.km), 26.4);
  assert.equal(row.b.total_cents, 2148);
  assert.equal(row.b.driver_cents, 1490);
  assert.equal(row.b.platform_cents, 658);
  assert.equal(row.b.insurance_cents, 20);
});

test('el pasajero no puede poner su propio precio', () => {
  insert('route_distance_m,route_duration_s,fare_estimate,distance_km=26400,1500,0.01,1');
  assert.equal(sql('select fare_estimate from public.trips'), '21.48');
});

test('una ruta inventada (más corta que la línea recta o imposible) se rechaza', () => {
  assert.throws(() => insert('route_distance_m,route_duration_s=500,60'), /no coincide/);
  assert.throws(() => insert('route_distance_m,route_duration_s=26400,30'), /no coincide/);
  assert.throws(() => insert('route_distance_m,route_duration_s=900000,1500'), /no coincide/);
});

test('sin ruta, el viaje se crea igual pero sin precio (apps viejas)', () => {
  insert();
  assert.equal(sql("select coalesce(fare_estimate::text,'null') from public.trips"), 'null');
});

test('al completar, el precio fijo pasa a ser el precio final', () => {
  const id = insert('route_distance_m,route_duration_s=26400,1500');
  as(P, `select public.complete_trip('${id}')`);
  assert.equal(sql('select fare_final from public.trips'), '21.48');
});
