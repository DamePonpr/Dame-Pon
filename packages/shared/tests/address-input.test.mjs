import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,nodes,defer,colors} from './fixtures/input-map-harness.mjs';
const A={address:'Plaza real',latitude:18.45,longitude:-66.1};
function setup(extra={},search=async()=>[A]){
 const changes=[],selected=[],clears=[];
 const h=createHarness('../../src/components/GoogleTextInput.tsx',{'../constants':{icons:{search:'search'}},'../hooks/useColors':{useColors:()=>colors},'../lib/addressSearch':{searchAddresses:search},'../lib/roadRouting':{RouteError:class extends Error{}}});
 const props={handlePress:x=>selected.push(x),onQueryChange:x=>changes.push(x),onSelectionCleared:()=>clears.push(true),...extra};
 h.render(props);h.flush();return {h,props,changes,selected,clears,input:()=>nodes(h.result,'TextInput')[0],buttons:()=>nodes(h.result,'Pressable')};
}
test('controlado conserva texto escrito aunque la selección anterior sea null',()=>{const s=setup({value:'Plaza',initialLocation:null});assert.equal(s.input().props.value,'Plaza');s.input().props.onChangeText('Museo');assert.deepEqual(s.changes,['Museo']);assert.equal(s.clears.length,1);s.h.render({...s.props,value:'Museo'});s.h.flush();assert.equal(s.input().props.value,'Museo');});
test('cambiar las direcciones controladas refleja intercambio y vaciado',()=>{const s=setup({value:A.address,initialLocation:A.address});s.h.render({...s.props,value:'Destino real',initialLocation:'Destino real'});s.h.flush();assert.equal(s.input().props.value,'Destino real');s.h.render({...s.props,value:'',initialLocation:null});s.h.flush();assert.equal(s.input().props.value,'');});
test('compatibilidad sin value: un initialLocation nulo limpia el texto',()=>{const s=setup({initialLocation:A.address});s.h.render({...s.props,initialLocation:null});s.h.flush();assert.equal(s.input().props.value,'');});
test('menos de tres caracteres no consulta Photon',async()=>{let calls=0;const s=setup({value:'Pl'},async()=>{calls++;return[A];});await s.h.advance(1000);assert.equal(calls,0);assert.equal(s.buttons().length,0);});
test('debounce y resultado seleccionado invocan una selección real',async()=>{let calls=0;const s=setup({value:'Plaza'},async()=>{calls++;return[A];});await s.h.advance(799);assert.equal(calls,0);await s.h.advance(1);assert.equal(calls,1);s.buttons()[0].props.onPress();s.h.flush();assert.deepEqual(s.selected,[A]);assert.equal(s.buttons().length,0);});
test('una búsqueda vieja no repone sugerencias tras cambiar consulta',async()=>{const old=defer();const s=setup({value:'Plaza'},()=>old.promise);await s.h.advance(800);s.input().props.onChangeText('Museo');s.h.render({...s.props,value:'Museo'});s.h.flush();old.resolve([A]);await s.h.settle();assert.equal(s.buttons().length,0);});
test('el onPress capturado antes de editar no selecciona la sugerencia antigua',async()=>{const s=setup({value:'Plaza'});await s.h.advance(800);const stale=s.buttons()[0];s.input().props.onChangeText('Museo');stale.props.onPress();assert.equal(s.selected.length,0);});
test('una actualización controlada cerca el onPress antes de sus efectos',async()=>{const s=setup({value:'Plaza'});await s.h.advance(800);const stale=s.buttons()[0];s.h.render({...s.props,value:'Nuevo origen'});stale.props.onPress();assert.equal(s.selected.length,0);});
test('campo bloqueado no busca ni admite handlers viejos de sugerencias',async()=>{const s=setup({value:'Plaza'});await s.h.advance(800);const stale=s.buttons()[0];s.h.render({...s.props,editable:false});stale.props.onPress();s.h.flush();assert.equal(s.selected.length,0);assert.equal(s.input().props.editable,false);});
test('error y desmontaje no convierten texto libre en ubicación',async()=>{const s=setup({value:'Plaza'},async()=>{throw Error('offline');});await s.h.advance(800);assert.equal(s.selected.length,0);assert.equal(s.buttons().length,0);assert.match(nodes(s.h.result,'Text').map(x=>x.props.children.join('')).join(' '),/No se pudo buscar/);s.h.unmount();});
