// ONLY a disposable local PostgreSQL, Unix socket and TCP disabled. Never remote.
import assert from 'node:assert/strict';
import { after,before,beforeEach,test } from 'node:test';
import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir=mkdtempSync(join(tmpdir(),'trip-chat-pg-'));
const env={PATH:`${process.env.PATH}:/usr/lib/postgresql/16/bin`,HOME:dir,LC_ALL:'C'};
const args=['-X','-q','-A','-t','-h',dir,'-p','55461','-U','chat_test_owner','-d','postgres','-v','ON_ERROR_STOP=1'];
const D='00000000-0000-0000-0000-000000000001',D2='00000000-0000-0000-0000-000000000002',
  P='00000000-0000-0000-0000-000000000003',X='00000000-0000-0000-0000-000000000004',
  T='00000000-0000-0000-0000-000000000011';
let running=false;
function run(cmd,argv,input=''){const r=spawnSync(cmd,argv,{env,input,encoding:'utf8',timeout:30000});if(r.error||r.status!==0)throw Error(`${cmd}: ${r.error??r.stderr}`);return r.stdout.trim();}
const sql=q=>run('psql',args,q);
const as=(user,q)=>sql(`set request.jwt.claims='${JSON.stringify({sub:user})}';set role authenticated;\n${q}`);
const deny=(user,q,code='42501|row-level security|permission denied')=>assert.throws(()=>as(user,q),new RegExp(code));
const send=(user,body='Voy llegando',trip=T)=>as(user,`insert into public.trip_messages(trip_id,sender_id,body) values('${trip}','${user}',$$${body}$$) returning body`);
const setStatus=status=>sql(`update public.trips set status='${status}' where id='${T}'`);

before(()=>{
  run('initdb',['-D',join(dir,'data'),'-U','chat_test_owner','-A','trust','--no-locale']);
  run('pg_ctl',['-D',join(dir,'data'),'-l',join(dir,'log'),'-o',`-k ${dir} -h '' -p 55461 -c wal_level=logical`,'-w','start']);running=true;
  sql(readFileSync(new URL('./fixtures/gps-baseline.sql',import.meta.url),'utf8'));
  // Minimal stand-in for Supabase's auth.users, referenced by the migration.
  sql('create table auth.users (id uuid primary key); grant usage on schema auth to authenticated;');
  sql(readFileSync(new URL('../../../supabase/migrations/20261208120000_add_trip_chat_messages.sql',import.meta.url),'utf8'));
});
after(()=>{if(running)run('pg_ctl',['-D',join(dir,'data'),'-m','immediate','-w','stop']);rmSync(dir,{recursive:true,force:true});});
beforeEach(()=>{sql(`truncate public.trip_messages,public.trips,public.drivers,public.profiles,auth.users cascade;
  insert into auth.users values('${D}'),('${D2}'),('${P}'),('${X}');
  insert into public.profiles values('${D}','conductor'),('${D2}','conductor'),('${P}','pasajero'),('${X}','pasajero');
  insert into public.drivers(id,approval_status,status,status_kind,is_online) values('${D}','approved','aprobado','on_trip',true),('${D2}','approved','aprobado','online',true);
  insert into public.trips(id,passenger_id,driver_id,status) values('${T}','${P}','${D}','accepted');`);});

test('pasajero y conductor del viaje se escriben y se leen',()=>{
  assert.equal(send(P,'  Estoy en la entrada  '),'Estoy en la entrada');
  assert.equal(send(D,'Llego en 3 minutos'),'Llego en 3 minutos');
  assert.equal(as(P,'select count(*) from public.trip_messages'),'2');
  assert.equal(as(D,'select count(*) from public.trip_messages'),'2');
});

test('terceros no leen ni escriben en el chat ajeno',()=>{
  send(P);
  assert.equal(as(X,'select count(*) from public.trip_messages'),'0');
  assert.equal(as(D2,'select count(*) from public.trip_messages'),'0');
  deny(X,`insert into public.trip_messages(trip_id,sender_id,body) values('${T}','${X}','hola')`);
  deny(D2,`insert into public.trip_messages(trip_id,sender_id,body) values('${T}','${D2}','hola')`);
});

test('nadie puede hacerse pasar por el otro participante',()=>{
  deny(P,`insert into public.trip_messages(trip_id,sender_id,body) values('${T}','${D}','soy el conductor')`);
});

test('el chat solo abre con conductor asignado y viaje activo',()=>{
  for(const status of ['arrived','in_progress']){setStatus(status);send(P);}
  for(const status of ['requested','completed','cancelled']){setStatus(status);deny(P,`insert into public.trip_messages(trip_id,sender_id,body) values('${T}','${P}','hola')`);}
  setStatus('completed');
  assert.equal(as(P,'select count(*) from public.trip_messages'),'2','el historial sigue visible al terminar');
});

test('mensajes vacíos o de más de 500 caracteres se rechazan',()=>{
  assert.throws(()=>send(P,'   '),/trip_messages_body_length/);
  assert.throws(()=>send(P,'a'.repeat(501)),/trip_messages_body_length/);
  assert.equal(send(P,'a'.repeat(500)).length,500);
});

test('los mensajes no se editan ni se borran y la hora la pone el servidor',()=>{
  send(P);
  deny(P,"update public.trip_messages set body='cambiado'");
  deny(P,'delete from public.trip_messages');
  as(P,`insert into public.trip_messages(trip_id,sender_id,body,created_at) values('${T}','${P}','viejo','2000-01-01')`);
  assert.equal(sql("select count(*) from public.trip_messages where created_at < '2020-01-01'"),'0');
});

test('anon no tiene acceso y la tabla entra en Realtime',()=>{
  assert.throws(()=>sql('set role anon; select count(*) from public.trip_messages'),/permission denied/);
  assert.equal(sql("select count(*) from pg_publication_tables where pubname='supabase_realtime' and tablename='trip_messages'"),'1');
});
