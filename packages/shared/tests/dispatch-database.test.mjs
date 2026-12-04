// Disposable LOCAL PostgreSQL only. This test never reads DATABASE_URL,
// Supabase credentials, remote migrations, or live user data.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'dispatch-pg-'));
const port = String(55000 + (process.pid % 1000));
const env = { PATH: process.env.PATH, HOME: dir, LC_ALL: 'C' };
const args = ['-X', '-q', '-A', '-t', '-h', dir, '-p', port, '-U', 'dispatch_test_owner',
  '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'];
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const migration = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const D1 = '00000000-0000-0000-0000-000000000001';
const D2 = '00000000-0000-0000-0000-000000000002';
const P1 = '00000000-0000-0000-0000-000000000003';
const P2 = '00000000-0000-0000-0000-000000000004';
const T_LEGACY = '00000000-0000-0000-0000-000000000055';
const ADMIN = '00000000-0000-0000-0000-000000000009';
let running = false;

function run(command, commandArgs, input = '') {
  const result = spawnSync(command, commandArgs, {
    env, input, encoding: 'utf8', timeout: 30_000,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`${command}: ${result.error ?? result.stderr}`);
  }
  return result.stdout.trim();
}
const sql = (query) => run('psql', args, query);
const as = (user, query, session = 'dispatch-test-session') => sql(
  `set request.jwt.claims='${JSON.stringify({ sub: user, session_id: session })}';\n` +
  `set role authenticated;\n${query}`,
);
const asService = (user, query) => sql(
  `set request.jwt.claims='${JSON.stringify({ sub: user, session_id: 'dispatch-test-service' })}';\n` +
  `set role service_role;\n${query}`,
);
function denied(user, query, code = '42501', session) {
  assert.throws(() => as(user, query, session), new RegExp(code));
}
function concurrent(query) {
  return new Promise((resolve) => {
    const child = spawn('psql', args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (value) => { stdout += value; });
    child.stderr.on('data', (value) => { stderr += value; });
    child.on('error', (error) => resolve({ code: -1, stdout, stderr: String(error) }));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(query);
  });
}

const square = (west, south, east, north) => JSON.stringify([[
  [west, south], [east, south], [east, north], [west, north], [west, south],
]]);
const pickup = { address: 'Punto de prueba Adjuntas', lat: 18.1, lng: -66.7 };
const neighbor = { address: 'Punto de prueba Guayanilla', lat: 17.85, lng: -66.7 };
const outside = { address: 'Punto de prueba Ponce', lat: 17.7, lng: -66.2 };
const requestSql = (key, start = pickup, end = pickup, type = 'sedan') =>
  `select public.request_trip_with_availability('${key}',
    '${start.address}',${start.lat},${start.lng},
    '${end.address}',${end.lat},${end.lng},'${type}'::public.vehicle_type);`;
const availableSql = (start = pickup, end = pickup) =>
  `select row_to_json(a) from public.get_available_ride_categories(
    ${start.lat},${start.lng},${end.lat},${end.lng}) a`;
const availabilityStatus = (start = pickup, end = pickup) => {
  const lines = as(P1, availableSql(start, end)).split('\n').filter(Boolean);
  return lines.map((line) => JSON.parse(line));
};

function seedMunicipalities() {
  const source = migration('supabase/migrations/20260917100000_add_municipality_system.sql');
  const block = source.match(/insert into public\.municipios\s*\(id,\s*nombre,\s*centro_lat,\s*centro_lng\)\s*values([\s\S]*?)on conflict/i)?.[1];
  assert.ok(block, 'official municipal catalog seed should be present');
  const rows = [...block.matchAll(/\('([^']+)'\s*,\s*'([^']+)'\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)/g)];
  assert.equal(rows.length, 78);
  for (const row of rows) {
    sql(`insert into public.municipios(id,nombre,centro_lat,centro_lng)
      values('${row[1]}','${row[2].replaceAll("'", "''")}',${row[3]},${row[4]})`);
  }
}

