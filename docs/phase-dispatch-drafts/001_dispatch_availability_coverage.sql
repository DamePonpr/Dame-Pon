-- PENDING DRAFT ONLY.
-- Deliberately stored outside supabase/migrations: do not apply automatically.
-- This migration remains inert until an operator imports and validates the
-- authoritative geography, activates the source version, and enables dispatch.

do $$
begin
  create type public.driver_service_coverage_mode as enum (
    'municipality',
    'neighbors',
    'island'
  );
exception when duplicate_object then null;
end $$;

-- The current conductor app already submits a vehicle photo as doc_type=photo,
-- but the deployed vehicle_document_type enum omits it. Additive fix; existing
-- document rows and values remain unchanged.
alter type public.vehicle_document_type add value if not exists 'photo';

alter table public.drivers
  add column if not exists service_coverage_mode public.driver_service_coverage_mode;

alter table public.trips
  add column if not exists requested_vehicle_type public.vehicle_type,
  add column if not exists assigned_vehicle_id uuid references public.vehicles(id) on delete set null,
  add column if not exists request_idempotency_key text,
  add column if not exists request_fingerprint text,
  add column if not exists pickup_municipality_id text references public.municipios(id),
  add column if not exists dropoff_municipality_id text references public.municipios(id),
  add column if not exists dispatch_geography_version text;

create unique index if not exists trips_passenger_dispatch_idempotency
  on public.trips(passenger_id, request_idempotency_key)
  where request_idempotency_key is not null;

create index if not exists trips_open_dispatch_category_idx
  on public.trips(status, requested_vehicle_type, pickup_municipality_id, dropoff_municipality_id)
  where status in ('requested'::public.trip_status, 'offered'::public.trip_status);

create table if not exists public.dispatch_geography_versions (
  version_id text primary key,
  source_name text not null,
  source_url text not null,
  source_sha256 text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
  expected_municipality_count integer not null check (expected_municipality_count > 0),
  expected_part_count integer not null check (expected_part_count > 0),
  expected_adjacency_count integer not null check (expected_adjacency_count >= 0),
  status text not null default 'pending'
    check (status in ('pending', 'active', 'retired')),
  created_at timestamptz not null default now(),
  activated_at timestamptz
);

create table if not exists public.dispatch_municipality_fips (
  version_id text not null references public.dispatch_geography_versions(version_id) on delete restrict,
  county_fips text not null check (county_fips ~ '^[0-9]{3}$'),
  municipio_id text not null references public.municipios(id) on delete restrict,
  primary key (version_id, county_fips),
  unique (version_id, municipio_id)
);

create table if not exists public.dispatch_municipality_neighbors (
  version_id text not null references public.dispatch_geography_versions(version_id) on delete restrict,
  municipio_a text not null references public.municipios(id) on delete restrict,
  municipio_b text not null references public.municipios(id) on delete restrict,
  primary key (version_id, municipio_a, municipio_b),
  check (municipio_a <> municipio_b)
);

create index if not exists dispatch_neighbors_reverse_idx
  on public.dispatch_municipality_neighbors(version_id, municipio_b, municipio_a);

-- One Census county-subdivision feature (a barrio/barrio-pueblo) per row.
-- The municipal area is the union of all its features through county_fips.
-- Geometry is imported later from the verified source; empty tables fail closed.
create table if not exists public.dispatch_municipality_parts (
  version_id text not null,
  county_fips text not null,
  subdivision_fips text not null check (subdivision_fips ~ '^[0-9]{5}$'),
  min_lng double precision not null,
  max_lng double precision not null,
  min_lat double precision not null,
  max_lat double precision not null,
  rings jsonb not null check (jsonb_typeof(rings) = 'array'),
  primary key (version_id, county_fips, subdivision_fips),
  foreign key (version_id, county_fips)
    references public.dispatch_municipality_fips(version_id, county_fips) on delete restrict,
  check (min_lng <= max_lng and min_lat <= max_lat),
  check (min_lng between -180 and 180 and max_lng between -180 and 180),
  check (min_lat between -90 and 90 and max_lat between -90 and 90)
);

create index if not exists dispatch_municipality_parts_bbox_idx
  on public.dispatch_municipality_parts(version_id, min_lng)
  include (max_lng, min_lat, max_lat, county_fips);

create table if not exists public.dispatch_rollout_control (
  singleton boolean primary key default true check (singleton),
  enforcement_enabled boolean not null default false,
  active_geography_version text references public.dispatch_geography_versions(version_id) on delete restrict,
  updated_at timestamptz not null default now()
);

insert into public.dispatch_geography_versions (
  version_id, source_name, source_url, source_sha256,
  expected_municipality_count, expected_part_count, expected_adjacency_count, status
) values (
  'tigerline-pr-2026',
  'U.S. Census Bureau TIGER/Line 2026 Puerto Rico County Subdivisions; municipal polygons are the union of defined subdivisions by county FIPS',
  'https://www2.census.gov/geo/tiger/TIGER2026/COUSUB/tl_2026_72_cousub.zip',
  '0bfe04ea11a77fcee2e2e4bb709941de5641cb183589d7ba259b038c98ed19f0',
  78, 901, 184, 'pending'
) on conflict (version_id) do nothing;

insert into public.dispatch_rollout_control(singleton, enforcement_enabled)
values (true, false)
on conflict (singleton) do nothing;

