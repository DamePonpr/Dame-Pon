import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const code=ts.transpileModule(readFileSync(new URL('../src/lib/driverWorkPreferences.ts',import.meta.url),'utf8'),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function load(response){const exports={},calls=[];vm.runInNewContext(code,{exports,Error,require:name=>{
  assert.equal(name,'./supabase');return{ supabase:{rpc:(name,args)=>{calls.push({name,args});const result=typeof response==='function'?response(name,args):response;
    if(result instanceof Error)throw result;return Object.assign(Promise.resolve(result),{maybeSingle:async()=>result});}}};
}});return{...exports,calls};}
const context={enabled:true,workDate:'2026-12-01',initialMunicipality:'San Juan',activeMunicipality:'Carolina',coverage:'neighbors',neighborsReady:true,activeTripPreference:null};
test('missing RPC alone reports legacy capability unavailable',async()=>{for(const code of ['PGRST202','42883']){const c=load({data:null,error:{code}}),r=await c.getDriverWorkContext();assert.equal(r.available,false);assert.equal(r.error,null);}});
test('authorization and network failures do not become legacy availability',async()=>{for(const response of [{data:null,error:{code:'42501',message:'denied'}},new Error('offline')]){const r=await load(response).getDriverWorkContext();assert.equal(r.available,true);assert.ok(r.error);}});
test('rollout off returns truthful islandwide legacy context',async()=>{const r=await load({data:{enabled:false},error:null}).getDriverWorkContext();assert.equal(r.data.enabled,false);assert.equal(r.data.coverage,'islandwide');});
test('enabled context validates server fields and current trip preference',async()=>{const c=load({data:context,error:null}),r=await c.getDriverWorkContext();assert.equal(r.data.initialMunicipality,'San Juan');assert.equal(c.calls[0].name,'get_driver_work_context');const bad=await load({data:{...context,coverage:'fabricated'},error:null}).getDriverWorkContext();assert.ok(bad.error);});
test('coverage writes only the supported value through authenticated RPC',async()=>{const c=load({data:context,error:null});await c.setDriverWorkCoverage('islandwide');assert.equal(c.calls[0].name,'set_driver_work_coverage');assert.equal(c.calls[0].args.p_coverage,'islandwide');const count=c.calls.length;assert.ok((await c.setDriverWorkCoverage('fake')).error);assert.equal(c.calls.length,count);});
test('acceptance sends explicit choice and validates assigned ownership',async()=>{const trip={id:'trip',driver_id:'driver',status:'accepted'};const c=load({data:trip,error:null});assert.equal((await c.acceptTripWithPreferences('trip','return','driver')).data.id,'trip');assert.equal(c.calls[0].args.p_after_trip,'return');assert.ok((await c.acceptTripWithPreferences('trip','stay','other')).error);assert.ok((await c.acceptTripWithPreferences('trip',null,'driver')).error);});
test('malformed active preference is rejected rather than suppressing legacy completion',async()=>{const r=await load({data:{...context,activeTripPreference:{tripId:'trip',afterTrip:'fake'}},error:null}).getDriverWorkContext();assert.ok(r.error);assert.equal(r.data,null);});