function addLocalTestGeography() {
  sql(`
    insert into public.dispatch_geography_versions(
      version_id,source_name,source_url,source_sha256,
      expected_municipality_count,expected_part_count,expected_adjacency_count,status
    ) values ('test-only-rectangles','TEST FIXTURES ONLY','local://not-for-production',
      repeat('0',64),4,4,1,'pending');
    insert into public.dispatch_municipality_fips(version_id,county_fips,municipio_id) values
      ('test-only-rectangles','991','adjuntas'),
      ('test-only-rectangles','992','guayanilla'),
      ('test-only-rectangles','993','ponce'),
      ('test-only-rectangles','994','caguas');
    insert into public.dispatch_municipality_neighbors(version_id,municipio_a,municipio_b)
      values ('test-only-rectangles','adjuntas','guayanilla');
    insert into public.dispatch_municipality_parts(
      version_id,county_fips,subdivision_fips,min_lng,max_lng,min_lat,max_lat,rings
    ) values
      ('test-only-rectangles','991','00001',-66.9,-66.5,18.0,18.3,'${square(-66.9,18,-66.5,18.3)}'::jsonb),
      ('test-only-rectangles','992','00002',-66.9,-66.5,17.7,18.0,'${square(-66.9,17.7,-66.5,18)}'::jsonb),
      ('test-only-rectangles','993','00003',-66.4,-66.0,17.5,17.9,'${square(-66.4,17.5,-66,17.9)}'::jsonb),
      ('test-only-rectangles','994','00004',-66.2,-65.8,18.1,18.5,'${square(-66.2,18.1,-65.8,18.5)}'::jsonb);
    update public.dispatch_geography_versions set status='active'
      where version_id='test-only-rectangles';
    update public.dispatch_rollout_control
      set active_geography_version='test-only-rectangles', enforcement_enabled=true
      where singleton;
    select public.dispatch_geography_is_complete('test-only-rectangles');
  `);
  assert.equal(sql(`select public.dispatch_geography_is_complete('test-only-rectangles')`), 't');
}

function seedDriver(driverId, mode = 'municipality', activeTown = 'Adjuntas') {
  sql(`
    insert into public.drivers(id,license_number,status,status_kind,is_online,approval_status,
      municipio_base,municipio_activo,municipios_activos,service_coverage_mode)
    values ('${driverId}','LOCAL-PRIVATE','aprobado','online',true,'approved',
      'Adjuntas','${activeTown}',array['${activeTown}'],'${mode}');
    insert into public.vehicles(id,driver_id,vehicle_type,status,seat_capacity,make,model,year,color,plate)
    values (gen_random_uuid(),'${driverId}','sedan','active',4,'Test','Local',2026,'blue','PRIVATE');
    insert into public.driver_documents(driver_id,doc_type,storage_path,status)
    values ('${driverId}','license_front','private/test/license','approved'),
           ('${driverId}','photo','private/test/driver-photo','approved');
    insert into public.vehicle_documents(vehicle_id,doc_type,storage_path,status,expires_on)
      select id,'registration','private/test/registration','approved',null
        from public.vehicles where driver_id='${driverId}';
    insert into public.vehicle_documents(vehicle_id,doc_type,storage_path,status,expires_on)
      select id,'insurance','private/test/insurance','approved',current_date+30
        from public.vehicles where driver_id='${driverId}';
    insert into public.vehicle_documents(vehicle_id,doc_type,storage_path,status)
      select id,'photo','private/test/vehicle-photo','approved'
        from public.vehicles where driver_id='${driverId}';
  `);
}

