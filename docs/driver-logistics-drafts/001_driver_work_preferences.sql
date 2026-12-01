-- BORRADOR NO APLICADO. Fuera de migraciones automáticas. Rollout inicialmente OFF.
-- Requiere las RPC y guardas GPS/PIN existentes; no reemplaza ninguna de ellas.
begin;

create schema driver_work_private;
revoke all on schema driver_work_private from public, anon, authenticated;
grant usage on schema driver_work_private to authenticated;

create table driver_work_private.rollout (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false
);
insert into driver_work_private.rollout(singleton) values(true);
create table driver_work_private.preferences (
  driver_id uuid primary key references public.drivers(id),
  coverage text not null default 'islandwide' check(coverage in ('active','neighbors','islandwide')),
  changed_at timestamptz not null default clock_timestamp()
);
create table driver_work_private.work_days (
  driver_id uuid not null references public.drivers(id),
  work_date date not null,
  initial_municipality text not null references public.municipios(nombre),
  first_started_trip uuid not null references public.trips(id),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(driver_id,work_date)
);
-- Catálogo COMPLETO de vecinos para un origen, versionado y aprobado. Vacío.
-- Un conjunto vacío aprobado significa "sin vecinos terrestres", no desconocido.
create table driver_work_private.adjacency_catalogs (
  id uuid primary key default gen_random_uuid(),
  origin text not null references public.municipios(nombre),
  source text not null check(length(btrim(source))>=10),
  reviewed_by uuid not null references public.profiles(id),
  reviewed_at timestamptz not null,
  active boolean not null default false,
  unique(id,origin)
);
create unique index one_active_driver_neighbor_catalog
  on driver_work_private.adjacency_catalogs(origin) where active;
create table driver_work_private.adjacency_members (
  catalog_id uuid not null,
  origin text not null,
  neighbor text not null references public.municipios(nombre),
  primary key(catalog_id,neighbor),
  foreign key(catalog_id,origin) references driver_work_private.adjacency_catalogs(id,origin),
  check(origin<>neighbor)
);
create table driver_work_private.trip_choices (
  trip_id uuid primary key references public.trips(id),
  driver_id uuid not null references public.drivers(id),
  after_trip text not null check(after_trip in ('return','stay')),
  accepted_work_date date not null,
  started_work_date date,
  chosen_at timestamptz not null default clock_timestamp()
);
alter table driver_work_private.rollout enable row level security;
alter table driver_work_private.preferences enable row level security;
alter table driver_work_private.work_days enable row level security;
alter table driver_work_private.adjacency_catalogs enable row level security;
alter table driver_work_private.adjacency_members enable row level security;
alter table driver_work_private.trip_choices enable row level security;
revoke all on all tables in schema driver_work_private from public, anon, authenticated;

create function driver_work_private.work_date()
returns date language sql volatile set search_path='' as $$
  select (clock_timestamp() at time zone 'America/Puerto_Rico')::date
$$;
create function driver_work_private.enabled()
returns boolean language sql stable security definer set search_path='' as $$
  -- Configuración borrada: falla cerrada; el rollback debe poner enabled=false.
  select coalesce((select enabled from driver_work_private.rollout where singleton),true)
$$;
create function driver_work_private.require_driver()
returns uuid language plpgsql stable security definer set search_path='' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null or not exists(select 1 from public.profiles p join public.drivers d on d.id=p.id
    where p.id=v_uid and p.role::text='conductor' and d.approval_status::text='approved') then
    raise exception 'Se requiere un conductor aprobado' using errcode='42501';
  end if;
  return v_uid;