-- Census county-equivalent FIPS crosswalk for the 78 Puerto Rico municipios.
insert into public.dispatch_municipality_fips(version_id, county_fips, municipio_id) values
  ('tigerline-pr-2026','001','adjuntas'),
  ('tigerline-pr-2026','003','aguada'),
  ('tigerline-pr-2026','005','aguadilla'),
  ('tigerline-pr-2026','007','aguas-buenas'),
  ('tigerline-pr-2026','009','aibonito'),
  ('tigerline-pr-2026','011','anasco'),
  ('tigerline-pr-2026','013','arecibo'),
  ('tigerline-pr-2026','015','arroyo'),
  ('tigerline-pr-2026','017','barceloneta'),
  ('tigerline-pr-2026','019','barranquitas'),
  ('tigerline-pr-2026','021','bayamon'),
  ('tigerline-pr-2026','023','cabo-rojo'),
  ('tigerline-pr-2026','025','caguas'),
  ('tigerline-pr-2026','027','camuy'),
  ('tigerline-pr-2026','029','canovanas'),
  ('tigerline-pr-2026','031','carolina'),
  ('tigerline-pr-2026','033','catano'),
  ('tigerline-pr-2026','035','cayey'),
  ('tigerline-pr-2026','037','ceiba'),
  ('tigerline-pr-2026','039','ciales'),
  ('tigerline-pr-2026','041','cidra'),
  ('tigerline-pr-2026','043','coamo'),
  ('tigerline-pr-2026','045','comerio'),
  ('tigerline-pr-2026','047','corozal'),
  ('tigerline-pr-2026','049','culebra'),
  ('tigerline-pr-2026','051','dorado'),
  ('tigerline-pr-2026','053','fajardo'),
  ('tigerline-pr-2026','054','florida'),
  ('tigerline-pr-2026','055','guanica'),
  ('tigerline-pr-2026','057','guayama'),
  ('tigerline-pr-2026','059','guayanilla'),
  ('tigerline-pr-2026','061','guaynabo'),
  ('tigerline-pr-2026','063','gurabo'),
  ('tigerline-pr-2026','065','hatillo'),
  ('tigerline-pr-2026','067','hormigueros'),
  ('tigerline-pr-2026','069','humacao'),
  ('tigerline-pr-2026','071','isabela'),
  ('tigerline-pr-2026','073','jayuya'),
  ('tigerline-pr-2026','075','juana-diaz'),
  ('tigerline-pr-2026','077','juncos'),
  ('tigerline-pr-2026','079','lajas'),
  ('tigerline-pr-2026','081','lares'),
  ('tigerline-pr-2026','083','las-marias'),
  ('tigerline-pr-2026','085','las-piedras'),
  ('tigerline-pr-2026','087','loiza'),
  ('tigerline-pr-2026','089','luquillo'),
  ('tigerline-pr-2026','091','manati'),
  ('tigerline-pr-2026','093','maricao'),
  ('tigerline-pr-2026','095','maunabo'),
  ('tigerline-pr-2026','097','mayaguez'),
  ('tigerline-pr-2026','099','moca'),
  ('tigerline-pr-2026','101','morovis'),
  ('tigerline-pr-2026','103','naguabo'),
  ('tigerline-pr-2026','105','naranjito'),
  ('tigerline-pr-2026','107','orocovis'),
  ('tigerline-pr-2026','109','patillas'),
  ('tigerline-pr-2026','111','penuelas'),
  ('tigerline-pr-2026','113','ponce'),
  ('tigerline-pr-2026','115','quebradillas'),
  ('tigerline-pr-2026','117','rincon'),
  ('tigerline-pr-2026','119','rio-grande'),
  ('tigerline-pr-2026','121','sabana-grande'),
  ('tigerline-pr-2026','123','salinas'),
  ('tigerline-pr-2026','125','san-german'),
  ('tigerline-pr-2026','127','san-juan'),
  ('tigerline-pr-2026','129','san-lorenzo'),
  ('tigerline-pr-2026','131','san-sebastian'),
  ('tigerline-pr-2026','133','santa-isabel'),
  ('tigerline-pr-2026','135','toa-alta'),
  ('tigerline-pr-2026','137','toa-baja'),
  ('tigerline-pr-2026','139','trujillo-alto'),
  ('tigerline-pr-2026','141','utuado'),
  ('tigerline-pr-2026','143','vega-alta'),
  ('tigerline-pr-2026','145','vega-baja'),
  ('tigerline-pr-2026','147','vieques'),
  ('tigerline-pr-2026','149','villalba'),
  ('tigerline-pr-2026','151','yabucoa'),
  ('tigerline-pr-2026','153','yauco')
on conflict (version_id, county_fips) do nothing;

-- 184 undirected municipal adjacencies derived from shared line segments in
-- TIGER/Line 2026. COUSUBFP=00000 / CLASSFP=Z9 non-defined features were
-- excluded; no centroid-distance or coordinate-radius inference is used.
insert into public.dispatch_municipality_neighbors(version_id, municipio_a, municipio_b)
select 'tigerline-pr-2026',
       split_part(pair, '|', 1),
       split_part(pair, '|', 2)
from regexp_split_to_table($pairs$
adjuntas|guayanilla adjuntas|lares adjuntas|penuelas adjuntas|ponce adjuntas|utuado adjuntas|yauco
aguada|aguadilla aguada|anasco aguada|moca aguada|rincon
aguadilla|isabela aguadilla|moca aguas-buenas|bayamon aguas-buenas|caguas aguas-buenas|cidra aguas-buenas|comerio aguas-buenas|guaynabo aguas-buenas|san-juan
aibonito|barranquitas aibonito|cayey aibonito|cidra aibonito|coamo aibonito|salinas anasco|las-marias anasco|mayaguez anasco|moca anasco|rincon anasco|san-sebastian
arecibo|barceloneta arecibo|ciales arecibo|florida arecibo|hatillo arecibo|utuado arroyo|guayama arroyo|patillas
barceloneta|florida barceloneta|manati barranquitas|cidra barranquitas|coamo barranquitas|comerio barranquitas|corozal barranquitas|naranjito barranquitas|orocovis
bayamon|catano bayamon|comerio bayamon|guaynabo bayamon|naranjito bayamon|toa-alta bayamon|toa-baja cabo-rojo|hormigueros cabo-rojo|lajas cabo-rojo|mayaguez cabo-rojo|san-german
caguas|cayey caguas|cidra caguas|gurabo caguas|san-juan caguas|san-lorenzo caguas|trujillo-alto camuy|hatillo camuy|lares camuy|quebradillas camuy|san-sebastian
canovanas|carolina canovanas|juncos canovanas|las-piedras canovanas|loiza canovanas|rio-grande carolina|gurabo carolina|loiza carolina|san-juan carolina|trujillo-alto
catano|guaynabo catano|san-juan catano|toa-baja cayey|cidra cayey|guayama cayey|patillas cayey|salinas cayey|san-lorenzo
ceiba|fajardo ceiba|luquillo ceiba|naguabo ceiba|rio-grande ciales|florida ciales|jayuya ciales|manati ciales|morovis ciales|orocovis ciales|utuado
cidra|comerio coamo|juana-diaz coamo|orocovis coamo|salinas coamo|santa-isabel coamo|villalba comerio|naranjito
corozal|morovis corozal|naranjito corozal|orocovis corozal|toa-alta corozal|vega-alta dorado|toa-alta dorado|toa-baja dorado|vega-alta
fajardo|luquillo florida|manati guanica|guayanilla guanica|lajas guanica|sabana-grande guanica|yauco guayama|patillas guayama|salinas
guayanilla|penuelas guayanilla|yauco guaynabo|san-juan gurabo|juncos gurabo|san-lorenzo gurabo|trujillo-alto hatillo|lares hatillo|utuado
hormigueros|mayaguez hormigueros|san-german humacao|las-piedras humacao|naguabo humacao|yabucoa isabela|moca isabela|quebradillas isabela|san-sebastian
jayuya|juana-diaz jayuya|orocovis jayuya|ponce jayuya|utuado juana-diaz|orocovis juana-diaz|ponce juana-diaz|santa-isabel juana-diaz|villalba
juncos|las-piedras juncos|san-lorenzo lajas|sabana-grande lajas|san-german lares|las-marias lares|maricao lares|san-sebastian lares|utuado lares|yauco
las-marias|maricao las-marias|mayaguez las-marias|san-sebastian las-piedras|naguabo las-piedras|rio-grande las-piedras|san-lorenzo las-piedras|yabucoa
loiza|rio-grande luquillo|rio-grande manati|morovis manati|vega-baja maricao|mayaguez maricao|sabana-grande maricao|san-german maricao|yauco
maunabo|patillas maunabo|yabucoa mayaguez|san-german moca|san-sebastian morovis|orocovis morovis|vega-alta morovis|vega-baja
naguabo|rio-grande naranjito|toa-alta orocovis|villalba patillas|san-lorenzo patillas|yabucoa penuelas|ponce ponce|utuado
quebradillas|san-sebastian sabana-grande|san-german sabana-grande|yauco salinas|santa-isabel san-juan|trujillo-alto san-lorenzo|yabucoa
toa-alta|toa-baja toa-alta|vega-alta vega-alta|vega-baja
$pairs$, E'\\s+') as pairs(pair)
where pair <> ''
on conflict do nothing;