before(() => {
  run('initdb', ['-D', join(dir, 'data'), '-U', 'dispatch_test_owner', '-A', 'trust', '--no-locale']);
  run('pg_ctl', ['-D', join(dir, 'data'), '-l', join(dir, 'log'), '-o',
    `-k ${dir} -h '' -p ${port} -c wal_level=logical -c max_connections=16`, '-w', 'start']);
  running = true;
  const baseline = read('./fixtures/gps-baseline.sql').replace(
    'create table public.municipios (nombre text primary key);',
    'create table public.municipios (id text primary key, nombre text not null unique, ' +
      'centro_lat double precision not null default 0, centro_lng double precision not null default 0);',
  ).replace(
    'updated_at timestamptz default now(), municipio_base text',
    "updated_at timestamptz default now(), municipio_base text, municipio_activo text, municipios_activos text[] not null default '{}'",
  );
  sql(baseline);
  seedMunicipalities();
  sql(`
    create type public.document_status as enum ('pending','approved','rejected','expired');
    create type public.driver_document_type as enum
      ('license_front','license_back','authority','photo','medical_cert','other');
    create type public.vehicle_document_type as enum
      ('registration','insurance','authority','inspection','other');
    create type public.vehicle_type as enum
      ('sedan','suv','van','wagon','wheelchair_accessible');
    create type public.vehicle_status as enum ('pending','active','out_of_service','retired');
    create table public.vehicles(
      id uuid primary key default gen_random_uuid(),
      driver_id uuid not null references public.drivers(id) on delete cascade,
      vehicle_type public.vehicle_type not null,
      status public.vehicle_status not null default 'pending',
      seat_capacity integer not null,
      make text, model text, year integer, color text, plate text
    );
    create table public.driver_documents(
      id uuid primary key default gen_random_uuid(),
      driver_id uuid not null references public.drivers(id) on delete cascade,
      doc_type public.driver_document_type not null,
      storage_path text not null,
      expires_on date,
      status public.document_status not null default 'pending',
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create table public.vehicle_documents(
      id uuid primary key default gen_random_uuid(),
      vehicle_id uuid not null references public.vehicles(id) on delete cascade,
      doc_type public.vehicle_document_type not null,
      storage_path text not null,
      expires_on date,
      status public.document_status not null default 'pending',
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    alter table public.drivers enable row level security;
    alter table public.trips enable row level security;
    revoke update on public.drivers from public,anon,authenticated;
    grant update(is_online,current_lat,current_lng,updated_at) on public.drivers to authenticated;
    revoke update on public.trips from public,anon,authenticated;
    revoke select on public.trips from authenticated;
    grant select(id,status,passenger_id,driver_id,pickup_address,pickup_lat,pickup_lng,
      dropoff_address,dropoff_lat,dropoff_lng,fare_estimate,fare_final,distance_km,
      requested_at,accepted_at,started_at,completed_at,municipio,allow_cross_municipio,
      municipio_origen,municipio_destino,arrived_at,cancelled_at,cancelled_by,
      cancel_reason,payment_status) on public.trips to authenticated;
  `);

  const a1 = migration('supabase/migrations/20260920120000_openride_adoption_layer_a1.sql');
  const resultType = a1.match(/create type public\.openride_trip_result as \([\s\S]*?\n\s*\);/)?.[0];
  assert.ok(resultType, 'A1 result type should exist');
  sql(resultType);
  for (const name of ['accept_trip', 'start_trip', 'complete_trip', 'cancel_trip']) {
    const definition = a1.match(new RegExp(
      `create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`,
    ))?.[0];
    assert.ok(definition, `A1 ${name} definition should exist`);
    sql(definition);
  }
  sql(`revoke all on function public.accept_trip(uuid),public.start_trip(uuid,text),
    public.complete_trip(uuid),public.cancel_trip(uuid,text) from public;
    grant execute on function public.accept_trip(uuid),public.start_trip(uuid,text),
    public.complete_trip(uuid),public.cancel_trip(uuid,text) to authenticated`);
  sql(`begin;${migration('supabase/migrations/20261108020000_driver_foreground_presence.sql')}commit;`);
  sql(`begin;${migration('supabase/migrations/20261108021000_driver_gps_rollout.sql')}commit;`);
  sql(`begin;${migration('docs/phase-dispatch-drafts/001_dispatch_availability_coverage.sql')}commit;`);
  sql(`begin;${migration('docs/phase4-drafts/001_quote_schema_and_rpc.sql')}commit;`);
});

