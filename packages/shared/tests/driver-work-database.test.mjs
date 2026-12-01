// ONLY a disposable local PostgreSQL, Unix socket and TCP disabled. Never remote.
import assert from 'node:assert/strict';
import { after,before,beforeEach,test } from 'node:test';
import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync,spawn } from 'node:child_process';
const dir=mkdtempSync(join(tmpdir(),'driver-work-pg-'));
const env={PATH:process.env.PATH,HOME:dir,LC_ALL:'C'};
const args=['-X','-q','-A','-t','-h',dir,'-p','55441','-U','driver_test_owner','-d','postgres','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'];
const D='00000000-0000-0000-0000-000000000001',D2='00000000-0000-0000-0000-000000000002',
  P='00000000-0000-0000-0000-000000000003',T='00000000-0000-0000-0000-000000000011',T2='00000000-0000-0000-0000-000000000012';
let running=false;
function run(cmd,argv,input=''){const r=spawnSync(cmd,argv,{env,input,encoding:'utf8',timeout:30000});if(r.error||r.status!==0)throw Error(`${cmd}: ${r.error??r.stderr}`);return r.stdout.trim();}
const sql=q=>run('psql',args,q);
const auth=(user,q)=>`set request.jwt.claims='${JSON.stringify({sub:user,session_id:'driver-test-session'})}';set role authenticated;\n${q}`;
const as=(user,q)=>sql(auth(user,q));
const deny=(user,q,code='42501')=>assert.throws(()=>as(user,q),new RegExp(code));
const migration=name=>readFileSync(new URL(`../../../supabase/migrations/${name}`,import.meta.url),'utf8');
const on=()=>sql('update driver_work_private.rollout set enabled=true');
const context=()=>JSON.parse(as(D,'select public.get_driver_work_context()'));
const accept=(id=T,choice='return',user=D)=>as(user,`select id from public.accept_trip_with_preferences('${id}','${choice}')`);
const start=(id=T)=>as(D,`select id from public.start_trip('${id}','1234')`);
const complete=(id=T)=>as(D,`select id from public.complete_trip('${id}')`);
const trip=(id=T,origin='Ponce',destination='Mayagüez')=>sql(`insert into public.trips(id,passenger_id,status,municipio_origen,municipio_destino)
  values('${id}','${P}','requested','${origin}','${destination}')`);
function approveNeighbors(){sql(`insert into driver_work_private.adjacency_catalogs(id,origin,source,reviewed_by,reviewed_at,active)
 values('00000000-0000-0000-0000-000000000021','Ponce','Synthetic LOCAL test catalog','${P}',clock_timestamp(),true);
 insert into driver_work_private.adjacency_members values('00000000-0000-0000-0000-000000000021','Ponce','Juana Díaz')`);}