alter table public.dispatch_geography_versions enable row level security;
alter table public.dispatch_municipality_fips enable row level security;
alter table public.dispatch_municipality_neighbors enable row level security;
alter table public.dispatch_municipality_parts enable row level security;
alter table public.dispatch_rollout_control enable row level security;

revoke all on public.dispatch_geography_versions,
  public.dispatch_municipality_fips,
  public.dispatch_municipality_neighbors,
  public.dispatch_municipality_parts,
  public.dispatch_rollout_control
from public, anon, authenticated;
grant select, insert, update, delete on public.dispatch_geography_versions,
  public.dispatch_municipality_fips,
  public.dispatch_municipality_neighbors,
  public.dispatch_municipality_parts to service_role;
grant select, update on public.dispatch_rollout_control to service_role;

revoke update (service_coverage_mode) on public.drivers from public, anon, authenticated;
grant select (requested_vehicle_type) on public.trips to authenticated;
-- Existing legacy client inserts already provide a passenger-only four-digit
-- PIN and RLS constrains the row; this column grant completes that established
-- limited INSERT contract without granting fare, driver, status or payment fields.
grant insert (passenger_pin) on public.trips to authenticated;

create or replace function public.dispatch_enforcement_enabled()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select c.enforcement_enabled from public.dispatch_rollout_control c where c.singleton),
    false
  );
$$;
revoke all on function public.dispatch_enforcement_enabled() from public, anon;
grant execute on function public.dispatch_enforcement_enabled() to authenticated;

create or replace function public.dispatch_geography_data_is_complete(p_version text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.dispatch_geography_versions g
    where g.version_id = p_version
      and (select count(*) from public.dispatch_municipality_fips f
        where f.version_id = g.version_id) = g.expected_municipality_count
      and (select count(distinct f.municipio_id) from public.dispatch_municipality_parts p
        join public.dispatch_municipality_fips f
          on f.version_id = p.version_id and f.county_fips = p.county_fips
        where p.version_id = g.version_id) = g.expected_municipality_count
      and (select count(*) from public.dispatch_municipality_parts p
        where p.version_id = g.version_id) = g.expected_part_count
      and (select count(*) from public.dispatch_municipality_neighbors n
        where n.version_id = g.version_id) = g.expected_adjacency_count
  );
$$;
revoke all on function public.dispatch_geography_data_is_complete(text) from public, anon, authenticated;

create or replace function public.dispatch_geography_is_complete(p_version text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select g.status = 'active'
      from public.dispatch_geography_versions g
      where g.version_id = p_version),
    false
  ) and public.dispatch_geography_data_is_complete(p_version);
$$;
revoke all on function public.dispatch_geography_is_complete(text) from public, anon, authenticated;