after(() => {
  if (running) run('pg_ctl', ['-D', join(dir, 'data'), '-m', 'immediate', '-w', 'stop']);
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  sql(`truncate public.quote_enforcement_cohorts,public.ride_quotes,
    public.commercial_fare_versions,public.quote_area_versions,
    public.driver_documents,public.vehicle_documents,public.vehicles,
    public.driver_presence_sessions,public.driver_presence_control,public.driver_gps_cohorts,
    public.trips,public.drivers,public.profiles cascade;
    update public.driver_gps_rollout set enforce_fresh_gps=false;
    update public.quote_rollout set require_quotes=false;
    update public.dispatch_rollout_control
      set enforcement_enabled=false,active_geography_version=null
      where singleton;
    delete from public.dispatch_municipality_parts where version_id='test-only-rectangles';
    delete from public.dispatch_municipality_neighbors where version_id='test-only-rectangles';
    delete from public.dispatch_municipality_fips where version_id='test-only-rectangles';
    delete from public.dispatch_geography_versions where version_id='test-only-rectangles';
    insert into public.profiles values
      ('${D1}','conductor'),('${D2}','conductor'),('${P1}','pasajero'),('${P2}','pasajero'),('${ADMIN}','admin');
  `);
  seedDriver(D1);
  seedDriver(D2, 'neighbors');
});

test('el borrador parte apagado y no activa ni importa la geografía oficial', () => {
  assert.equal(sql(`select enforcement_enabled from public.dispatch_rollout_control where singleton`), 'f');
  assert.equal(sql(`select count(*) from public.dispatch_municipality_parts where version_id='tigerline-pr-2026'`), '0');
  assert.equal(sql(`select count(*) from public.dispatch_municipality_neighbors where version_id='tigerline-pr-2026'`), '184');
});

test('el catálogo solo devuelve agregado verificado, sin conductor, placa, GPS ni documentos', () => {
  addLocalTestGeography();
  const rows = as(P1, availableSql()).split('\n').filter(Boolean).map((line) => JSON.parse(line));
  assert.equal(rows.length, 1);
  assert.deepEqual(Object.keys(rows[0]).sort(), [
    'availability_status','vehicle_type','minimum_seat_capacity','maximum_seat_capacity',
    'available_vehicle_count','checked_at',
  ].sort());
  assert.equal(rows[0].availability_status, 'available');
  assert.equal(rows[0].vehicle_type, 'sedan');
  assert.equal(rows[0].minimum_seat_capacity, 4);
  assert.equal(rows[0].available_vehicle_count, 2);
});

test('solo pasajero autenticado consulta disponibilidad agregada; conductor y pasajero no cruzan RPC', () => {
  addLocalTestGeography();
  denied(D1, availableSql());
  denied(P1, `select * from public.get_driver_service_coverage()`);
  assert.throws(() => sql(`set role authenticated; select * from public.get_available_ride_categories(18.1,-66.7,18.1,-66.7)`), /42501/);
});

test('municipio, limítrofes e isla requieren los dos extremos dentro del ámbito', () => {
  addLocalTestGeography();
  sql(`update public.drivers set service_coverage_mode='municipality' where id='${D2}'`);
  assert.equal(availabilityStatus(pickup, neighbor)[0].availability_status, 'unavailable');
  as(D1, `select public.set_driver_service_coverage('neighbors')`);
  assert.equal(availabilityStatus(pickup, neighbor)[0].availability_status, 'available');
  assert.equal(availabilityStatus(pickup, outside)[0].availability_status, 'unavailable');
  as(D1, `select public.set_driver_service_coverage('island')`);
  assert.equal(availabilityStatus(pickup, outside)[0].availability_status, 'available');
  assert.equal(availabilityStatus({ ...pickup, lat: 18.0 }, pickup)[0].availability_status, 'municipality_unverified');
});

