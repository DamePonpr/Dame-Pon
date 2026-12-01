import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { icons } from '../constants';
import type { GoogleInputProps, LocationValue } from '../types/type';
import { useColors } from '../hooks/useColors';
import { searchAddresses } from '../lib/addressSearch';
import { RouteError } from '../lib/roadRouting';

// Historical component name; provider is Photon, not Google.
export default function GoogleTextInput({icon,initialLocation,containerStyle,textInputBackgroundColor,handlePress,
  onSelectionCleared,onQueryChange,value,editable=true,testID,placeholder='¿A dónde vas?'}:GoogleInputProps) {
  const colors=useColors();
  const [localQuery,setLocalQuery]=useState(initialLocation ?? '');
  const query=value ?? localQuery;
  const [results,setResults]=useState<{key:string;generation:number;values:LocationValue[]}|null>(null);
  const [loading,setLoading]=useState(false);
  const [message,setMessage]=useState('');
  const generation=useRef(0);
  const request=useRef<AbortController|null>(null);
  // Updating the ref during render also fences an old result's onPress handler
  // before the cleanup effect for a controlled swap/clear has run.
  const rendered=useRef({query,initialLocation,editable});
  rendered.current={query,initialLocation,editable};
  const resultKey=JSON.stringify([query,initialLocation,editable]);
  useEffect(()=>{
    if(value===undefined) setLocalQuery(initialLocation ?? '');
  },[initialLocation,value===undefined]);
  useEffect(()=>{
    const controller=new AbortController();
    request.current?.abort();request.current=controller;
    const version=++generation.current;
    const current=()=>version===generation.current&&!controller.signal.aborted
      &&JSON.stringify([rendered.current.query,rendered.current.initialLocation,rendered.current.editable])===resultKey;
    setResults(null);setLoading(false);setMessage('');
    if(!editable || query.trim().length<3 || query===initialLocation) return ()=>{controller.abort();};
    const timer=setTimeout(async()=>{
      if(!current()) return;
      setLoading(true);
      try {
        const values=await searchAddresses(query,controller.signal);
        if(!current()) return;
        setResults({key:resultKey,generation:version,values});
        if(!values.length) setMessage('No hay un punto preciso. Añade calle, número o comercio y elige una sugerencia.');
      } catch(error) {
        if(current()) setMessage(error instanceof RouteError ? error.message : 'No se pudo buscar la dirección.');
      } finally {if(current()) setLoading(false);}
    },800);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[resultKey]);
  const changeQuery=(text:string)=>{
    // Invalidate synchronously: abort alone does not fence providers that ignore it.
    ++generation.current;request.current?.abort();
    rendered.current={...rendered.current,query:text};
    setResults(null);setLoading(false);setMessage('');
    if(value===undefined) setLocalQuery(text);
    if(text!==initialLocation) onSelectionCleared?.();
    onQueryChange?.(text);
  };
  const visibleResults=editable&&results?.key===resultKey&&results.generation===generation.current?results.values:[];
  return <View style={[styles.wrapper,{backgroundColor:textInputBackgroundColor??colors.card,borderColor:colors.border},containerStyle]}>
    <View style={styles.inputRow}>
      <Image source={icon??icons.search} style={styles.icon} resizeMode="contain"/>
      <TextInput testID={testID} value={query} editable={editable} onChangeText={text=>{if(editable)changeQuery(text);}}
        placeholder={placeholder} placeholderTextColor={colors.mutedForeground}
        style={[styles.input,{color:colors.foreground}]} accessibilityLabel={placeholder}/>
      {loading ? <ActivityIndicator size="small" color={colors.primary}/> : null}
    </View>
    {message ? <Text accessibilityLiveRegion="polite" style={{color:colors.mutedForeground,padding:12,fontSize:12}}>{message}</Text> : null}
    {visibleResults.length ? <ScrollView style={styles.results} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
      {visibleResults.map((location,index)=><Pressable key={`${location.address}-${index}`} accessibilityRole="button"
        onPress={()=>{
          if(!rendered.current.editable || results?.generation!==generation.current
            || JSON.stringify([rendered.current.query,rendered.current.initialLocation,rendered.current.editable])!==results.key) return;
          ++generation.current;request.current?.abort();
          if(value===undefined) setLocalQuery(location.address);
          setResults(null);setMessage('');setLoading(false);
          onQueryChange?.(location.address);handlePress(location);
        }}
        style={[styles.result,{borderTopColor:colors.border}]}>
        <Text style={{color:colors.foreground,fontFamily:'Jakarta-Medium'}}>{location.address}</Text>
        <Text style={{color:colors.mutedForeground,fontSize:11}}>
          Punto: {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)} · confirma antes de solicitar
        </Text>
      </Pressable>)}
    </ScrollView> : null}
  </View>;
}
const styles=StyleSheet.create({
  wrapper:{borderWidth:1,borderRadius:16,overflow:'hidden',zIndex:20},
  inputRow:{minHeight:56,flexDirection:'row',alignItems:'center',paddingHorizontal:16},
  icon:{width:22,height:22,marginRight:10},
  input:{flex:1,fontFamily:'Jakarta-Medium',fontSize:15},
  results:{maxHeight:220},
  result:{paddingHorizontal:16,paddingVertical:14,borderTopWidth:StyleSheet.hairlineWidth},
});