create or replace function public.dispatch_activate_geography(p_version text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.dispatch_geography_data_is_complete(p_version) then
    raise exception 'geography_incomplete' using errcode = '22023';
  end if;
  update public.dispatch_geography_versions
    set status = 'retired'
    where status = 'active' and version_id <> p_version;
  update public.dispatch_geography_versions
    set status = 'active', activated_at = clock_timestamp()
    where version_id = p_version;
  update public.dispatch_rollout_control
    set active_geography_version = p_version, updated_at = clock_timestamp()
    where singleton;
end;
$$;
revoke all on function public.dispatch_activate_geography(text) from public, anon, authenticated;
grant execute on function public.dispatch_activate_geography(text) to service_role;

create or replace function public.dispatch_ring_relation(
  p_ring jsonb,
  p_lat double precision,
  p_lng double precision
)
returns smallint
language plpgsql
immutable
set search_path = ''
as $$
declare
  n integer;
  i integer;
  x1 double precision;
  y1 double precision;
  x2 double precision;
  y2 double precision;
  cross_value double precision;
  inside_value boolean := false;
begin
  if jsonb_typeof(p_ring) is distinct from 'array' then return null; end if;
  n := jsonb_array_length(p_ring);
  if n < 4 or n > 20000 then return null; end if;
  if p_ring -> 0 is distinct from p_ring -> (n - 1) then return null; end if;

  for i in 0..(n - 2) loop
    if jsonb_typeof(p_ring -> i) is distinct from 'array'
      or jsonb_typeof(p_ring -> (i + 1)) is distinct from 'array'
      or jsonb_array_length(p_ring -> i) < 2
      or jsonb_array_length(p_ring -> (i + 1)) < 2 then
      return null;
    end if;

    x1 := (p_ring -> i ->> 0)::double precision;
    y1 := (p_ring -> i ->> 1)::double precision;
    x2 := (p_ring -> (i + 1) ->> 0)::double precision;
    y2 := (p_ring -> (i + 1) ->> 1)::double precision;
    if not (x1 between -180 and 180 and x2 between -180 and 180
      and y1 between -90 and 90 and y2 between -90 and 90) then
      return null;
    end if;

    cross_value := (p_lng - x1) * (y2 - y1) - (p_lat - y1) * (x2 - x1);
    if abs(cross_value) <= 1e-9
      and p_lng between least(x1, x2) - 1e-9 and greatest(x1, x2) + 1e-9
      and p_lat between least(y1, y2) - 1e-9 and greatest(y1, y2) + 1e-9 then
      return -1;
    end if;

    if (y1 > p_lat) <> (y2 > p_lat)
      and p_lng < x1 + ((p_lat - y1) * (x2 - x1) / nullif(y2 - y1, 0)) then
      inside_value := not inside_value;
    end if;
  end loop;

  return case when inside_value then 1 else 0 end;
exception when others then
  return null;
end;
$$;
revoke all on function public.dispatch_ring_relation(jsonb, double precision, double precision)
  from public, anon, authenticated, service_role;

create or replace function public.dispatch_municipality_for_point(
  p_lat double precision,
  p_lng double precision
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_version text;
  v_part record;
  v_ring jsonb;
  v_relation smallint;
  v_matches text[] := array[]::text[];
  v_part_inside boolean;
  v_part_boundary boolean;
begin
  if p_lat is null or p_lng is null
    or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    return null;
  end if;

  select c.active_geography_version into v_version
  from public.dispatch_rollout_control c
  where c.singleton;
  if v_version is null or not public.dispatch_geography_is_complete(v_version) then
    return null;
  end if;

  -- Multipart boundaries and holes are handled by even/odd ring parity.
  -- A point on a shared boundary matches both municipios and returns NULL.
  for v_part in
    select f.municipio_id, p.rings
    from public.dispatch_municipality_parts p
    join public.dispatch_municipality_fips f
      on f.version_id = p.version_id and f.county_fips = p.county_fips
    where p.version_id = v_version
      and p.min_lng <= p_lng and p.max_lng >= p_lng
      and p.min_lat <= p_lat and p.max_lat >= p_lat
  loop
    if jsonb_typeof(v_part.rings) is distinct from 'array' then return null; end if;
    v_part_inside := false;
    v_part_boundary := false;
    for v_ring in select value from jsonb_array_elements(v_part.rings)
    loop
      v_relation := public.dispatch_ring_relation(v_ring, p_lat, p_lng);
      if v_relation is null then return null; end if;
      if v_relation = -1 then
        v_part_boundary := true;
      elsif v_relation = 1 then
        v_part_inside := not v_part_inside;
      end if;
    end loop;
    if (v_part_boundary or v_part_inside)
      and not (v_part.municipio_id = any(v_matches)) then
      v_matches := array_append(v_matches, v_part.municipio_id);
    end if;
  end loop;

  if cardinality(v_matches) <> 1 then return null; end if;
  return v_matches[1];
end;
$$;
revoke all on function public.dispatch_municipality_for_point(double precision, double precision)
  from public, anon, authenticated, service_role;

create or replace function public.dispatch_coverage_allows(
  p_driver_id uuid,
  p_pickup_municipio text,
  p_dropoff_municipio text,
  p_version text
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mode public.driver_service_coverage_mode;
  v_active_municipio text;
  v_pickup_allowed boolean;
  v_dropoff_allowed boolean;
begin
  if p_pickup_municipio is null or p_dropoff_municipio is null
    or not public.dispatch_geography_is_complete(p_version) then
    return false;
  end if;

  select d.service_coverage_mode,
         (select m.id from public.municipios m
          where m.id = d.municipio_activo or m.nombre = d.municipio_activo
          limit 1)
    into v_mode, v_active_municipio
  from public.drivers d
  where d.id = p_driver_id;

  if v_mode is null or v_active_municipio is null then return false; end if;

  if v_mode = 'municipality'::public.driver_service_coverage_mode then
    return p_pickup_municipio = v_active_municipio
      and p_dropoff_municipio = v_active_municipio;
  end if;

  if v_mode = 'island'::public.driver_service_coverage_mode then
    return exists (
        select 1 from public.dispatch_municipality_fips f
        where f.version_id = p_version and f.municipio_id = p_pickup_municipio
      )
      and exists (
        select 1 from public.dispatch_municipality_fips f
        where f.version_id = p_version and f.municipio_id = p_dropoff_municipio
      );
  end if;

  if v_mode <> 'neighbors'::public.driver_service_coverage_mode then return false; end if;

  select
    p_pickup_municipio = v_active_municipio or exists (
      select 1 from public.dispatch_municipality_neighbors n
      where n.version_id = p_version
        and ((n.municipio_a = v_active_municipio and n.municipio_b = p_pickup_municipio)
          or (n.municipio_b = v_active_municipio and n.municipio_a = p_pickup_municipio))
    ),
    p_dropoff_municipio = v_active_municipio or exists (
      select 1 from public.dispatch_municipality_neighbors n
      where n.version_id = p_version
        and ((n.municipio_a = v_active_municipio and n.municipio_b = p_dropoff_municipio)
          or (n.municipio_b = v_active_municipio and n.municipio_a = p_dropoff_municipio))
    )
    into v_pickup_allowed, v_dropoff_allowed;

  return coalesce(v_pickup_allowed, false) and coalesce(v_dropoff_allowed, false);
end;
$$;
revoke all on function public.dispatch_coverage_allows(uuid, text, text, text)
  from public, anon, authenticated, service_role;

create or replace function public.dispatch_driver_documents_valid(p_driver_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select count(*) = 2
     from (values ('license_front'), ('photo')) as required(doc_type)
     where exists (
       select 1
       from (
         select d.status::text as status, d.expires_on
         from public.driver_documents d
         where d.driver_id = p_driver_id and d.doc_type::text = required.doc_type
         order by d.updated_at desc, d.created_at desc, d.id desc
         limit 1
       ) latest
       where latest.status = 'approved'
         and (latest.expires_on is null or latest.expires_on >= current_date)
     ))
    and exists (
      select 1 from public.vehicles v
      where v.driver_id = p_driver_id and v.status::text = 'active'
    );
$$;
revoke all on function public.dispatch_driver_documents_valid(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.dispatch_vehicle_documents_valid(p_vehicle_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select count(*) = 3
    from (values ('registration'), ('insurance'), ('photo')) as required(doc_type)
    where exists (
      select 1
      from (
        select d.status::text as status, d.expires_on
        from public.vehicle_documents d
        where d.vehicle_id = p_vehicle_id and d.doc_type::text = required.doc_type
        order by d.updated_at desc, d.created_at desc, d.id desc
        limit 1
      ) latest
      where latest.status = 'approved'
        and (
          (required.doc_type = 'insurance' and latest.expires_on is not null
            and latest.expires_on >= current_date)
          or (required.doc_type <> 'insurance'
            and (latest.expires_on is null or latest.expires_on >= current_date))
        )
    ));
$$;
revoke all on function public.dispatch_vehicle_documents_valid(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.dispatch_vehicle_is_eligible(
  p_driver_id uuid,
  p_vehicle_id uuid,
  p_vehicle_type public.vehicle_type,
  p_pickup_municipio text,
  p_dropoff_municipio text,
  p_version text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.drivers d on d.id = p.id
    join public.vehicles v on v.driver_id = d.id
    where p.id = p_driver_id
      and p.role = 'conductor'::public.user_role
      and d.approval_status = 'approved'::public.driver_approval_status
      and d.status_kind = 'online'::public.driver_status_kind
      and d.is_online = true
      and v.id = p_vehicle_id
      and v.status::text = 'active'
      and v.vehicle_type = p_vehicle_type
      and public.dispatch_driver_documents_valid(d.id)
      and public.dispatch_vehicle_documents_valid(v.id)
      and (
        not public.driver_requires_fresh_gps(d.id)
        or public.driver_presence_is_fresh(d.id)
      )
      and not exists (
        select 1 from public.trips t
        where t.driver_id = d.id
          and t.status::text in ('accepted','arrived','in_progress','aceptado','en_curso')
      )
      and public.dispatch_coverage_allows(
        d.id, p_pickup_municipio, p_dropoff_municipio, p_version
      )
  );
$$;
revoke all on function public.dispatch_vehicle_is_eligible(
  uuid, uuid, public.vehicle_type, text, text, text
) from public, anon, authenticated, service_role;

create or replace function public.dispatch_category_available(
  p_vehicle_type public.vehicle_type,
  p_pickup_municipio text,
  p_dropoff_municipio text,
  p_version text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.vehicles v
    where v.vehicle_type = p_vehicle_type
      and public.dispatch_vehicle_is_eligible(
        v.driver_id, v.id, p_vehicle_type, p_pickup_municipio,
        p_dropoff_municipio, p_version
      )
  );
$$;
revoke all on function public.dispatch_category_available(
  public.vehicle_type, text, text, text
) from public, anon, authenticated, service_role;

create or replace function public.dispatch_lock_eligible_vehicle(
  p_vehicle_type public.vehicle_type,
  p_pickup_municipio text,
  p_dropoff_municipio text,
  p_version text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_vehicle_id uuid;
begin
  select v.id into v_vehicle_id
  from public.vehicles v
  join public.drivers d on d.id = v.driver_id
  where v.vehicle_type = p_vehicle_type
    and public.dispatch_vehicle_is_eligible(
      d.id, v.id, p_vehicle_type, p_pickup_municipio, p_dropoff_municipio, p_version
    )
  order by d.id, v.id
  limit 1
  for update of d, v;
  return v_vehicle_id;
end;
$$;
revoke all on function public.dispatch_lock_eligible_vehicle(
  public.vehicle_type, text, text, text
) from public, anon, authenticated, service_role;

create or replace function public.get_available_ride_categories(
  p_pickup_lat double precision,
  p_pickup_lng double precision,
  p_dropoff_lat double precision,
  p_dropoff_lng double precision
)
returns table (
  availability_status text,
  vehicle_type text,
  minimum_seat_capacity integer,
  maximum_seat_capacity integer,
  available_vehicle_count bigint,
  checked_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_version text;
  v_pickup_municipio text;
  v_dropoff_municipio text;
  v_count bigint;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'pasajero'::public.user_role
  ) then
    raise exception 'Solo el pasajero autenticado puede consultar disponibilidad'
      using errcode = '42501';
  end if;

  if not public.dispatch_enforcement_enabled() then
    return query select 'dispatch_disabled'::text, null::text, null::integer,
      null::integer, 0::bigint, clock_timestamp();
    return;
  end if;

  select c.active_geography_version into v_version
  from public.dispatch_rollout_control c where c.singleton;
  if v_version is null or not public.dispatch_geography_is_complete(v_version) then
    return query select 'geography_unavailable'::text, null::text, null::integer,
      null::integer, 0::bigint, clock_timestamp();
    return;
  end if;

  v_pickup_municipio := public.dispatch_municipality_for_point(p_pickup_lat, p_pickup_lng);
  v_dropoff_municipio := public.dispatch_municipality_for_point(p_dropoff_lat, p_dropoff_lng);
  if v_pickup_municipio is null or v_dropoff_municipio is null then
    return query select 'municipality_unverified'::text, null::text, null::integer,
      null::integer, 0::bigint, clock_timestamp();
    return;
  end if;

  return query
  select 'available'::text, v.vehicle_type::text,
    min(v.seat_capacity), max(v.seat_capacity), count(distinct v.id), clock_timestamp()
  from public.vehicles v
  where v.status::text = 'active'
    and public.dispatch_vehicle_is_eligible(
      v.driver_id, v.id, v.vehicle_type, v_pickup_municipio, v_dropoff_municipio, v_version
    )
  group by v.vehicle_type
  order by v.vehicle_type::text;

  get diagnostics v_count = row_count;
  if v_count = 0 then
    return query select 'unavailable'::text, null::text, null::integer,
      null::integer, 0::bigint, clock_timestamp();
  end if;
end;
$$;
revoke all on function public.get_available_ride_categories(
  double precision, double precision, double precision, double precision
) from public, anon;
grant execute on function public.get_available_ride_categories(
  double precision, double precision, double precision, double precision
) to authenticated;

create or replace function public.get_driver_service_coverage()
returns table (
  coverage_mode text,
  active_municipality text,
  enforcement_enabled boolean,
  geography_ready boolean,
  neighbors_ready boolean,
  can_change boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_driver public.drivers;
  v_version text;
  v_ready boolean;
  v_has_active_trip boolean;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'conductor'::public.user_role
  ) then
    raise exception 'Solo el conductor autenticado puede consultar su cobertura'
      using errcode = '42501';
  end if;

  select d.* into v_driver from public.drivers d where d.id = auth.uid();
  select c.active_geography_version into v_version
    from public.dispatch_rollout_control c where c.singleton;
  v_ready := coalesce(public.dispatch_geography_is_complete(v_version), false);
  select exists (
    select 1 from public.trips t
    where t.driver_id = auth.uid()
      and t.status::text in ('accepted','arrived','in_progress','aceptado','en_curso')
  ) into v_has_active_trip;

  return query
  select v_driver.service_coverage_mode::text,
    v_driver.municipio_activo,
    public.dispatch_enforcement_enabled(),
    v_ready,
    v_ready and exists (
      select 1 from public.municipios m
      join public.dispatch_municipality_neighbors n
        on n.version_id = v_version
        and (n.municipio_a = m.id or n.municipio_b = m.id)
      where m.id = v_driver.municipio_activo or m.nombre = v_driver.municipio_activo
    ),
    public.dispatch_enforcement_enabled() and v_ready and not v_has_active_trip
      and v_driver.approval_status = 'approved'::public.driver_approval_status;
end;
$$;
revoke all on function public.get_driver_service_coverage() from public, anon;
grant execute on function public.get_driver_service_coverage() to authenticated;

create or replace function public.set_driver_service_coverage(p_mode text)
returns public.driver_service_coverage_mode
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version text;
  v_mode public.driver_service_coverage_mode;
  v_active text;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'conductor'::public.user_role
  ) then
    raise exception 'Solo el conductor dueño puede cambiar su cobertura'
      using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('municipality', 'neighbors', 'island') then
    raise exception 'Modo de cobertura inválido' using errcode = '22023';
  end if;

  select c.active_geography_version into v_version
    from public.dispatch_rollout_control c where c.singleton;
  if not public.dispatch_enforcement_enabled()
    or v_version is null or not public.dispatch_geography_is_complete(v_version) then
    raise exception 'La cobertura espera límites oficiales completos y activación gradual'
      using errcode = '42501';
  end if;

  select m.id into v_active
  from public.drivers d
  join public.municipios m on m.id = d.municipio_activo or m.nombre = d.municipio_activo
  where d.id = auth.uid()
  for update of d;
  if v_active is null then
    raise exception 'Selecciona primero tu Pueblo activo' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.drivers d
    where d.id = auth.uid()
      and d.approval_status = 'approved'::public.driver_approval_status
  ) then
    raise exception 'Se requiere aprobación del conductor para configurar cobertura'
      using errcode = '42501';
  end if;

  if p_mode = 'neighbors' and not exists (
    select 1 from public.dispatch_municipality_neighbors n
    where n.version_id = v_version
      and ((n.municipio_a = v_active) or (n.municipio_b = v_active))
  ) then
    raise exception 'No hay municipios limítrofes verificados para este Pueblo activo'
      using errcode = '42501';
  end if;

  if exists (
    select 1 from public.trips t
    where t.driver_id = auth.uid()
      and t.status::text in ('accepted','arrived','in_progress','aceptado','en_curso')
  ) then
    raise exception 'No se puede cambiar el ámbito durante un viaje activo'
      using errcode = '42501';
  end if;

  v_mode := p_mode::public.driver_service_coverage_mode;
  update public.drivers
    set service_coverage_mode = v_mode
    where id = auth.uid();
  return v_mode;
end;
$$;
revoke all on function public.set_driver_service_coverage(text) from public, anon;
grant execute on function public.set_driver_service_coverage(text) to authenticated;

create or replace function public.dispatch_driver_can_read_open_trip(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.dispatch_enforcement_enabled()
    and public.can_driver_read_open_requests()
    and exists (
      select 1
      from public.trips t
      join public.dispatch_rollout_control c on c.singleton
      where t.id = p_trip_id
        and t.status::text in ('requested','offered')
        and t.driver_id is null
        and t.pickup_municipality_id is not null
        and t.dropoff_municipality_id is not null
        and t.dispatch_geography_version = c.active_geography_version
        and public.dispatch_geography_is_complete(c.active_geography_version)
        and exists (
          select 1 from public.vehicles v
          where v.vehicle_type = t.requested_vehicle_type
            and public.dispatch_vehicle_is_eligible(
              v.driver_id, v.id, v.vehicle_type,
              t.pickup_municipality_id, t.dropoff_municipality_id,
              c.active_geography_version
            )
            and v.driver_id = auth.uid()
        )
    );
$$;
revoke all on function public.dispatch_driver_can_read_open_trip(uuid) from public, anon;
grant execute on function public.dispatch_driver_can_read_open_trip(uuid) to authenticated;

drop policy if exists approved_online_drivers_read_openride_requests on public.trips;
create policy approved_online_drivers_read_openride_requests
on public.trips
for select to authenticated
using (
  status::text in ('requested','offered')
  and case
    when public.dispatch_enforcement_enabled()
      then public.dispatch_driver_can_read_open_trip(id)
    else public.can_driver_read_open_requests()
  end
);

-- The edge worker gets only candidates that survive category, geography,
-- approval, documents, presence and freshness checks. Coordinates remain
-- service-only and are never returned to passenger/driver app RPCs.
create or replace function public.get_dispatch_push_targets(p_trip_id uuid)
returns table (id uuid, current_lat double precision, current_lng double precision)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_version text;
begin
  if not public.dispatch_enforcement_enabled() then
    return query select t.id, t.current_lat, t.current_lng
      from public.get_fresh_driver_push_targets() t;
    return;
  end if;

  select t.* into v_trip
    from public.trips t
    where t.id = p_trip_id
      and t.status::text in ('requested','offered')
      and t.driver_id is null;
  if not found then return; end if;

  select c.active_geography_version into v_version
    from public.dispatch_rollout_control c where c.singleton;
  if v_version is null or not public.dispatch_geography_is_complete(v_version)
    or v_trip.dispatch_geography_version is distinct from v_version
    or v_trip.requested_vehicle_type is null then
    return;
  end if;

  return query
  select distinct d.id, d.current_lat, d.current_lng
  from public.drivers d
  join public.vehicles v on v.driver_id = d.id
  where v.vehicle_type = v_trip.requested_vehicle_type
    and public.dispatch_vehicle_is_eligible(
      d.id, v.id, v.vehicle_type,
      v_trip.pickup_municipality_id, v_trip.dropoff_municipality_id, v_version
    );
end;
$$;
revoke all on function public.get_dispatch_push_targets(uuid) from public, anon, authenticated;
grant execute on function public.get_dispatch_push_targets(uuid) to service_role;

-- With enforcement enabled, old REST inserts cannot skip category and
-- municipality verification. The old unpriced insert remains intact while
-- enforcement is OFF; the authenticated RPC below is the only strict path.
drop policy if exists authenticated_passengers_insert_openride_requests on public.trips;
create policy authenticated_passengers_insert_openride_requests
on public.trips
for insert to authenticated
with check (
  not public.dispatch_enforcement_enabled()
  and auth.uid() = passenger_id
  and driver_id is null
  and status = 'requested'::public.trip_status
  and accepted_at is null
  and started_at is null
  and completed_at is null
  and fare_estimate is null
  and fare_final is null
  and distance_km is null
  and passenger_pin ~ '^[0-9]{4}$'
);

create or replace function public.dispatch_classify_trip_municipalities()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version text;
begin
  select c.active_geography_version into v_version
    from public.dispatch_rollout_control c where c.singleton;
  new.pickup_municipality_id :=
    public.dispatch_municipality_for_point(new.pickup_lat, new.pickup_lng);
  new.dropoff_municipality_id :=
    public.dispatch_municipality_for_point(new.dropoff_lat, new.dropoff_lng);
  if new.pickup_municipality_id is null or new.dropoff_municipality_id is null then
    new.dispatch_geography_version := null;
  else
    new.dispatch_geography_version := v_version;
  end if;
  return new;
end;
$$;
revoke all on function public.dispatch_classify_trip_municipalities() from public, anon, authenticated;
drop trigger if exists dispatch_classify_trip_municipalities on public.trips;
create trigger dispatch_classify_trip_municipalities
before insert or update of pickup_lat, pickup_lng, dropoff_lat, dropoff_lng
on public.trips
for each row execute function public.dispatch_classify_trip_municipalities();

create or replace function public.request_trip_with_availability(
  p_request_key text,
  p_pickup_address text,
  p_pickup_lat double precision,
  p_pickup_lng double precision,
  p_dropoff_address text,
  p_dropoff_lat double precision,
  p_dropoff_lng double precision,
  p_vehicle_type public.vehicle_type
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_version text;
  v_pickup_municipio text;
  v_dropoff_municipio text;
  v_fingerprint text;
  v_existing_fingerprint text;
  v_existing_id uuid;
  v_locked_vehicle uuid;
  v_quotes_required boolean := false;
  v_trip_id uuid := gen_random_uuid();
begin
  if v_actor is null or not exists (
    select 1 from public.profiles p
    where p.id = v_actor and p.role = 'pasajero'::public.user_role
  ) then
    raise exception 'Solo el pasajero autenticado puede solicitar un viaje'
      using errcode = '42501';
  end if;
  if p_request_key is null or length(p_request_key) not between 20 and 128
    or length(btrim(p_pickup_address)) not between 3 and 300
    or length(btrim(p_dropoff_address)) not between 3 and 300 then
    raise exception 'Solicitud de viaje inválida' using errcode = '22023';
  end if;
  if p_pickup_lat is null or p_pickup_lng is null
    or p_dropoff_lat is null or p_dropoff_lng is null then
    raise exception 'Se requieren puntos precisos' using errcode = '22023';
  end if;
  if not public.dispatch_enforcement_enabled() then
    raise exception 'La verificación de disponibilidad todavía no está habilitada'
      using errcode = '42501';
  end if;

  -- If the Phase 4 quote gate exists, the strict no-price RPC cannot bypass it.
  if to_regclass('public.quote_rollout') is not null then
    execute 'select coalesce((select require_quotes from public.quote_rollout limit 1), true)'
      into v_quotes_required;
  end if;
  if coalesce(v_quotes_required, true) then
    raise exception 'Cotización aprobada obligatoria; usa la confirmación de cotización'
      using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_actor::text || ':' || p_request_key, 0));
  v_fingerprint := md5(concat_ws(E'\x1f', btrim(p_pickup_address), p_pickup_lat::text,
    p_pickup_lng::text, btrim(p_dropoff_address), p_dropoff_lat::text,
    p_dropoff_lng::text, p_vehicle_type::text));

  select t.id, t.request_fingerprint into v_existing_id, v_existing_fingerprint
  from public.trips t
  where t.passenger_id = v_actor and t.request_idempotency_key = p_request_key;
  if found then
    if v_existing_fingerprint is distinct from v_fingerprint then
      raise exception 'idempotency_conflict' using errcode = '23505';
    end if;
    return v_existing_id;
  end if;

  select c.active_geography_version into v_version
  from public.dispatch_rollout_control c where c.singleton;
  if v_version is null or not public.dispatch_geography_is_complete(v_version) then
    raise exception 'municipality_geography_unavailable' using errcode = '42501';
  end if;
  v_pickup_municipio := public.dispatch_municipality_for_point(p_pickup_lat, p_pickup_lng);
  v_dropoff_municipio := public.dispatch_municipality_for_point(p_dropoff_lat, p_dropoff_lng);
  if v_pickup_municipio is null or v_dropoff_municipio is null then
    raise exception 'municipality_unverified' using errcode = '22023';
  end if;
  v_locked_vehicle := public.dispatch_lock_eligible_vehicle(
    p_vehicle_type, v_pickup_municipio, v_dropoff_municipio, v_version
  );
  if v_locked_vehicle is null then
    raise exception 'availability_changed' using errcode = '40001';
  end if;

  insert into public.trips (
    id, passenger_id, status, passenger_pin,
    pickup_address, pickup_lat, pickup_lng,
    dropoff_address, dropoff_lat, dropoff_lng,
    requested_vehicle_type, request_idempotency_key, request_fingerprint,
    pickup_municipality_id, dropoff_municipality_id, dispatch_geography_version
  ) values (
    v_trip_id, v_actor, 'requested'::public.trip_status,
    lpad((floor(random() * 10000))::integer::text, 4, '0'),
    btrim(p_pickup_address), p_pickup_lat, p_pickup_lng,
    btrim(p_dropoff_address), p_dropoff_lat, p_dropoff_lng,
    p_vehicle_type, p_request_key, v_fingerprint,
    v_pickup_municipio, v_dropoff_municipio, v_version
  );
  return v_trip_id;
end;
$$;
revoke all on function public.request_trip_with_availability(
  text, text, double precision, double precision, text, double precision, double precision,
  public.vehicle_type
) from public, anon;
grant execute on function public.request_trip_with_availability(
  text, text, double precision, double precision, text, double precision, double precision,
  public.vehicle_type
) to authenticated;

create or replace function public.accept_trip(p_trip_id uuid)
returns setof public.openride_trip_result
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_driver public.drivers;
  v_vehicle_id uuid;
  v_version text;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;

  -- Off preserves the existing A1/GPS rollout behavior. Once enabled, every
  -- client (including old clients) goes through the same strict checks below.
  if not public.dispatch_enforcement_enabled() then
    update public.trips
    set driver_id = auth.uid(),
        status = 'accepted'::public.trip_status,
        accepted_at = clock_timestamp()
    where id = p_trip_id
      and status in ('requested'::public.trip_status, 'offered'::public.trip_status)
      and exists (
        select 1
        from public.profiles
        join public.drivers on drivers.id = profiles.id
        where profiles.id = auth.uid()
          and profiles.role = 'conductor'::public.user_role
          and drivers.approval_status = 'approved'::public.driver_approval_status
          and drivers.status_kind = 'online'::public.driver_status_kind
          and drivers.is_online = true
      )
    returning id into p_trip_id;
    if not found then
      raise exception 'Only an approved online driver can accept an open trip'
        using errcode = '42501';
    end if;
  else
    -- Fixed lock order: trip, driver, vehicle, then document rows. This serializes
    -- competing accepts and coverage/status changes without an offer-table fiction.
    select t.* into v_trip
    from public.trips t
    where t.id = p_trip_id
    for update;
    if not found or v_trip.status::text not in ('requested','offered')
      or v_trip.driver_id is not null then
      raise exception 'trip_unavailable' using errcode = '42501';
    end if;

    select d.* into v_driver
    from public.drivers d
    join public.profiles p on p.id = d.id
    where d.id = auth.uid()
      and p.role = 'conductor'::public.user_role
    for update of d;
    if not found or v_driver.approval_status <> 'approved'::public.driver_approval_status
      or v_driver.status_kind <> 'online'::public.driver_status_kind
      or not v_driver.is_online then
      raise exception 'Only an approved online driver can accept an open trip'
        using errcode = '42501';
    end if;

    select c.active_geography_version into v_version
      from public.dispatch_rollout_control c where c.singleton;
    if v_version is null
      or not public.dispatch_geography_is_complete(v_version)
      or v_trip.dispatch_geography_version is distinct from v_version
      or v_trip.pickup_municipality_id is null
      or v_trip.dropoff_municipality_id is null then
      raise exception 'trip_municipality_unverified' using errcode = '42501';
    end if;

    -- Serialize against review/revocation of existing document records.
    perform 1 from public.driver_documents d
      where d.driver_id = v_driver.id order by d.id for share;
    select v.id into v_vehicle_id
    from public.vehicles v
    where v.driver_id = v_driver.id
      and v.status::text = 'active'
      and (v_trip.requested_vehicle_type is null
        or v.vehicle_type = v_trip.requested_vehicle_type)
      and public.dispatch_vehicle_is_eligible(
        v_driver.id, v.id, v.vehicle_type,
        v_trip.pickup_municipality_id, v_trip.dropoff_municipality_id, v_version
      )
    order by v.id
    limit 1
    for update of v skip locked;
    if v_vehicle_id is null then
      raise exception 'vehicle_or_coverage_no_longer_eligible' using errcode = '42501';
    end if;
    perform 1 from public.vehicle_documents d
      where d.vehicle_id = v_vehicle_id order by d.id for share;
    if not public.dispatch_vehicle_is_eligible(
      v_driver.id, v_vehicle_id,
      (select v.vehicle_type from public.vehicles v where v.id = v_vehicle_id),
      v_trip.pickup_municipality_id, v_trip.dropoff_municipality_id, v_version
    ) then
      raise exception 'vehicle_or_coverage_no_longer_eligible' using errcode = '42501';
    end if;

    update public.trips
    set driver_id = v_driver.id,
        assigned_vehicle_id = v_vehicle_id,
        status = 'accepted'::public.trip_status,
        accepted_at = clock_timestamp()
    where id = p_trip_id
      and driver_id is null
      and status in ('requested'::public.trip_status, 'offered'::public.trip_status);
    if not found then
      raise exception 'trip_unavailable' using errcode = '42501';
    end if;
  end if;

  return query
  select
    t.id, t.status, t.passenger_id, t.driver_id,
    t.pickup_address, t.pickup_lat, t.pickup_lng,
    t.dropoff_address, t.dropoff_lat, t.dropoff_lng,
    t.fare_estimate, t.fare_final, t.distance_km,
    t.requested_at, t.accepted_at, t.started_at, t.completed_at,
    t.municipio, t.allow_cross_municipio, t.municipio_origen,
    t.municipio_destino, t.arrived_at, t.cancelled_at,
    t.cancelled_by, t.cancel_reason, t.payment_status
  from public.trips t
  where t.id = p_trip_id;
end;
$$;
revoke all on function public.accept_trip(uuid) from public, anon;
grant execute on function public.accept_trip(uuid) to authenticated;

create or replace function public.get_trip_vehicle_summary(p_trip_id uuid)
returns table (vehicle_type text, seat_capacity integer)
language sql
stable
security definer
set search_path = ''
as $$
  select v.vehicle_type::text, v.seat_capacity
  from public.trips t
  join public.vehicles v on v.id = t.assigned_vehicle_id
  where t.id = p_trip_id
    and (auth.uid() = t.passenger_id or auth.uid() = t.driver_id)
    and t.status::text in ('accepted','arrived','in_progress','completed',
      'aceptado','en_curso','completado');
$$;
revoke all on function public.get_trip_vehicle_summary(uuid) from public, anon;
grant execute on function public.get_trip_vehicle_summary(uuid) to authenticated;