test('conductor no cambia cobertura por REST; solo cambia la propia mediante RPC y no en viaje activo', () => {
  addLocalTestGeography();
  denied(D1, `update public.drivers set service_coverage_mode='island' where id='${D1}'`);
  assert.equal(as(D1, `select public.set_driver_service_coverage('neighbors')`), 'neighbors');
  assert.equal(as(D1, `select coverage_mode from public.get_driver_service_coverage()`), 'neighbors');
  const trip = as(P1, requestSql('request-key-driver-active-0001')).trim();
  as(D1, `select * from public.accept_trip('${trip}')`);
  denied(D1, `select public.set_driver_service_coverage('island')`);
  assert.equal(as(D1, `select count(*) from public.trips where id='${trip}'`), '1');
});

test('REST y RPC bloquean conductor fuera de cobertura y aceptan solo categoría compatible', () => {
  addLocalTestGeography();
  const trip = as(P1, requestSql('request-key-out-of-scope-0001', pickup, neighbor)).trim();
  assert.equal(as(D1, `select count(*) from public.trips where id='${trip}'`), '0');
  denied(D1, `select * from public.accept_trip('${trip}')`);
  as(D2, `select * from public.accept_trip('${trip}')`);
  assert.equal(sql(`select requested_vehicle_type from public.trips where id='${trip}'`), 'sedan');
  assert.equal(sql(`select assigned_vehicle_id is not null from public.trips where id='${trip}'`), 't');
});

test('una categoría sin vehículos compatibles nunca aparece ni se puede aceptar', () => {
  addLocalTestGeography();
  sql(`update public.vehicles set vehicle_type='suv'`);
  const rows = availabilityStatus();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].vehicle_type, 'suv');
  const trip = as(P1, requestSql('request-key-category-match-001', pickup, pickup, 'suv')).trim();
  sql(`update public.vehicles set vehicle_type='sedan'`);
  denied(D1, `select * from public.accept_trip('${trip}')`);
  assert.equal(sql(`select driver_id is null from public.trips where id='${trip}'`), 't');
});

test('solicitud tiene idempotencia server-side, precio nulo y no marca pagos', () => {
  addLocalTestGeography();
  const key = 'request-key-idempotent-0001';
  const first = as(P1, requestSql(key)).trim();
  const retry = as(P1, requestSql(key)).trim();
  assert.equal(first, retry);
  const row = JSON.parse(sql(`select row_to_json(t) from public.trips t where id='${first}'`));
  assert.equal(row.status, 'requested');
  assert.equal(row.requested_vehicle_type, 'sedan');
  assert.equal(row.fare_estimate, null);
  assert.notEqual(row.payment_status, 'paid');
  denied(P1, requestSql(key, pickup, outside), '23505');
  assert.equal(sql(`select count(*) from public.trips where passenger_id='${P1}'`), '1');
});

test('dos confirmaciones concurrentes con la misma clave devuelven un solo viaje', async () => {
  addLocalTestGeography();
  const key = 'request-key-concurrent-same-0001';
  const attempt = `set request.jwt.claims='${JSON.stringify({ sub: P1, session_id: 'same-passenger-session' })}';
    set role authenticated; ${requestSql(key)}`;
  const results = await Promise.all([concurrent(attempt), concurrent(attempt)]);
  assert.deepEqual(results.map((result) => result.code), [0, 0]);
  const ids = results.map((result) => result.stdout.trim()).filter(Boolean);
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);
  assert.equal(sql(`select count(*) from public.trips where passenger_id='${P1}'`), '1');
});

test('categoria desaparecida, documentos vencidos y vehículos inactivos fallan cerrado', () => {
  addLocalTestGeography();
  sql(`update public.drivers set service_coverage_mode=null where id='${D2}';
    update public.vehicles set status='out_of_service' where driver_id='${D2}'`);
  sql(`update public.vehicle_documents set expires_on=current_date-1 where doc_type='insurance' and vehicle_id in
    (select id from public.vehicles where driver_id='${D1}')`);
  assert.equal(availabilityStatus()[0].availability_status, 'unavailable');
  assert.throws(() => as(P1, requestSql('request-key-expired-doc-0001')), /availability_changed/);
  sql(`update public.vehicle_documents set expires_on=current_date+30 where doc_type='insurance'`);
  sql(`update public.vehicles set status='out_of_service' where driver_id='${D1}'`);
  assert.equal(availabilityStatus()[0].availability_status, 'unavailable');
});

