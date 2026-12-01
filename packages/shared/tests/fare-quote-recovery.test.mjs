import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,defer} from './fixtures/input-map-harness.mjs';
const A={address:'Origen',latitude:18.45,longitude:-66.1},B={address:'Destino',latitude:18.44,longitude:-66.09};
const quote=id=>({id,serverTime:'2020-01-01T00:00:00.000Z',expiresAt:'2020-01-01T00:02:00.000Z'});
async function setup(fetcher=async()=>quote('Q1')){const h=createHarness('../../src/hooks/useFareQuote.ts',{'../lib/quoteClient':{quotesRequired:()=>true,fetchFareQuote:fetcher}},{exportName:'useFareQuote',args:true});h.render(['A',A,B,true]);h.flush();await h.settle();await h.settle();return h;}
test('la vigencia local usa TTL del servidor aunque los relojes civiles difieran',async()=>{const h=await setup();assert.equal(h.result.quote.id,'Q1');assert.equal(h.result.quoteValidUntil,h.now()+120000);await h.advance(120000);assert.equal(h.result.quote,null);assert.match(h.result.message,/venció/);});
test('vencimiento definitivo puede invalidar la cotización original mientras se recupera inactiva',async()=>{const h=await setup();h.render(['A',A,B,false]);h.flush();h.result.invalidate('Q1');h.flush();h.render(['A',A,B,true]);assert.equal(h.result.quote,null);});
test('invalidar un ID viejo no elimina una cotización nueva',async()=>{let n=0;const h=await setup(async()=>quote('Q'+ ++n));h.result.retry();h.flush();await h.settle();await h.settle();assert.equal(h.result.quote.id,'Q2');h.result.invalidate('Q1');h.flush();assert.equal(h.result.quote.id,'Q2');});
test('respuestas tardías de la cuenta anterior no reemplazan la actual',async()=>{const old=defer();let n=0;const h=await setup(()=>++n===1?old.promise:Promise.resolve(quote('Q2')));h.render(['B',A,B,true]);h.flush();await h.settle();await h.settle();old.resolve(quote('Q1'));await h.settle();assert.equal(h.result.quote.id,'Q2');});