end;
$$;
create function driver_work_private.can_receive(p_driver uuid,p_origin text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v_coverage text; v_initial text; v_active text; v_catalog uuid;
begin
  if not driver_work_private.enabled() then return true; end if;
  select coalesce(d.municipio_activo,d.municipio_base) into v_active
    from public.drivers d join public.profiles p on p.id=d.id
    where d.id=p_driver and p.role::text='conductor' and d.approval_status::text='approved';
  if not found then return false; end if;
  select coverage into v_coverage from driver_work_private.preferences where driver_id=p_driver;
  v_coverage:=coalesce(v_coverage,'islandwide');
  if v_coverage='islandwide' then return true; end if;
  if v_coverage='active' then return coalesce(p_origin=v_active,false); end if;
  select initial_municipality into v_initial from driver_work_private.work_days
    where driver_id=p_driver and work_date=driver_work_private.work_date();
  if v_initial is null then return false; end if;
  select id into v_catalog from driver_work_private.adjacency_catalogs where origin=v_initial and active;
  if v_catalog is null then return false; end if;
  return p_origin=v_initial or exists(select 1 from driver_work_private.adjacency_members
    where catalog_id=v_catalog and neighbor=p_origin);
end;
$$;
-- Only this own-actor wrapper is executable by authenticated for the RLS policy.
create function driver_work_private.own_scope_allows(p_origin text)
returns boolean language sql stable security definer set search_path='' as $$
  select driver_work_private.can_receive(auth.uid(),p_origin)
$$;
create policy driver_work_scope_guard on public.trips as restrictive
for select to authenticated using (
  status::text not in ('requested','offered','solicitado')
  or passenger_id=(select auth.uid()) or driver_id=(select auth.uid())
  or (select public.is_admin()) or driver_work_private.own_scope_allows(municipio_origen)
);

create function driver_work_private.context()
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_driver uuid; v_date date:=driver_work_private.work_date(); v_initial text;
  v_active text; v_coverage text; v_choice jsonb; v_enabled boolean:=driver_work_private.enabled();
begin
  v_driver:=driver_work_private.require_driver();
  select coalesce(municipio_activo,municipio_base) into v_active from public.drivers where id=v_driver;
  select initial_municipality into v_initial from driver_work_private.work_days where driver_id=v_driver and work_date=v_date;
  select coverage into v_coverage from driver_work_private.preferences where driver_id=v_driver;
  select jsonb_build_object('tripId',c.trip_id,'afterTrip',c.after_trip) into v_choice
    from driver_work_private.trip_choices c join public.trips t on t.id=c.trip_id
    where c.driver_id=v_driver and t.driver_id=v_driver
      and t.status::text in ('accepted','arrived','in_progress','aceptado','en_curso')
    order by c.chosen_at desc limit 1;
  return jsonb_build_object('enabled',v_enabled,'workDate',v_date,'initialMunicipality',v_initial,
    'activeMunicipality',v_active,'coverage',coalesce(v_coverage,'islandwide'),
    'neighborsReady',v_initial is not null and exists(select 1 from driver_work_private.adjacency_catalogs where origin=v_initial and active),
    'activeTripPreference',case when v_enabled then v_choice else null end);
end;
$$;
create function driver_work_private.set_coverage(p_coverage text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_driver uuid; v_initial text;
begin
  v_driver:=driver_work_private.require_driver();
  perform 1 from public.drivers where id=v_driver for update;
  if not driver_work_private.enabled() then raise exception 'Cobertura aún no activa' using errcode='55000'; end if;
  if p_coverage is null or p_coverage not in ('active','neighbors','islandwide') then
    raise exception 'Cobertura inválida' using errcode='22023';
  end if;
  if p_coverage='neighbors' then
    select initial_municipality into v_initial from driver_work_private.work_days
      where driver_id=v_driver and work_date=driver_work_private.work_date();
    if v_initial is null or not exists(select 1 from driver_work_private.adjacency_catalogs where origin=v_initial and active) then
      raise exception 'Inicia el primer viaje de la jornada y requiere catálogo de limítrofes aprobado' using errcode='22023';
    end if;
  end if;
  insert into driver_work_private.preferences(driver_id,coverage) values(v_driver,p_coverage)
    on conflict(driver_id) do update set coverage=excluded.coverage,changed_at=clock_timestamp();
  return driver_work_private.context();
end;
$$;

create function driver_work_private.accept_with_preferences(p_trip_id uuid,p_after_trip text)
returns setof public.openride_trip_result language plpgsql volatile security definer set search_path='' as $$
declare v_driver uuid; v_trip public.trips; v_previous driver_work_private.trip_choices;
begin
  v_driver:=driver_work_private.require_driver();
  if not driver_work_private.enabled() then raise exception 'Preferencias aún no activas' using errcode='55000'; end if;
  if p_after_trip is null or p_after_trip not in ('return','stay') then
    raise exception 'Elige regresar o quedarte antes de aceptar' using errcode='22023';
  end if;
  -- Follow existing accept's trip -> driver lock order; failed validation rolls back choice.
  select * into v_trip from public.trips where id=p_trip_id for update;
  if not found then raise exception 'Viaje no disponible' using errcode='42501'; end if;
  perform 1 from public.drivers where id=v_driver for update;
  select * into v_previous from driver_work_private.trip_choices where trip_id=p_trip_id;
  if found then
    if v_previous.driver_id<>v_driver or v_previous.after_trip<>p_after_trip then
      raise exception 'La elección original no puede cambiarse después de aceptar' using errcode='42501';
    end if;
    if v_trip.driver_id=v_driver and v_trip.status::text in ('accepted','arrived','in_progress','aceptado','en_curso') then
      return query select t.id,t.status,t.passenger_id,t.driver_id,t.pickup_address,t.pickup_lat,t.pickup_lng,
        t.dropoff_address,t.dropoff_lat,t.dropoff_lng,t.fare_estimate,t.fare_final,t.distance_km,
        t.requested_at,t.accepted_at,t.started_at,t.completed_at,t.municipio,t.allow_cross_municipio,t.municipio_origen,
        t.municipio_destino,t.arrived_at,t.cancelled_at,t.cancelled_by,t.cancel_reason,t.payment_status
        from public.trips t where t.id=p_trip_id;
      return;
    end if;
    raise exception 'El viaje ya no está activo' using errcode='42501';
  end if;
  if v_trip.status::text not in ('requested','offered','solicitado') or v_trip.driver_id is not null
    or not driver_work_private.can_receive(v_driver,v_trip.municipio_origen) then
    raise exception 'El viaje no pertenece a la cobertura seleccionada' using errcode='42501';
  end if;
  insert into driver_work_private.trip_choices(trip_id,driver_id,after_trip,accepted_work_date)
    values(p_trip_id,v_driver,p_after_trip,driver_work_private.work_date());
  -- Keep actual approval, availability, uniqueness, GPS and PIN enforcement intact.
  return query select * from public.accept_trip(p_trip_id);
end;
$$;

create function driver_work_private.guard_trip()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_old_status text; v_initial text; v_target text; v_choice driver_work_private.trip_choices; v_date date;
begin
  if not driver_work_private.enabled() then return new; end if;
  if tg_op='UPDATE' then v_old_status:=old.status::text; end if;
  if new.status::text in ('accepted','aceptado') and
    (tg_op='INSERT' or v_old_status is distinct from new.status::text or old.driver_id is distinct from new.driver_id) then
    if new.driver_id is null or new.driver_id is distinct from auth.uid() then
      raise exception 'Aceptación requiere al conductor autenticado' using errcode='42501';
    end if;
    perform 1 from public.drivers where id=new.driver_id for update;
    if not driver_work_private.can_receive(new.driver_id,new.municipio_origen)
      or not exists(select 1 from driver_work_private.trip_choices c where c.trip_id=new.id and c.driver_id=new.driver_id) then
      raise exception 'Confirma cobertura y elección al aceptar' using errcode='42501';
    end if;
  end if;
  if new.status::text in ('in_progress','en_curso') and v_old_status is distinct from new.status::text then
    perform 1 from public.drivers where id=new.driver_id for update;
    if new.municipio_origen is null or not exists(select 1 from public.municipios where nombre=new.municipio_origen) then
      raise exception 'El inicio requiere municipio de origen válido' using errcode='22023';
    end if;
    v_date:=driver_work_private.work_date();
    insert into driver_work_private.work_days(driver_id,work_date,initial_municipality,first_started_trip)
      values(new.driver_id,v_date,new.municipio_origen,new.id) on conflict(driver_id,work_date) do nothing;
    update driver_work_private.trip_choices set started_work_date=v_date where trip_id=new.id and driver_id=new.driver_id;
  end if;
  if new.status::text in ('completed','completado') and v_old_status is distinct from new.status::text then
    select * into v_choice from driver_work_private.trip_choices where trip_id=new.id and driver_id=new.driver_id;
    if found then
      select initial_municipality into v_initial from driver_work_private.work_days
        where driver_id=new.driver_id and work_date=v_choice.started_work_date;
      v_target:=case when v_choice.after_trip='return' then v_initial else new.municipio_destino end;
      if v_target is null or not exists(select 1 from public.municipios where nombre=v_target) then
        raise exception 'Falta municipio válido para aplicar la elección' using errcode='22023';
      end if;
      update public.drivers set municipio_activo=v_target,municipios_activos=array[v_target]::text[],updated_at=clock_timestamp()
        where id=new.driver_id;
    end if;
  end if;
  return new;
end;
$$;
create trigger driver_work_guard before insert or update of status,driver_id on public.trips
for each row execute function driver_work_private.guard_trip();

-- Public Data API wrappers are INVOKER; privileged implementations are private,
-- own-actor authenticated and grant no access to underlying tables.
create function public.get_driver_work_context()
returns jsonb language sql volatile security invoker set search_path='' as $$
  select driver_work_private.context()
$$;
create function public.set_driver_work_coverage(p_coverage text)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select driver_work_private.set_coverage(p_coverage)
$$;
create function public.accept_trip_with_preferences(p_trip_id uuid,p_after_trip text)
returns setof public.openride_trip_result language sql volatile security invoker set search_path='' as $$
  select * from driver_work_private.accept_with_preferences(p_trip_id,p_after_trip)
$$;
revoke all on all functions in schema driver_work_private from public,anon,authenticated;
grant execute on function driver_work_private.context(),driver_work_private.set_coverage(text),
  driver_work_private.accept_with_preferences(uuid,text),driver_work_private.own_scope_allows(text) to authenticated;
revoke all on function public.get_driver_work_context(),public.set_driver_work_coverage(text),
  public.accept_trip_with_preferences(uuid,text) from public,anon,authenticated;
grant execute on function public.get_driver_work_context(),public.set_driver_work_coverage(text),
  public.accept_trip_with_preferences(uuid,text) to authenticated;

commit;