test('GPS solo es requisito cuando la compuerta existente lo exige', () => {
  addLocalTestGeography();
  sql(`update public.driver_gps_rollout set enforce_fresh_gps=true`);
  assert.equal(availabilityStatus()[0].availability_status, 'unavailable');
  sql(`update public.driver_presence_control set last_opened_at=clock_timestamp()-interval '3 seconds'
    where driver_id='${D1}'`);
  const session = as(D1, 'select public.open_driver_presence_session()').trim();
  as(D1, `select public.publish_driver_presence('${session}',1,true,18.1,-66.7,clock_timestamp())`);
  assert.equal(availabilityStatus()[0].availability_status, 'available');
});

test('con dos aceptaciones concurrentes solo una asigna el viaje', async () => {
  addLocalTestGeography();
  const trip = as(P1, requestSql('request-key-race-accept-0001')).trim();
  const attempt = (driver) => `set request.jwt.claims='${JSON.stringify({ sub: driver, session_id: `${driver}-session` })}';
    set role authenticated; select id from public.accept_trip('${trip}');`;
  const results = await Promise.all([concurrent(attempt(D1)), concurrent(attempt(D2))]);
  assert.equal(results.filter((result) => result.code === 0).length, 1);
  assert.equal(results.filter((result) => result.code !== 0).length, 1);
  assert.equal(sql(`select count(*) from public.trips where id='${trip}' and driver_id in ('${D1}','${D2}')`), '1');
});

test('un conductor concurrente no acepta dos viajes a la vez', async () => {
  addLocalTestGeography();
  const first = as(P1, requestSql('request-key-same-driver-first-0001')).trim();
  const second = as(P2, requestSql('request-key-same-driver-second-01')).trim();
  const attempt = (trip) => `set request.jwt.claims='${JSON.stringify({ sub: D1, session_id: 'same-driver-session' })}';
    set role authenticated; select id from public.accept_trip('${trip}');`;
  const results = await Promise.all([concurrent(attempt(first)), concurrent(attempt(second))]);
  assert.equal(results.filter((result) => result.code === 0).length, 1);
  assert.equal(results.filter((result) => result.code !== 0).length, 1);
  assert.equal(sql(`select count(*) from public.trips where driver_id='${D1}' and status='accepted'`), '1');
  assert.equal(sql(`select count(*) from public.trips where driver_id is null and status='requested'`), '1');
});

test('cotización requerida no puede omitirse por el RPC de disponibilidad', () => {
  addLocalTestGeography();
  sql(`update public.quote_rollout set require_quotes=true`);
  denied(P1, requestSql('request-key-quotes-required-001'), '42501');
  assert.equal(sql(`select count(*) from public.trips`), '0');
});