function concurrent(q){return new Promise(resolve=>{const p=spawn('psql',args,{env,stdio:['pipe','pipe','pipe']});let out='',err='';p.stdout.on('data',x=>out+=x);p.stderr.on('data',x=>err+=x);p.on('error',e=>resolve({code:-1,err:String(e)}));p.on('close',code=>resolve({code,out,err}));p.stdin.end(q);});}
before(()=>{
 run('initdb',['-D',join(dir,'data'),'-U','driver_test_owner','-A','trust','--no-locale']);
 run('pg_ctl',['-D',join(dir,'data'),'-l',join(dir,'log'),'-o',`-k ${dir} -h '' -p 55441 -c wal_level=logical -c max_connections=12`,'-w','start']);running=true;
 sql(readFileSync(new URL('./fixtures/gps-baseline.sql',import.meta.url),'utf8'));
 sql('alter table public.drivers add column municipio_activo text,add column municipios_activos text[]');
 const history=migration('20260920120000_openride_adoption_layer_a1.sql');
 sql(history.match(/create type public\.openride_trip_result as \([\s\S]*?\n    \);/)[0]);
 sql(history.match(/create unique index if not exists trips_one_openride_active_per_driver[\s\S]*?;/)[0]);
 for(const name of ['accept_trip','start_trip','complete_trip','cancel_trip'])sql(history.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`))[0]);
 sql(`revoke all on function public.accept_trip(uuid),public.start_trip(uuid,text),public.complete_trip(uuid),public.cancel_trip(uuid,text) from public;
 grant execute on function public.accept_trip(uuid),public.start_trip(uuid,text),public.complete_trip(uuid),public.cancel_trip(uuid,text) to authenticated`);
 sql(migration('20261108020000_driver_foreground_presence.sql'));sql(migration('20261108021000_driver_gps_rollout.sql'));
 sql(readFileSync(new URL('../../../docs/driver-logistics-drafts/001_driver_work_preferences.sql',import.meta.url),'utf8'));
});
after(()=>{if(running)run('pg_ctl',['-D',join(dir,'data'),'-m','immediate','-w','stop']);rmSync(dir,{recursive:true,force:true});});
beforeEach(()=>{sql(`truncate driver_work_private.trip_choices,driver_work_private.work_days,driver_work_private.preferences,
 driver_work_private.adjacency_members,driver_work_private.adjacency_catalogs,public.trips,public.driver_presence_sessions,
 public.driver_presence_control,public.driver_gps_cohorts,public.drivers,public.profiles,public.municipios cascade;
 update driver_work_private.rollout set enabled=false;update public.driver_gps_rollout set enforce_fresh_gps=false;
 insert into public.profiles values('${D}','conductor'),('${D2}','conductor'),('${P}','pasajero');
 insert into public.municipios values('Ponce'),('Mayagüez'),('Juana Díaz');
 insert into public.drivers(id,approval_status,status,status_kind,is_online,municipio_base,municipio_activo,municipios_activos)
 values('${D}','approved','aprobado','online',true,'Ponce','Ponce',array['Ponce']),('${D2}','approved','aprobado','online',true,'Ponce','Ponce',array['Ponce'])`);});

test('rollout OFF conserva legacy y no activa ni siembra limítrofes',()=>{trip();assert.equal(context().enabled,false);assert.equal(context().neighborsReady,false);assert.equal(as(D,'select count(*) from public.trips'),'1');as(D,`select id from public.accept_trip('${T}')`);assert.equal(sql('select count(*) from driver_work_private.trip_choices'),'0');});
test('cobertura municipio activo restringe lectura sin quitar acceso al pasajero',()=>{on();trip();trip(T2,'Mayagüez','Ponce');as(D,"select public.set_driver_work_coverage('active')");assert.equal(as(D,'select count(*) from public.trips'),'1');assert.equal(as(P,'select count(*) from public.trips'),'2');assert.equal(as(D2,'select count(*) from public.trips'),'2');deny(D,`select id from public.accept_trip_with_preferences('${T2}','stay')`);});
test('aceptación legacy/directa no salta elección ni cobertura al estar activa',()=>{on();trip();deny(D,`select id from public.accept_trip('${T}')`);
  // The baseline RLS already blocks authenticated direct writes. Also test the
  // trigger through a privileged legacy writer carrying the actor's JWT.
  assert.equal(as(D,`update public.trips set driver_id='${D}',status='accepted' where id='${T}' returning id`),'');
  assert.throws(()=>sql(`set request.jwt.claims='${JSON.stringify({sub:D})}';update public.trips set driver_id='${D}',status='accepted' where id='${T}'`),/42501/);
  assert.equal(sql(`select status from public.trips where id='${T}'`),'requested');assert.equal(accept(),T);assert.equal(context().activeTripPreference.tripId,T);assert.equal(accept(),T);deny(D,`select id from public.accept_trip_with_preferences('${T}','stay')`);});
test('limítrofes necesita primer viaje iniciado y catálogo aprobado; cancelar aceptado no ancla',()=>{on();trip();accept();assert.equal(context().initialMunicipality,null);deny(D,"select public.set_driver_work_coverage('neighbors')",'22023');as(D,`select id from public.cancel_trip('${T}',null)`);assert.equal(context().initialMunicipality,null);trip(T2);accept(T2);start(T2);assert.equal(context().initialMunicipality,'Ponce');deny(D,"select public.set_driver_work_coverage('neighbors')",'22023');approveNeighbors();as(D,"select public.set_driver_work_coverage('neighbors')");assert.equal(context().neighborsReady,true);});
test('catálogo revisado filtra origen y vecinos exactos, sin radio aproximado',()=>{on();trip();accept();start();complete();approveNeighbors();as(D,"select public.set_driver_work_coverage('neighbors')");trip(T2,'Juana Díaz','Ponce');const third='00000000-0000-0000-0000-000000000013';trip(third,'Mayagüez','Ponce');assert.equal(as(D,"select count(*) from public.trips where status='requested'"),'1');deny(D,`select id from public.accept_trip_with_preferences('${third}','return')`);assert.equal(accept(T2),T2);});
test('inicio fija municipio de jornada inmutable y completion aplica regreso o permanencia',()=>{on();trip();accept();start();complete();assert.equal(sql(`select municipio_activo from public.drivers where id='${D}'`),'Ponce');trip(T2,'Mayagüez','Juana Díaz');accept(T2,'stay');start(T2);assert.equal(context().initialMunicipality,'Ponce');complete(T2);assert.equal(sql(`select municipio_activo from public.drivers where id='${D}'`),'Juana Díaz');assert.equal(sql('select count(*) from driver_work_private.work_days'),'1');assert.equal(sql('select count(*) from public.trips'),'2');});
test('fecha usa Puerto Rico y nueva jornada con vecinos exige cambiar cobertura para primer viaje',()=>{on();trip();accept();start();complete();approveNeighbors();as(D,"select public.set_driver_work_coverage('neighbors')");assert.equal(context().workDate,sql("select (clock_timestamp() at time zone 'America/Puerto_Rico')::date"));sql('update driver_work_private.work_days set work_date=work_date-1');trip(T2);assert.equal(context().initialMunicipality,null);assert.equal(as(D,"select count(*) from public.trips where status='requested'"),'0');as(D,"select public.set_driver_work_coverage('islandwide')");assert.equal(accept(T2),T2);});
test('tablas privadas y RPC impiden pasajero/anon y claims ajenos',()=>{on();deny(P,'select public.get_driver_work_context()');deny(P,"select public.set_driver_work_coverage('islandwide')");assert.throws(()=>sql('set role anon;select public.get_driver_work_context()'),/42501/);for(const table of ['rollout','preferences','work_days','adjacency_catalogs','adjacency_members','trip_choices'])deny(D,`select * from driver_work_private.${table}`);assert.equal(sql("select count(*) from pg_publication_tables where schemaname='driver_work_private'"),'0');sql(`update public.drivers set approval_status='suspended',is_online=false where id='${D}'`);deny(D,'select public.get_driver_work_context()');});
test('GPS/PIN originales siguen bloqueando sin reservar una elección inválida',()=>{on();trip();sql('update public.driver_gps_rollout set enforce_fresh_gps=true');deny(D,`select id from public.accept_trip_with_preferences('${T}','return')`);assert.equal(sql('select count(*) from driver_work_private.trip_choices'),'0');sql('update public.driver_gps_rollout set enforce_fresh_gps=false');accept();deny(D,`select id from public.start_trip('${T}','0000')`);assert.equal(context().initialMunicipality,null);start();});
test('aceptación concurrente conserva un solo viaje activo y elección atómica',async()=>{on();trip();trip(T2);const r=await Promise.all([T,T2].map(id=>concurrent(auth(D,`select id from public.accept_trip_with_preferences('${id}','return')`))));assert.equal(r.filter(x=>x.code===0).length,1);assert.equal(sql(`select count(*) from public.trips where driver_id='${D}' and status='accepted'`),'1');assert.equal(sql('select count(*) from driver_work_private.trip_choices'),'1');});
test('rollback OFF conserva decisiones y jornadas sin volver a aplicar municipios',()=>{on();trip();accept();start();sql('update driver_work_private.rollout set enabled=false');complete();assert.equal(sql('select count(*) from driver_work_private.trip_choices'),'1');assert.equal(sql('select count(*) from driver_work_private.work_days'),'1');assert.equal(context().enabled,false);assert.equal(context().activeTripPreference,null);});
test('isla permite cualquier municipio y nunca modifica importe ni estado de pago',()=>{on();trip(T,'Mayagüez','Ponce');accept(T,'stay');start();complete();assert.equal(sql(`select fare_estimate is null and fare_final is null and payment_status is null from public.trips where id='${T}'`),'t');});
