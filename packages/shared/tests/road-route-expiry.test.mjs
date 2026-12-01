import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from './fixtures/input-map-harness.mjs';
const A={latitude:18.45,longitude:-66.1},B={latitude:18.44,longitude:-66.09};
function setup(){let calls=0;let h;const road={routeKey:(a,b)=>JSON.stringify([a,b]),requestRoadRoute:()=>{},createRouteController:(_fetch,set)=>({select(key,origin,destination){calls++;set({key,status:origin&&destination?'ready':'idle',route:origin&&destination?{origin,destination,calculatedAt:h.now(),distanceMeters:2380,durationSeconds:420,coordinates:[[-66.1,18.45],[-66.09,18.44]]}:null,message:'route'});},cancel(){}})};h=createHarness('../../src/hooks/useRoadRoute.ts',{'../lib/roadRouting':road},{exportName:'useRoadRoute',args:true});h.render(['A',A,B]);h.flush();return {h,calls:()=>calls};}
test('una ruta recién calculada conserva métricas del servicio',()=>{const {h}=setup();assert.equal(h.result.status,'ready');assert.equal(h.result.route.distanceMeters,2380);});
test('el vencimiento ocurre exactamente a cinco minutos y retira la ruta',async()=>{const {h}=setup();await h.advance(299999);assert.equal(h.result.status,'ready');await h.advance(1);assert.equal(h.result.status,'expired');assert.equal(h.result.route,null);});
test('el render compara tiempo real incluso antes del siguiente intervalo',()=>{const {h}=setup();h.setNow(h.now()+300001);h.render();assert.equal(h.result.status,'expired');});
test('editar un extremo elimina inmediatamente la ruta previa antes de efectos',()=>{const {h}=setup();h.render(['A',null,B]);assert.equal(h.result.route,null);h.flush();assert.equal(h.result.status,'idle');});
test('cambiar de actor no presenta la ruta de la sesión anterior',()=>{const {h}=setup();h.render(['B',A,B]);assert.equal(h.result.status,'loading');assert.equal(h.result.route,null);h.flush();assert.equal(h.result.status,'ready');});
test('reintentar sustituye la ruta vencida por una nueva del controlador',async()=>{const {h,calls}=setup();await h.advance(300000);h.result.retry();h.flush();assert.equal(calls(),2);assert.equal(h.result.status,'ready');assert.equal(h.result.route.calculatedAt,h.now());h.unmount();});