test('confirmación cotizada y despacho estricto comparten transacción, categoría y vehículo; no cobran', () => {
  sql(`update public.quote_rollout set require_quotes=true;
    insert into public.quote_enforcement_cohorts(passenger_id,enrolled_by,reason)
      values('${P1}','${ADMIN}','synthetic local fixture only');
    insert into public.commercial_fare_versions(
      municipio_id,vehicle_type,commercial_approved,currency,algorithm,minimum_policy,
      night_policy,base_cents,per_km_cents,per_min_cents,minimum_cents,active_from,active_to,
      approved_by,approval_reason
    ) values(null,'sedan',true,'USD','fixed-route-v1','floor_total','explicitly_not_applicable',
      10,7,3,11,'2000-01-01Z','2100-01-01Z','${ADMIN}','synthetic local fixture only')
    returning id`);
  const ruleId = sql(`select id from public.commercial_fare_versions limit 1`);
  sql(`insert into public.quote_area_versions(
      municipio_id,geometry,active_from,active_to,approved_by,approval_reason
    ) values('adjuntas','{"type":"Polygon","coordinates":[[[-67,17.9],[-66.4,17.9],[-66.4,18.4],[-67,18.4],[-67,17.9]]]}',
      '2000-01-01Z','2100-01-01Z','${ADMIN}','synthetic local fixture only')`);
  const areaId = sql(`select id from public.quote_area_versions limit 1`);
  const quoteInput = JSON.stringify({
    origin: { address: pickup.address, latitude: pickup.lat, longitude: pickup.lng },
    destination: { address: pickup.address, latitude: pickup.lat, longitude: pickup.lng },
    vehicleType: 'sedan',
  }).replaceAll("'", "''");
  const quoteId = sql(`select public.quote_server_store(
    '${P1}','${quoteInput}'::jsonb,'${ruleId}','${areaId}','${areaId}',
    1000000,60000,'${'a'.repeat(64)}',20)->>'id'`);
  addLocalTestGeography();
  const tripId = asService(P1,
    `select public.quote_server_confirm('${P1}','${quoteId}','${quoteId}')`
  ).trim();
  const trip = JSON.parse(sql(`select row_to_json(t) from public.trips t where id='${tripId}'`));
  assert.equal(trip.quote_id, quoteId);
  assert.equal(trip.requested_vehicle_type, 'sedan');
  assert.equal(Number(trip.fare_estimate), 0.2);
  assert.equal(trip.payment_status, null);
  as(D1, `select * from public.accept_trip('${tripId}')`);
  assert.equal(sql(`select assigned_vehicle_id is not null from public.trips where id='${tripId}'`), 't');
  const pin = sql(`select passenger_pin from public.trips where id='${tripId}'`);
  as(D1, `select * from public.start_trip('${tripId}','${pin}')`);
  as(D1, `select * from public.complete_trip('${tripId}')`);
  assert.equal(Number(sql(`select fare_final from public.trips where id='${tripId}'`)), 0.2);
  assert.notEqual(sql(`select coalesce(payment_status::text,'pending') from public.trips where id='${tripId}'`), 'paid');
});

test('la compuerta apagada conserva inserción legacy sin tarifa; al encender no admite REST antiguo', () => {
  sql(`update public.dispatch_rollout_control set enforcement_enabled=false where singleton`);
  as(P1, `insert into public.trips(id,passenger_id,passenger_pin,pickup_address,pickup_lat,
    pickup_lng,dropoff_address,dropoff_lat,dropoff_lng)
    values('${T_LEGACY}','${P1}','1234','Origen legacy',18.1,-66.7,'Destino legacy',18.1,-66.7)`);
  assert.equal(sql(`select fare_estimate is null and coalesce(payment_status::text,'pending') <> 'paid'
    from public.trips where id='${T_LEGACY}'`), 't');
  sql(`update public.dispatch_rollout_control set enforcement_enabled=true where singleton`);
  denied(P1, `insert into public.trips(passenger_id,passenger_pin,pickup_address,pickup_lat,
    pickup_lng,dropoff_address,dropoff_lat,dropoff_lng)
    values('${P1}','1234','Origen old client',18.1,-66.7,'Destino old client',18.1,-66.7)`);
});

test('cambio fuera de cobertura no oculta un viaje ya asignado al participante', () => {
  addLocalTestGeography();
  const trip = as(P1, requestSql('request-key-assigned-read-001')).trim();
  as(D1, `select * from public.accept_trip('${trip}')`);
  // Emulate an administrative repair to the driver's mode while preserving the assignment.
  sql(`update public.drivers set service_coverage_mode='island' where id='${D1}'`);
  assert.equal(as(D1, `select count(*) from public.trips where id='${trip}'`), '1');
  assert.equal(as(D2, `select count(*) from public.trips where id='${trip}'`), '0');
});

