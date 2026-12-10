import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const transpile=url=>ts.transpileModule(readFileSync(url,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const decision={};vm.runInNewContext(transpile(new URL('../lib/driver-work-decision.ts',import.meta.url)),{exports:decision});
const code=transpile(new URL('../hooks/useDriverHome.ts',import.meta.url));
const deferred=()=>{let resolve;return{promise:new Promise(r=>resolve=r),resolve};};
const trip=(driver='A',status='accepted')=>({id:`trip-${driver}`,driver_id:driver,passenger_id:'P',status,municipio_origen:'San Juan',municipio_destino:'Carolina'});
const context={enabled:true,workDate:'2026-12-01',initialMunicipality:'San Juan',activeMunicipality:'San Juan',coverage:'active',neighborsReady:true,activeTripPreference:null};
function harness({active=null,work={data:context,error:null,available:true},overrides={},online=true}={}){
  let id='A',backend=active,index=0,dirty=false;const slots=[],effects=[],calls={legacy:0,configured:0,status:0,cancel:0,vehicle:0};
  const equal=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
  const react={useState(initial){const i=index++;if(!slots[i])slots[i]={value:typeof initial==='function'?initial():initial};return[slots[i].value,v=>{slots[i].value=typeof v==='function'?v(slots[i].value):v;dirty=true;}];},
    useRef(initial){const i=index++;return slots[i]??(slots[i]={current:initial});},
    useMemo(fn,deps){const i=index++;if(!slots[i]||!equal(slots[i].deps,deps))slots[i]={deps,value:fn()};return slots[i].value;},
    useCallback(fn,deps){return react.useMemo(()=>fn,deps);},
    useEffect(fn,deps){const i=index++;if(!slots[i]||!equal(slots[i].deps,deps)){const previous=slots[i];slots[i]={deps};effects.push(()=>{previous?.cleanup?.();slots[i].cleanup=fn();});}}};
  const service={getDriverSetup:async driver=>({data:{driver:{id:driver,municipio_base:'Ponce',municipio_activo:'San Juan'},vehicle:{id:'v'}},error:null}),
    getDriverActiveTrip:async()=>({data:backend,error:null}),getOpenTrips:async()=>({data:[trip(null,'requested')],error:null}),
    getMunicipalities:async()=>({data:[],error:null}),getReceivedRatingAverage:async()=>({data:5,error:null}),
    getTripParticipantDetails:async()=>({data:{passenger_name:'Test'},error:null}),isLikelySessionError:()=>false,
     getDriverServiceCoverage:async()=>({data:{coverageMode:'municipality',activeMunicipality:'Ponce',enforcementEnabled:false,geographyReady:false,neighborsReady:false,canChange:false},error:null}),
     setDriverServiceCoverage:async mode=>({data:mode,error:null}),
    subscribeToTrips:()=>()=>{},subscribeToOpenTrips:()=>()=>{},
    acceptTrip:async(_,driver)=>{calls.legacy++;backend=trip(driver);return{data:backend,error:null};},
    updateTripStatus:async(_,driver,status)=>{calls.status++;backend=trip(driver,status);return{data:backend,error:null};},
    cancelTrip:async()=>{calls.cancel++;backend=null;return{data:null,error:null};},
    saveDriverSetup:async()=>{calls.vehicle++;return{data:{driver:{id,municipio_base:'Ponce'},vehicle:{id:'new'}},error:null};},
    setDriverActiveMunicipality:async()=>({data:{},error:null})};
  const preferences={getDriverWorkContext:async()=>work,setDriverWorkCoverage:async coverage=>({data:{...context,coverage},error:null,available:true}),
    acceptTripWithPreferences:async(_,choice,driver)=>{calls.configured++;backend=trip(driver);work={data:{...context,activeTripPreference:{tripId:backend.id,afterTrip:choice}},error:null,available:true};return{data:backend,error:null};}};
  Object.assign(service,overrides.service);Object.assign(preferences,overrides.preferences);
  const presence={online,snapshot:{location:null},toggle:async()=>{},setTripActive:value=>{calls.tripActive=value;}};
  const exports={};vm.runInNewContext(code,{exports,console,Symbol,require:name=>{
    if(name==='react')return react;
    if(name.includes('DriverPresenceContext'))return{useDriverPresence:()=>presence};
    if(name.endsWith('/rideService'))return service;
    if(name.endsWith('/municipality'))return{sortTripsForDriver:v=>v,orderMunicipalitiesForDriver:v=>v,isTripInActiveMunicipality:()=>true,municipalityAfterDecision:(value,base,destination)=>value==='return'?base:destination};
    if(name.endsWith('/driverWorkPreferences'))return preferences;
    if(name.endsWith('/driver-work-decision'))return decision;
    throw Error('Unexpected import '+name);
  }});
  const h={home:null,calls,service,preferences,presence,setBackend:value=>{backend=value;},render(){index=0;dirty=false;h.home=exports.useDriverHome(id,()=>{});while(effects.length)effects.shift()();return h.home;},
    async flush(){for(let n=0;n<15;n++){await Promise.resolve();if(dirty)h.render();}},async actor(value){id=value;h.render();await h.flush();}};
  h.render();return h;
}
test('choosing a preference does not accept until explicit final confirmation',async()=>{const h=harness();await h.flush();await h.home.accept(trip(null,'requested'));await h.flush();assert.equal(h.calls.configured,0);h.home.chooseAfterTrip('stay');await h.flush();assert.equal(h.calls.configured,0);await h.home.confirmAcceptance();await h.flush();assert.equal(h.calls.configured,1);assert.equal(h.home.activeTrip.driver_id,'A');});
test('missing capability retains legacy acceptance only',async()=>{const h=harness({work:{data:null,error:null,available:false}});await h.flush();await h.home.accept(trip(null,'requested'));await h.flush();assert.equal(h.calls.legacy,1);assert.equal(h.calls.configured,0);});
test('network error checking capability blocks legacy fallback',async()=>{const h=harness({work:{data:null,error:'offline',available:true}});await h.flush();await h.home.accept(trip(null,'requested'));assert.equal(h.calls.legacy,0);assert.equal(h.calls.configured,0);});
test('two final confirmation calls share a synchronous mutation lock',async()=>{const d=deferred();let calls=0;const h=harness({overrides:{preferences:{acceptTripWithPreferences:async()=>{calls++;return d.promise;}}}});await h.flush();await h.home.accept(trip(null,'requested'));await h.flush();h.home.chooseAfterTrip('return');await h.flush();const first=h.home.confirmAcceptance();await h.home.confirmAcceptance();assert.equal(calls,1);d.resolve({data:trip(),error:null});await first;});
test('late status response from A cannot populate completion in B',async()=>{const d=deferred();const h=harness({active:trip(),overrides:{service:{updateTripStatus:()=>d.promise}}});await h.flush();const pending=h.home.updateStatus('completed');h.setBackend(trip('B'));await h.actor('B');d.resolve({data:trip('A','completed'),error:null});assert.equal(await pending,false);await h.flush();assert.equal(h.home.activeTrip.driver_id,'B');assert.equal(h.home.completion,null);assert.equal(h.home.decision,null);});
test('late cancellation from A cannot clear the active trip of B',async()=>{const d=deferred();const h=harness({active:trip(),overrides:{service:{cancelTrip:()=>d.promise}}});await h.flush();const pending=h.home.cancel();h.setBackend(trip('B'));await h.actor('B');d.resolve({data:null,error:null});await pending;await h.flush();assert.equal(h.home.activeTrip.driver_id,'B');});
test('a read started before a status change cannot restore the older status',async()=>{const d=deferred(),h=harness({active:trip()});await h.flush();let calls=0;h.service.getDriverActiveTrip=async()=>++calls===1?d.promise:{data:trip('A','in_progress'),error:null};const stale=h.home.retry();await h.home.updateStatus('in_progress','1234');d.resolve({data:trip(),error:null});await stale;await h.flush();assert.equal(h.home.activeTrip.status,'in_progress');});
test('status and cancellation mutations cannot run concurrently',async()=>{const d=deferred();let calls=0;const h=harness({active:trip(),overrides:{service:{updateTripStatus:async()=>{calls++;return d.promise;}}}});await h.flush();const pending=h.home.updateStatus('in_progress','1234');await h.home.cancel();assert.equal(h.calls.cancel,0);assert.equal(calls,1);d.resolve({data:trip('A','in_progress'),error:null});await pending;});
test('a late vehicle save cannot replace setup of another account',async()=>{const d=deferred();const h=harness({overrides:{service:{saveDriverSetup:()=>d.promise}}});await h.flush();const pending=h.home.saveVehicle();await h.actor('B');d.resolve({data:{driver:{id:'A'},vehicle:{id:'old'}},error:null});await pending;await h.flush();assert.equal(h.home.setup.driver.id,'B');});
test('only a preference bound to this trip suppresses the legacy base prompt',async()=>{for(const matching of [true,false]){const h=harness({active:trip(),work:{data:{...context,activeTripPreference:{tripId:matching?'trip-A':'other-trip',afterTrip:'stay'}},error:null,available:true}});await h.flush();await h.home.updateStatus('completed');await h.flush();assert.equal(!!h.home.decision,!matching);assert.equal(!!h.home.completion,matching);}});
test('a new onSessionExpired callback on every render does not reload in a loop',async()=>{let loads=0;const h=harness({overrides:{service:{getDriverSetup:async driver=>{loads++;return{data:{driver:{id:driver,municipio_base:'Ponce',municipio_activo:'San Juan'},vehicle:{id:'v'}},error:null};}}}});await h.flush();await h.flush();await h.flush();h.render();await h.flush();assert.ok(loads<=2,`getDriverSetup se llamó ${loads} veces`);});
test('GPS keeps flowing (trip service on) only while a trip is underway',async()=>{const h=harness({active:trip('A','accepted')});await h.flush();assert.equal(h.calls.tripActive,true);h.setBackend(trip('A','in_progress'));await h.home.retry();await h.flush();assert.equal(h.calls.tripActive,true);h.setBackend(null);await h.home.retry();await h.flush();assert.equal(h.calls.tripActive,false);});
test('going online while a load is in flight still shows the open requests',async()=>{const d=deferred();let first=true;const h=harness({online:false,overrides:{service:{getDriverSetup:async driver=>{if(first){first=false;await d.promise;}return{data:{driver:{id:driver,municipio_base:'Ponce',municipio_activo:'San Juan'},vehicle:{id:'v'}},error:null};}}}});await h.flush();h.presence.online=true;h.render();await h.flush();d.resolve();await h.flush();await h.flush();assert.equal(h.home.trips.length,1,'la solicitud abierta no apareció');});
test('turning Disponible on loads the open requests right away',async()=>{const h=harness({online:false});await h.flush();assert.equal(h.home.trips.length,0);h.home.toggleOnline?.(true);h.presence.toggle=async()=>{};const p=h.home.toggleOnline(true);h.presence.online=true;h.render();await p;await h.flush();await h.flush();assert.equal(h.home.trips.length,1);});
