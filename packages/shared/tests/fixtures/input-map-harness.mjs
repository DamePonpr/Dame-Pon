// Executes the real hook/component module using a small inert React/native bridge.
// It does not simulate MapLibre GL or Android's keyboard/permission system.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

export function defer(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
export function createHarness(modulePath,mocks={},options={}) {
  let slots=[],cursor=0,pending=[],dirty=false,currentProps,currentResult,now=options.now??1_000_000,nextTimer=0;
  const timers=new Map();
  const same=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
  const react={
    useState(initial){const index=cursor++;if(!(index in slots))slots[index]={value:typeof initial==='function'?initial():initial};return [slots[index].value,value=>{const next=typeof value==='function'?value(slots[index].value):value;if(!Object.is(next,slots[index].value)){slots[index].value=next;dirty=true;}}];},
    useRef(initial){const index=cursor++;if(!(index in slots))slots[index]={current:initial};return slots[index];},
    useEffect(fn,deps){const index=cursor++;if(!slots[index]||!same(slots[index].deps,deps)){const old=slots[index];slots[index]={deps,cleanup:old?.cleanup};pending.push(()=>{slots[index].cleanup?.();slots[index].cleanup=fn();});}},
    useMemo(fn,deps){const index=cursor++;if(!slots[index]||!same(slots[index].deps,deps))slots[index]={deps,value:fn()};return slots[index].value;},
    useCallback(fn,deps){return react.useMemo(()=>fn,deps);},
    createElement(type,props,...children){return {type,props:{...props,children}};},
  };react.default=react;
  class FakeDate extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
  const addTimer=(fn,delay,repeat)=>{const id=++nextTimer;timers.set(id,{fn,at:now+Math.max(0,delay??0),repeat});return id;};
  const native=Object.fromEntries(['View','Text','TextInput','ScrollView','Pressable','Image','ActivityIndicator'].map(x=>[x,x]));
  native.StyleSheet={create:x=>x,absoluteFill:{},hairlineWidth:1};
  const exports={};
  const code=ts.transpileModule(readFileSync(new URL(modulePath,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React}}).outputText;
  vm.runInNewContext(code,{exports,Date:FakeDate,Math,JSON,Error,TypeError,AbortController,performance:{now:()=>now},
    setTimeout:(fn,delay)=>addTimer(fn,delay,0),clearTimeout:id=>timers.delete(id),
    setInterval:(fn,delay)=>addTimer(fn,delay,delay),clearInterval:id=>timers.delete(id),
    require:name=>{if(name in mocks)return mocks[name];if(name==='react')return react;if(name==='react-native')return native;if(name==='@expo/vector-icons')return {MaterialCommunityIcons:()=>null,Feather:()=>null};throw Error('Unexpected dependency '+name);}});
  const fn=options.exportName?exports[options.exportName]:exports.default;
  assert.equal(typeof fn,'function');
  const render=(props=currentProps)=>{currentProps=props;cursor=0;dirty=false;currentResult=options.args?fn(...props):fn(props);return currentResult;};
  const flush=()=>{for(let i=0;i<30;i++){const effects=pending;pending=[];effects.forEach(f=>f());if(!dirty&&!pending.length)return currentResult;if(dirty)render();}throw Error('Unstable test render');};
  return {exports,render,flush,get result(){return currentResult;},now:()=>now,
    async settle(){await Promise.resolve();await Promise.resolve();return flush();},
    async advance(ms){const end=now+ms;for(let i=0;i<1000;i++){let next;for(const [id,t]of timers)if(t.at<=end&&(!next||t.at<next[1].at))next=[id,t];if(!next){now=end;break;}const[id,t]=next;now=t.at;timers.delete(id);if(t.repeat)timers.set(id,{...t,at:now+t.repeat});t.fn();for(let tick=0;tick<6;tick++)await Promise.resolve();flush();}return currentResult;},
    setNow(value){now=value;},unmount(){slots.forEach(s=>s.cleanup?.());slots=[];timers.clear();},
  };
}
export function nodes(tree,type){if(!tree||typeof tree!=='object')return [];if(Array.isArray(tree))return tree.flatMap(x=>nodes(x,type));return [...(tree.type===type?[tree]:[]),...nodes(tree.props?.children,type)];}
export const colors={primary:'#123',foreground:'#111',mutedForeground:'#555',card:'#fff',border:'#ddd',isDark:false};
