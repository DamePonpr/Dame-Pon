// Passenger planner, Wayride layout: brand header, map on top, and one planning
// panel ("¿Pa’ dónde vamos hoy?") with pickup/destination, ride options,
// "Buscar viaje" → reviewed estimate → "Pedir Pa’Hora".
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Image, Keyboard, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LiveRideMap } from '@workspace/dame-pon-shared/components/LiveRideMap';
import { BrandHeader, Eyebrow, StopConnector, WButton, WCard, useWayrideTheme } from '@workspace/dame-pon-shared/components/WayrideKit';
import { useFareQuote } from '@workspace/dame-pon-shared/hooks/useFareQuote';
import { useRoadRoute } from '@workspace/dame-pon-shared/hooks/useRoadRoute';
import { reverseGeocode, searchAddresses, type AddressResult } from '@workspace/dame-pon-shared/lib/addressSearch';
import { estimateFare, formatUsd, loadFareConfig, ruleFor, type FareConfig } from '@workspace/dame-pon-shared/lib/fareEstimate';
import { SUPPORTED_PASSENGER_CATEGORIES, UPCOMING_PASSENGER_PAYMENT_METHODS, categoryVehicleType, validatePassengerTripPlan } from '@workspace/dame-pon-shared/lib/passengerTripPlan';
import { isPuertoRicoPoint, type RoadPoint } from '@workspace/dame-pon-shared/lib/roadRouting';
import {
  cancelScheduledRide, deleteSavedPlace, getMyScheduledRides, getNearbyDrivers, getSavedPlaces, savePlace, scheduleRide,
  type NearbyCar, type SavedPlace, type ScheduledRide,
} from '@workspace/dame-pon-shared/lib/rideService';
import type { Profile } from '@workspace/dame-pon-shared/context/AuthContext';
import type { LocationValue } from '@workspace/dame-pon-shared/types/type';
import type { usePassengerHome } from '@/hooks/usePassengerHome';
import type { PassengerRequestSnapshot } from '@/lib/passenger-trip-draft';
import { usePassengerTripPlan } from '@/store/passenger-trip-plan';

type Field = 'origin' | 'destination';
type When = { mode: 'now' } | { mode: 'later'; at: Date };
type Rider = { name: string; phone: string } | null;
type Overlay = null | 'when' | 'schedule' | 'rider' | 'payment' | 'saved';

const CAR_IMAGES = {
  sedan: require('@workspace/dame-pon-shared/assets/rides/pahora.png'),
  xl: require('@workspace/dame-pon-shared/assets/rides/pahora-xl.png'),
};
const TAGLINES: Record<string, string> = { sedan: 'Tu día a día, más fácil', xl: 'Más espacio. Más posibilidades.' };
// Popular places, like Wayride's "Popular in San Francisco".
const POPULAR: Array<LocationValue & { title: string; subtitle: string; icon: keyof typeof Feather.glyphMap }> = [
  { title: 'Aeropuerto Luis Muñoz Marín (SJU)', subtitle: 'Carolina · Terminales A–D', icon: 'send', address: 'Aeropuerto Internacional Luis Muñoz Marín, Carolina, Puerto Rico', latitude: 18.4394, longitude: -66.0018 },
  { title: 'Viejo San Juan', subtitle: 'Paseo de la Princesa, San Juan', icon: 'map-pin', address: 'Viejo San Juan, San Juan, Puerto Rico', latitude: 18.4635, longitude: -66.1162 },
  { title: 'Plaza Las Américas', subtitle: 'Ave. F. D. Roosevelt, Hato Rey', icon: 'shopping-bag', address: 'Plaza Las Américas, Hato Rey, San Juan, Puerto Rico', latitude: 18.4228, longitude: -66.0738 },
  { title: 'Coliseo de Puerto Rico', subtitle: 'José Miguel Agrelot, Hato Rey', icon: 'music', address: 'Coliseo de Puerto Rico José Miguel Agrelot, San Juan, Puerto Rico', latitude: 18.4268, longitude: -66.0607 },
  { title: 'Condado', subtitle: 'Ave. Ashford, San Juan', icon: 'sun', address: 'Condado, San Juan, Puerto Rico', latitude: 18.4578, longitude: -66.0735 },
];

const km = (a: RoadPoint, b: RoadPoint) => {
  const r = (d: number) => d * Math.PI / 180;
  const h = Math.sin(r(b.latitude - a.latitude) / 2) ** 2 + Math.cos(r(a.latitude)) * Math.cos(r(b.latitude)) * Math.sin(r(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};
const clock = (date: Date) => date.toLocaleTimeString('es-PR', { hour: 'numeric', minute: '2-digit' });
const dayLabel = (date: Date) => {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(date); day.setHours(0, 0, 0, 0);
  const diff = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Mañana';
  return date.toLocaleDateString('es-PR', { weekday: 'short', day: 'numeric', month: 'short' });
};
const firstLine = (address: string) => address.split(',')[0]?.trim() || address;
const rest = (address: string) => address.split(',').slice(1).join(',').trim();

export function PassengerTripPlanner({ userId, profile, home, onSignOut }: {
  userId: string; profile: Profile; home: ReturnType<typeof usePassengerHome>; onSignOut: () => void;
}) {
  const t = useWayrideTheme(), insets = useSafeAreaInsets(), { height } = useWindowDimensions();
  const { draft, activate, dispatch } = usePassengerTripPlan();
  const scoped = draft.actorId === userId;
  const stage = scoped ? draft.stage : 'home';
  const reviewing = stage === 'review' || stage === 'confirm';
  const origin = scoped ? draft.origin : null, destination = scoped ? draft.destination : null;
  const locked = scoped && (draft.submitting || draft.uncertain);
  const bottomInset = (Platform.OS === 'web' ? 70 : 64 + insets.bottom) + 8;

  const [search, setSearch] = useState<null | Field>(null);
  const [searchText, setSearchText] = useState('');
  const [results, setResults] = useState<AddressResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [when, setWhen] = useState<When>({ mode: 'now' });
  const [rider, setRider] = useState<Rider>(null);
  const [riderDraft, setRiderDraft] = useState({ mode: 'me' as 'me' | 'other', name: '', phone: '' });
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [scheduleDay, setScheduleDay] = useState(0);
  const [scheduleTime, setScheduleTime] = useState<Date | null>(null);
  const [pin, setPin] = useState<null | { field: Field; start: RoadPoint; point: LocationValue | null; resolving: boolean }>(null);
  const [nearby, setNearby] = useState<NearbyCar[]>([]);
  const [fareConfig, setFareConfig] = useState<FareConfig | null>(null);
  const [saved, setSaved] = useState<SavedPlace[]>([]);
  const [reservations, setReservations] = useState<ScheduledRide[]>([]);
  const [localError, setLocalError] = useState('');
  const [localNotice, setLocalNotice] = useState('');
  const [showUpcoming, setShowUpcoming] = useState(false);
  const submitting = useRef(false);
  const reverseSeq = useRef(0);

  const road = useRoadRoute(`${userId}:planner:${scoped ? draft.requestId : 'empty'}`, origin, destination);
  const fare = useFareQuote(userId, origin, destination, reviewing && road.status === 'ready' && !draft.uncertain);
  const category = SUPPORTED_PASSENGER_CATEGORIES.find(item => item.id === draft.categoryId) ?? SUPPORTED_PASSENGER_CATEGORIES[0];
  const validity = validatePassengerTripPlan({ userId, origin, destination, route: road.route, categoryId: draft.categoryId,
    paymentMethod: draft.paymentMethod, quotesRequired: fare.required, quote: fare.quote, quoteValidUntil: fare.quoteValidUntil });
  const here = origin ?? home.pickup;

  useEffect(() => { activate(userId); }, [activate, userId]);
  useEffect(() => { void loadFareConfig().then(result => setFareConfig(result.data)); }, []);
  const refreshLists = useCallback(() => {
    void getSavedPlaces().then(setSaved);
    void getMyScheduledRides().then(setReservations);
  }, []);
  useEffect(() => { refreshLists(); }, [refreshLists, userId]);
  useEffect(() => {
    if (home.pickup && isPuertoRicoPoint(home.pickup)) dispatch(userId, { type: 'gps', point: home.pickup });
  }, [dispatch, home.pickup, userId]);
  useEffect(() => {
    if (!here) { setNearby([]); return; }
    let alive = true;
    const load = () => void getNearbyDrivers(here).then(cars => { if (alive) setNearby(cars); });
    load();
    const timer = setInterval(load, 20_000);
    return () => { alive = false; clearInterval(timer); };
  }, [here?.latitude, here?.longitude]); // eslint-disable-line react-hooks/exhaustive-deps

  // Address search inside the "¿Pa’ dónde vas?" card.
  useEffect(() => {
    if (!search || searchText.trim().length < 3) { setResults([]); setSearching(false); setSearchError(''); return; }
    const controller = new AbortController();
    setSearching(true); setSearchError('');
    const timer = setTimeout(() => {
      void searchAddresses(searchText, controller.signal).then(found => {
        if (controller.signal.aborted) return;
        setResults(found); setSearching(false);
        if (!found.length) setSearchError('No encontramos ese lugar. Prueba otra dirección o escógelo en el mapa.');
      }).catch(() => {
        if (controller.signal.aborted) return;
        setSearching(false); setSearchError('La búsqueda no está disponible ahora. Escoge un lugar popular o márcalo en el mapa.');
      });
    }, 350);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [search, searchText]);

  const recent = useMemo(() => {
    const seen = new Set<string>(); const list: LocationValue[] = [];
    for (const item of home.history) {
      const trip = item.trip;
      for (const point of [
        { address: trip.dropoff_address, latitude: trip.dropoff_lat, longitude: trip.dropoff_lng },
        { address: trip.pickup_address, latitude: trip.pickup_lat, longitude: trip.pickup_lng },
      ]) {
        if (!point.address || point.latitude == null || point.longitude == null || seen.has(point.address)) continue;
        seen.add(point.address);
        list.push({ address: point.address, latitude: Number(point.latitude), longitude: Number(point.longitude) });
      }
    }
    return list.slice(0, 4);
  }, [home.history]);

  const go = useCallback((next: 'home' | 'review') => {
    Keyboard.dismiss(); setLocalError('');
    dispatch(userId, { type: 'stage', stage: next });
  }, [dispatch, userId]);
  const goBack = useCallback(() => {
    if (overlay) { setOverlay(null); return; }
    if (pin) { setPin(null); return; }
    if (search) { setSearch(null); return; }
    go('home');
  }, [go, overlay, pin, search]);
  useEffect(() => {
    if (stage === 'home' && !overlay && !pin && !search) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { goBack(); return true; });
    return () => subscription.remove();
  }, [goBack, overlay, pin, search, stage]);

  const choose = (field: Field, point: LocationValue) => {
    if (locked) return;
    dispatch(userId, { type: 'select', field, point });
    if (field === 'origin') home.choosePickup(point);
    setSearch(null); setResults([]); setLocalError('');
    if (stage !== 'home') go('home'); // changed a stop: review the new estimate again
  };
  const openSearch = (field: Field) => {
    if (locked) return;
    activate(userId); setSearchText(''); setResults([]); setSearch(field);
  };
  const openPin = (field: Field) => {
    const start = (field === 'origin' ? origin : destination) ?? home.pickup ?? { latitude: 18.2341, longitude: -66.0485 };
    Keyboard.dismiss(); setSearch(null);
    setPin({ field, start: { latitude: start.latitude, longitude: start.longitude }, point: null, resolving: true });
  };
  const resolveCenter = (point: RoadPoint, apply: (value: LocationValue | null, resolving: boolean) => void) => {
    const seq = ++reverseSeq.current;
    apply(null, true);
    void reverseGeocode(point).then(found => { if (seq === reverseSeq.current) apply(found, false); })
      .catch(() => { if (seq === reverseSeq.current) apply({ ...point, address: `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}` }, false); });
  };

  const priceFor = (vehicleType: 'sedan' | 'suv') => {
    if (!road.route) return null;
    if (fare.required && fare.quote && vehicleType === categoryVehicleType(draft.categoryId)) return fare.quote.totalCents;
    const rule = ruleFor(fareConfig, vehicleType);
    return rule && fareConfig ? estimateFare(rule, fareConfig.settings, road.route.distanceMeters, road.route.durationSeconds)?.totalCents ?? null : null;
  };
  const minimumFor = (vehicleType: 'sedan' | 'suv') => {
    const rule = ruleFor(fareConfig, vehicleType);
    return rule ? rule.minimumCents : null;
  };
  const pickupMinutes = nearby.length ? Math.min(...nearby.map(car => car.minutesAway)) : null;
  const tripMinutes = road.route ? Math.max(1, Math.round(road.route.durationSeconds / 60)) : null;
  const tripKm = road.route ? road.route.distanceMeters / 1000 : null;
  const bookingLater = when.mode === 'later';
  const price = priceFor(categoryVehicleType(draft.categoryId));

  const submit = async () => {
    if (submitting.current) return;
    const current = usePassengerTripPlan.getState().draft;
    if (current.actorId !== userId || current.submitting) return;
    if (when.mode === 'later') {
      if (!current.origin || !current.destination || !road.route) { setLocalError('Espera a que se calcule la ruta.'); return; }
      submitting.current = true; setLocalError('');
      const result = await scheduleRide({ pickup: current.origin, destination: current.destination,
        route: { distanceMeters: road.route.distanceMeters, durationSeconds: road.route.durationSeconds },
        scheduledFor: when.at, vehicleType: categoryVehicleType(current.categoryId), riderName: rider?.name, riderPhone: rider?.phone });
      submitting.current = false;
      if (result.error) { setLocalError(result.error); return; }
      setLocalNotice(`Reserva lista: ${dayLabel(when.at)} a las ${clock(when.at)}. Te buscamos conductor 10 minutos antes.`);
      setWhen({ mode: 'now' }); setRider(null);
      dispatch(userId, { type: 'reset' }); refreshLists();
      return;
    }
    if (!home.tripLoadReady) return;
    const recovering = current.uncertain && !!current.pending;
    if (!recovering && !validity.ready) { setLocalError(validity.error ?? 'Revisa tu estimado antes de pedir.'); return; }
    const snapshot: PassengerRequestSnapshot = recovering ? current.pending! : {
      userId, origin: current.origin!, destination: current.destination!, route: road.route!, categoryId: current.categoryId,
      paymentMethod: current.paymentMethod, quote: fare.quote, quoteValidUntil: fare.quoteValidUntil, requestId: current.requestId,
      rider,
    };
    submitting.current = true;
    dispatch(userId, { type: 'submitting', snapshot }); setLocalError('');
    try {
      const result = await home.confirmTrip(snapshot, recovering);
      if (result?.errorCode === 'request_uncertain' || result?.errorCode === 'request_conflict') dispatch(userId, { type: 'uncertain' });
      else if (result?.error) {
        dispatch(userId, { type: 'settled' });
        if (result.errorCode === 'quote_expired') { fare.invalidate(snapshot.quote?.id); setLocalNotice('Tu estimado se actualizó. Revísalo antes de pedir.'); }
      } else if (result?.data) { dispatch(userId, { type: 'reset' }); setRider(null); }
      else dispatch(userId, { type: 'settled' });
    } catch {
      dispatch(userId, { type: 'uncertain' });
      setLocalError('No pudimos confirmar la respuesta. Reintenta la misma solicitud para comprobarla.');
    } finally { submitting.current = false; }
  };
  const primary = () => {
    if (!destination) { openSearch('destination'); return; }
    if (!origin) { openSearch('origin'); return; }
    if (!reviewing && !draft.uncertain) { go('review'); return; }
    void submit();
  };

  const error = localError || home.error;

  // ---------------------------------------------------------------- overlays
  const days = Array.from({ length: 8 }, (_, index) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + index); return d; });
  const slots = (() => {
    const base = days[scheduleDay]; const list: Date[] = [];
    const earliest = Date.now() + 30 * 60_000;
    for (let m = 0; m < 24 * 60; m += 15) {
      const slot = new Date(base); slot.setMinutes(m);
      if (slot.getTime() >= earliest) list.push(slot);
    }
    return list;
  })();
  const sheet = (title: string, body: React.ReactNode, footer?: React.ReactNode) =>
    <Modal transparent animationType="fade" visible onRequestClose={() => setOverlay(null)}>
      <View style={styles.center}>
        <View style={[styles.dialog, { backgroundColor: t.surface }]}>
          <View style={styles.between}>
            <Text accessibilityRole="header" style={[styles.h3, { color: t.foreground, flex: 1 }]}>{title}</Text>
            <Pressable accessibilityLabel="Cerrar" hitSlop={10} onPress={() => setOverlay(null)}><Feather name="x" size={22} color={t.foreground} /></Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: height * .55 }}>{body}</ScrollView>
          {footer}
        </View>
      </View>
    </Modal>;
  const radioRow = (id: string, icon: keyof typeof Feather.glyphMap, title: string, subtitle: string, checked: boolean, onPress: () => void) =>
    <Pressable key={id} testID={id} accessibilityRole="radio" accessibilityState={{ checked }} onPress={onPress}
      style={[styles.listRow, { borderBottomColor: t.border }]}>
      <View style={[styles.rowIcon, { backgroundColor: t.signalSoft }]}><Feather name={icon} size={18} color={t.foreground} /></View>
      <View style={{ flex: 1 }}><Text style={[styles.h4, { color: t.foreground }]}>{title}</Text>
        {subtitle ? <Text style={[styles.small, { color: t.mutedForeground }]}>{subtitle}</Text> : null}</View>
      <Feather name={checked ? 'check-circle' : 'circle'} size={20} color={t.foreground} /></Pressable>;

  const overlays = <>
    {overlay === 'when' ? sheet('¿Cuándo sales?', <>
      {radioRow('when-now', 'clock', 'Viajar ahora', 'Te buscamos el conductor más cercano', when.mode === 'now', () => { setWhen({ mode: 'now' }); setOverlay(null); })}
      {radioRow('when-later', 'calendar', 'Reservar para más tarde', 'Hasta 30 días antes', when.mode === 'later', () => {
        setScheduleDay(0); setScheduleTime(when.mode === 'later' ? when.at : null); setOverlay('schedule');
      })}
    </>) : null}
    {overlay === 'schedule' ? sheet('Elige un horario', <View style={{ gap: 14 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {days.map((d, index) => <Pressable key={d.toISOString()} testID={`schedule-day-${index}`} onPress={() => { setScheduleDay(index); setScheduleTime(null); }}
          style={[styles.chip, { backgroundColor: index === scheduleDay ? t.signal : t.surface, borderColor: index === scheduleDay ? t.signal : t.border }]}>
          <Text style={[styles.chipText, { color: index === scheduleDay ? t.signalText : t.foreground }]}>{dayLabel(d)}</Text></Pressable>)}
      </ScrollView>
      <View style={styles.slotGrid}>
        {slots.length ? slots.map(slot => {
          const active = scheduleTime?.getTime() === slot.getTime();
          return <Pressable key={slot.toISOString()} testID={`schedule-slot-${slot.getHours()}-${slot.getMinutes()}`} onPress={() => setScheduleTime(slot)}
            style={[styles.slot, { backgroundColor: active ? t.signal : t.surface, borderColor: active ? t.signal : t.border }]}>
            <Text style={[styles.chipText, { color: active ? t.signalText : t.foreground }]}>{clock(slot)}</Text></Pressable>;
        }) : <Text style={[styles.small, { color: t.mutedForeground }]}>Ya no quedan horas para hoy. Escoge otro día.</Text>}
      </View>
      <Text style={[styles.small, { color: t.mutedForeground }]}>Cancela gratis antes de que se asigne un conductor. Te buscamos conductor 10 minutos antes de la hora.</Text>
    </View>, <WButton testID="schedule-continue" label="Continuar" disabled={!scheduleTime} onPress={() => {
      if (!scheduleTime) return;
      setWhen({ mode: 'later', at: scheduleTime }); setOverlay(null);
    }} />) : null}
    {overlay === 'rider' ? sheet('¿Quién viaja?', <View>
      {radioRow('rider-me', 'user', 'Yo', profile.full_name ?? '', riderDraft.mode === 'me', () => setRiderDraft(value => ({ ...value, mode: 'me' })))}
      {radioRow('rider-other', 'user-plus', 'Otra persona', 'El conductor verá su nombre y la llamará al llegar', riderDraft.mode === 'other', () => setRiderDraft(value => ({ ...value, mode: 'other' })))}
      {riderDraft.mode === 'other' ? <View style={{ gap: 10, paddingVertical: 12 }}>
        <TextInput testID="rider-name" placeholder="Nombre de quien viaja" placeholderTextColor={t.mutedForeground} value={riderDraft.name}
          onChangeText={name => setRiderDraft(value => ({ ...value, name }))} style={[styles.input, { color: t.foreground, borderColor: t.border }]} />
        <TextInput testID="rider-phone" placeholder="Teléfono (787…)" keyboardType="phone-pad" placeholderTextColor={t.mutedForeground} value={riderDraft.phone}
          onChangeText={phone => setRiderDraft(value => ({ ...value, phone }))} style={[styles.input, { color: t.foreground, borderColor: t.border }]} />
      </View> : null}
    </View>, <WButton testID="rider-done" label="Listo" disabled={riderDraft.mode === 'other' && (riderDraft.name.trim().length < 2 || !/^[0-9+() -]{7,20}$/.test(riderDraft.phone.trim()))}
      onPress={() => { setRider(riderDraft.mode === 'other' ? { name: riderDraft.name.trim(), phone: riderDraft.phone.trim() } : null); setOverlay(null); }} />) : null}
    {overlay === 'saved' ? sheet('Tus lugares', <View>
      {saved.length ? saved.map(place => <View key={place.id} style={[styles.listRow, { borderBottomColor: t.border }]}>
        <Pressable style={{ flex: 1, flexDirection: 'row', gap: 12, alignItems: 'center' }} onPress={() => { setOverlay(null); choose('destination', place); }}>
          <View style={[styles.rowIcon, { backgroundColor: t.signalSoft }]}><Feather name={place.kind === 'home' ? 'home' : place.kind === 'work' ? 'briefcase' : 'star'} size={18} color={t.foreground} /></View>
          <View style={{ flex: 1 }}><Text style={[styles.h4, { color: t.foreground }]}>{place.label}</Text>
            <Text numberOfLines={1} style={[styles.small, { color: t.mutedForeground }]}>{place.address}</Text></View></Pressable>
        <Pressable accessibilityLabel={`Borrar ${place.label}`} hitSlop={10} onPress={() => void deleteSavedPlace(place.id).then(refreshLists)}>
          <Feather name="trash-2" size={18} color={t.mutedForeground} /></Pressable>
      </View>) : <Text style={[styles.small, { color: t.mutedForeground, paddingVertical: 12 }]}>Todavía no tienes lugares guardados.</Text>}
      {(destination ?? origin) ? <View style={{ gap: 8, paddingTop: 14 }}>
        <Text style={[styles.small, { color: t.mutedForeground }]}>Guardar «{firstLine((destination ?? origin)!.address)}» como:</Text>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {([['home', 'Casa', 'home'], ['work', 'Trabajo', 'briefcase'], ['favorite', 'Favorito', 'star']] as const).map(([kind, label, icon]) =>
            <Pressable key={kind} testID={`save-place-${kind}`} onPress={() => {
              const place = (destination ?? origin)!;
              void savePlace(userId, { kind, label: kind === 'favorite' ? firstLine(place.address) : label, address: place.address,
                latitude: place.latitude, longitude: place.longitude }).then(result => { if (result.error) setLocalError(result.error); refreshLists(); });
            }} style={[styles.chip, { borderColor: t.border, backgroundColor: t.surface }]}>
              <Feather name={icon} size={14} color={t.foreground} /><Text style={[styles.chipText, { color: t.foreground }]}>{label}</Text></Pressable>)}
        </View></View> : null}
    </View>) : null}
    {overlay === 'payment' ? sheet('Paga con', <View>
      <Pressable testID="passenger-payment-cash" accessibilityRole="radio" accessibilityState={{ checked: true }} onPress={() => setOverlay(null)}
        style={[styles.listRow, { borderBottomColor: t.border }]}>
        <View style={[styles.rowIcon, { backgroundColor: t.goodSoft }]}><MaterialCommunityIcons name="cash" size={20} color={t.good} /></View>
        <View style={{ flex: 1 }}><Text style={[styles.h4, { color: t.foreground }]}>Efectivo</Text>
          <Text style={[styles.small, { color: t.mutedForeground }]}>Le pagas al conductor al llegar.</Text></View>
        <Feather name="check-circle" size={20} color={t.foreground} /></Pressable>
      <Pressable testID="passenger-payment-add" accessibilityRole="button" onPress={() => setShowUpcoming(value => !value)} style={[styles.listRow, { borderBottomColor: t.border }]}>
        <View style={[styles.rowIcon, { backgroundColor: t.signalSoft }]}><Feather name="plus" size={18} color={t.foreground} /></View>
        <Text style={[styles.h4, { color: t.foreground, flex: 1 }]}>Agrega un método de pago</Text>
        <Feather name={showUpcoming ? 'chevron-up' : 'chevron-down'} size={18} color={t.mutedForeground} /></Pressable>
      {showUpcoming ? UPCOMING_PASSENGER_PAYMENT_METHODS.map(name => <View key={name} style={[styles.listRow, { borderBottomColor: t.border, opacity: .6 }]}>
        <Feather name="credit-card" size={18} color={t.mutedForeground} />
        <Text style={[styles.h4, { color: t.foreground, flex: 1 }]}>{name}</Text>
        <Text style={[styles.small, { color: t.mutedForeground }]}>Próximamente</Text></View>) : null}
    </View>) : null}
  </>;

  // ---------------------------------------------------- choose a point on the map
  if (pin) return <View testID="passenger-pin-screen" style={{ flex: 1, backgroundColor: t.canvas }}>
    <View style={StyleSheet.absoluteFill}><LiveRideMap passengerLocation={null} driverLocation={null} pickupLocation={null}
      cameraBottomPadding={260} centerPicker={{ initial: pin.start, onCenterChange: point =>
        resolveCenter(point, (value, resolving) => setPin(current => current ? { ...current, point: value, resolving } : current)) }} /></View>
    <Pressable testID="pin-back" accessibilityLabel="Cancelar selección en el mapa" onPress={() => setPin(null)}
      style={[styles.mapButton, { top: insets.top + 12, left: 16, backgroundColor: t.surface, borderColor: t.border }]}>
      <Feather name="arrow-left" size={20} color={t.foreground} /></Pressable>
    <View style={[styles.pinCard, { bottom: bottomInset, backgroundColor: t.surface, borderColor: t.border }]}>
      <Text style={[styles.h3, { color: t.foreground }]}>{pin.field === 'origin' ? '¿Dónde te recogemos?' : 'Escoge tu destino en el mapa'}</Text>
      <Text style={[styles.small, { color: t.mutedForeground }]}>Mueve el mapa para colocar el marcador.</Text>
      <View style={[styles.addressBox, { borderColor: t.border }]}>
        <View style={[styles.squareDot, { backgroundColor: t.signal }]} />
        <Text numberOfLines={1} style={[styles.h4, { color: t.foreground, flex: 1 }]}>{pin.resolving ? 'Buscando la dirección…' : pin.point?.address ?? 'Mueve el mapa'}</Text>
        {pin.resolving ? <ActivityIndicator color={t.mutedForeground} /> : null}
      </View>
      <WButton testID="pin-confirm" label={pin.field === 'origin' ? 'Usar este punto de recogida' : 'Usar este destino'}
        disabled={pin.resolving || !pin.point} onPress={() => { const value = pin.point; const field = pin.field; setPin(null); if (value) choose(field, value); }} />
    </View>
  </View>;

  // --------------------------------------------------------------- main screen
  const mapHeight = Math.round(Math.min(320, height * .36));
  const cars = SUPPORTED_PASSENGER_CATEGORIES;
  return <View testID="passenger-home-screen" style={{ flex: 1, backgroundColor: t.surface }}>
    <View style={{ paddingTop: insets.top, backgroundColor: t.surface }}>
      <BrandHeader initial={profile.full_name ?? undefined} onAvatar={() => router.push('/(root)/(tabs)/profile')} />
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: bottomInset + 24 }}>
      <View style={{ height: mapHeight }}>
        <LiveRideMap passengerLocation={null} driverLocation={null} pickupLocation={origin} route={road.route}
          routePoints={origin && destination ? { origin, destination } : null} nearbyCars={nearby} cameraBottomPadding={24} />
        <Pressable testID="map-locate" accessibilityLabel="Centrar en mi ubicación" onPress={() => void home.retryLocation()}
          style={[styles.mapButton, { top: 14, right: 14, backgroundColor: t.surface, borderColor: t.border }]}>
          <MaterialCommunityIcons name="crosshairs-gps" size={20} color={t.foreground} /></Pressable>
        <Pressable testID="map-pick" accessibilityLabel="Escoger destino en el mapa" onPress={() => openPin('destination')}
          style={[styles.mapButton, { top: 66, right: 14, backgroundColor: t.surface, borderColor: t.border }]}>
          <Feather name="map" size={18} color={t.foreground} /></Pressable>
      </View>

      <View style={styles.panel}>
        <Eyebrow>Un poco menos de planificar. Mucho más de andar.</Eyebrow>
        <Text accessibilityRole="header" style={[styles.h1, { color: t.foreground }]}>¿Pa’ dónde{'\n'}vamos hoy?</Text>
        <Text style={[styles.lead, { color: t.mutedForeground }]}>Tu isla. Tus planes. Tu viaje.</Text>

        <WCard style={{ padding: 0, gap: 0 }}>
          <Pressable testID="passenger-pickup-field" accessibilityRole="button" onPress={() => openSearch('origin')} style={styles.field}>
            <View style={[styles.ringDot, { borderColor: t.signal }]} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.small, { color: t.mutedForeground }]}>Recogida</Text>
              <Text numberOfLines={1} style={[styles.fieldValue, { color: origin ? t.foreground : t.mutedForeground }]}>
                {origin ? firstLine(origin.address) : home.locationMessage || 'Buscando tu ubicación…'}</Text>
            </View>
            <Pressable testID="use-current-location" accessibilityLabel="Usar mi ubicación" hitSlop={10}
              onPress={() => home.pickup ? choose('origin', home.pickup) : void home.retryLocation()}>
              <MaterialCommunityIcons name="crosshairs-gps" size={20} color={t.mutedForeground} /></Pressable>
          </Pressable>
          <View style={[styles.divider, { backgroundColor: t.border }]} />
          <Pressable testID="passenger-start-plan" accessibilityRole="button" onPress={() => openSearch('destination')} style={styles.field}>
            <View style={[styles.squareDot, { backgroundColor: t.signal }]} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.small, { color: t.mutedForeground }]}>Destino</Text>
              <Text numberOfLines={1} style={[styles.fieldValue, { color: destination ? t.foreground : t.mutedForeground }]}>
                {destination ? firstLine(destination.address) : '¿A dónde?'}</Text>
            </View>
            <Feather name="arrow-up-right" size={20} color={t.mutedForeground} />
          </Pressable>
        </WCard>

        <View style={styles.between}>
          <View style={{ flexDirection: 'row', gap: 8, flex: 1, flexWrap: 'wrap' }}>
            {([['home', 'Casa', 'home'], ['work', 'Trabajo', 'briefcase']] as const).map(([kind, label, icon]) => {
              const place = saved.find(item => item.kind === kind);
              return <Pressable key={kind} testID={`saved-${kind}`} onPress={() => place ? choose('destination', place) : setOverlay('saved')}
                style={[styles.chip, { borderColor: t.border, backgroundColor: t.surface }]}>
                <Feather name={icon} size={14} color={t.foreground} /><Text style={[styles.chipText, { color: t.foreground }]}>{label}</Text></Pressable>;
            })}
          </View>
          <Pressable testID="plan-rider" accessibilityLabel="Quién viaja" hitSlop={8} onPress={() => {
            setRiderDraft({ mode: rider ? 'other' : 'me', name: rider?.name ?? '', phone: rider?.phone ?? '' }); setOverlay('rider'); }}>
            <Feather name={rider ? 'user-check' : 'user'} size={20} color={t.foreground} /></Pressable>
          <Pressable testID="plan-set-on-map" accessibilityLabel="Escoger en el mapa" hitSlop={8} onPress={() => openPin('destination')}>
            <Feather name="map" size={20} color={t.foreground} /></Pressable>
        </View>
        {rider ? <Text style={[styles.small, { color: t.mutedForeground }]}>Viaja: {rider.name} · {rider.phone}</Text> : null}

        <View style={[styles.between, { marginTop: 8 }]}>
          <Text style={[styles.h2, { color: t.foreground }]}>Tu viaje, a tu manera</Text>
          <Pressable testID="plan-when" onPress={() => setOverlay('when')} style={styles.inline} hitSlop={8}>
            <Feather name={bookingLater ? 'calendar' : 'clock'} size={15} color={t.mutedForeground} />
            <Text style={[styles.small, { color: t.mutedForeground }]}>{bookingLater ? `${dayLabel(when.at)} ${clock(when.at)}` : 'Viajar ahora'}</Text>
          </Pressable>
        </View>

        {cars.map(item => {
          const selected = item.id === draft.categoryId;
          const cents = priceFor(item.vehicleType);
          const minimum = minimumFor(item.vehicleType);
          return <Pressable key={item.id} testID={`passenger-category-${item.id}`} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled: locked }}
            disabled={locked} onPress={() => dispatch(userId, { type: 'category', id: item.id })}
            style={[styles.option, { borderColor: selected ? t.signal : t.border, backgroundColor: selected ? t.signalSoft : t.surface, borderWidth: selected ? 1.5 : 1 }]}>
            <Image source={CAR_IMAGES[item.id as 'sedan' | 'xl']} style={styles.car} resizeMode="contain" accessibilityIgnoresInvertColors />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.h4, { color: t.foreground }]}>{item.name}  <Feather name="user" size={12} color={t.mutedForeground} />
                <Text style={[styles.small, { color: t.mutedForeground }]}>{item.seats}</Text></Text>
              <Text style={[styles.small, { color: t.mutedForeground }]}>{TAGLINES[item.id]}</Text>
              {selected && pickupMinutes != null && !bookingLater ? <Text style={[styles.small, { color: t.foreground }]}>Conductor a {pickupMinutes} min</Text> : null}
            </View>
            <View style={{ alignItems: 'flex-end', gap: 6 }}>
              <Text testID={selected ? 'passenger-quote-total' : undefined} style={[styles.price, { color: t.foreground }]}>
                {cents != null ? formatUsd(cents) : minimum != null ? `Desde ${formatUsd(minimum)}` : '—'}</Text>
              <Feather name={selected ? 'check-circle' : 'circle'} size={18} color={selected ? t.foreground : t.mutedForeground} />
            </View>
          </Pressable>;
        })}

        {road.status === 'loading' ? <Text style={[styles.small, { color: t.mutedForeground }]}>Buscando tu ruta…</Text> : null}
        {road.status !== 'loading' && road.status !== 'ready' && road.message && destination ? <View style={{ gap: 8 }}>
          <Text style={[styles.small, { color: t.destructive }]}>{road.message}</Text>
          <WButton variant="outline" label="Reintentar" onPress={road.retry} /></View> : null}
        {tripKm != null && tripMinutes != null ? <View style={[styles.routeStrip, { backgroundColor: t.signalSoft }]}>
          <View style={styles.inline}>
            <Feather name="git-commit" size={15} color={t.foreground} /><Text style={[styles.h4, { color: t.foreground }]}>{tripKm.toFixed(1)} km</Text>
            <Feather name="clock" size={15} color={t.foreground} style={{ marginLeft: 10 }} /><Text style={[styles.h4, { color: t.foreground }]}>{tripMinutes} min de viaje</Text>
          </View>
          <Text style={[styles.small, { color: t.mutedForeground }]}>Ruta estimada · No es navegación paso a paso</Text>
        </View> : null}

        <Pressable testID="passenger-open-payment" accessibilityRole="button" onPress={() => setOverlay('payment')} style={[styles.payRow, { borderColor: t.border }]}>
          <MaterialCommunityIcons name="cash" size={20} color={t.good} />
          <Text style={[styles.h4, { color: t.foreground, flex: 1 }]}>Efectivo</Text>
          <Feather name="chevron-right" size={18} color={t.mutedForeground} />
        </Pressable>

        {localNotice ? <Pressable testID="passenger-local-notice" onPress={() => setLocalNotice('')} style={[styles.notice, { backgroundColor: t.signalSoft }]}>
          <Feather name="info" size={16} color={t.foreground} /><Text style={[styles.small, { color: t.foreground, flex: 1 }]}>{localNotice}</Text></Pressable> : null}
        {home.notice ? <Pressable testID="passenger-request-expired" accessibilityRole="button" onPress={home.clearNotice} style={[styles.notice, { backgroundColor: t.signalSoft }]}>
          <Feather name="info" size={16} color={t.foreground} />
          <Text accessibilityLiveRegion="polite" style={[styles.small, { color: t.foreground, flex: 1 }]}>{home.notice}</Text></Pressable> : null}
        {error ? <Text selectable accessibilityLiveRegion="polite" style={[styles.small, { color: t.destructive }]}>{error}</Text> : null}
        {draft.uncertain ? <Text style={[styles.small, { color: t.foreground }]}>La respuesta quedó pendiente. Conservamos los mismos datos: reintenta para comprobar esta solicitud sin duplicarla.</Text> : null}

        <WButton testID={reviewing || draft.uncertain ? 'passenger-confirm-trip' : 'passenger-find-ride'} icon="arrow-right"
          label={!destination ? 'Buscar viaje' : bookingLater ? (reviewing ? `Reservar ${category.name}` : 'Buscar viaje')
            : draft.uncertain ? 'Comprobar solicitud' : reviewing ? `Pedir ${category.name}` : 'Buscar viaje'}
          loading={draft.submitting || home.actionLoading}
          disabled={!!destination && !!origin && (road.status !== 'ready' || (reviewing && !bookingLater && !home.tripLoadReady))}
          onPress={primary} style={{ marginTop: 4 }} />
        <View style={[styles.inline, { justifyContent: 'center' }]}>
          <Feather name="lock" size={13} color={t.mutedForeground} />
          <Text style={[styles.small, { color: t.mutedForeground }]}>
            {reviewing && price != null ? `Estimado original ${formatUsd(price)} · Pago en efectivo` : 'Revisa tu estimado antes de pedir'}</Text>
        </View>
        {reviewing ? <Text style={[styles.small, { color: t.mutedForeground, textAlign: 'center' }]}>
          Precio fijo antes de pedir. Si el conductor espera más de 1:50 min al llegar, se cobra $1 por minuto. Si nadie acepta en 5 minutos, la solicitud se cancela sola sin cargo.</Text> : null}
        {!home.tripLoadReady && !home.loading ? <WButton variant="outline" label="Reintentar conexión" onPress={home.retry} /> : null}

        {reservations.length ? <View style={{ gap: 8, marginTop: 8 }}>
          <Text style={[styles.h2, { color: t.foreground }]}>Tus reservas</Text>
          {reservations.map(item => <WCard key={item.id} testID={`reservation-${item.id}`} style={{ gap: 6, padding: 16 }}>
            <View style={styles.between}>
              <Text style={[styles.h4, { color: t.foreground }]}>{dayLabel(new Date(item.scheduled_for))} · {clock(new Date(item.scheduled_for))}</Text>
              <Pressable testID={`reservation-cancel-${item.id}`} onPress={() => void cancelScheduledRide(item.id).then(result => { if (result.error) setLocalError(result.error); refreshLists(); })}>
                <Text style={[styles.chipText, { color: t.foreground }]}>Cancelar</Text></Pressable>
            </View>
            <StopConnector pickup={firstLine(item.pickup_address)} dropoff={firstLine(item.dropoff_address)} pickupLabel={null} dropoffLabel={null} compact />
            <Text style={[styles.small, { color: t.mutedForeground }]}>{item.requested_vehicle_type === 'suv' ? 'Pa’Hora XL' : 'Pa’Hora'}{item.fare_estimate != null ? ` · ${formatUsd(Math.round(Number(item.fare_estimate) * 100))}` : ''}{item.rider_name ? ` · Para ${item.rider_name}` : ''}</Text>
          </WCard>)}
        </View> : null}

        <View style={[styles.promo, { backgroundColor: t.signalSoft }]}>
          <View style={[styles.rowIcon, { backgroundColor: t.surface }]}><Feather name="feather" size={18} color={t.foreground} /></View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.h4, { color: t.foreground }]}>Buenos viajes. Mejores días.</Text>
            <Text style={[styles.small, { color: t.mutedForeground }]}>Viajes con cariño, de la primera milla a la última.</Text>
          </View>
        </View>
        <Pressable onPress={() => { activate(null); onSignOut(); }} style={{ alignSelf: 'center', paddingVertical: 8 }}>
          <Text style={[styles.small, { color: t.mutedForeground }]}>Cerrar sesión</Text></Pressable>
      </View>
    </ScrollView>

    {/* "¿Pa’ dónde vas?" search card */}
    <Modal transparent animationType="fade" visible={!!search} onRequestClose={() => setSearch(null)}>
      <View style={[styles.center, { justifyContent: 'flex-start', paddingTop: insets.top + 60 }]}>
        <View testID="passenger-plan-screen" style={[styles.dialog, { backgroundColor: t.surface, maxHeight: height * .8 }]}>
          <View style={styles.between}>
            <Text accessibilityRole="header" style={[styles.h3, { color: t.foreground, flex: 1 }]}>{search === 'origin' ? '¿Dónde te recogemos?' : '¿Pa’ dónde vas?'}</Text>
            <Pressable testID="passenger-plan-back" accessibilityLabel="Cerrar búsqueda" hitSlop={10} onPress={() => setSearch(null)}><Feather name="x" size={22} color={t.foreground} /></Pressable>
          </View>
          <View style={[styles.searchBox, { borderColor: t.signal }]}>
            <Feather name="search" size={18} color={t.foreground} />
            <TextInput testID={search === 'origin' ? 'plan-origin' : 'plan-destination'} autoFocus value={searchText} onChangeText={setSearchText}
              placeholder="Busca un lugar o dirección" placeholderTextColor={t.mutedForeground} style={[styles.searchInput, { color: t.foreground }]} />
            {searchText ? <Pressable accessibilityLabel="Borrar" hitSlop={8} onPress={() => setSearchText('')}><Feather name="x-circle" size={18} color={t.mutedForeground} /></Pressable> : null}
          </View>
          <Pressable testID="search-pick-on-map" onPress={() => search && openPin(search)} style={styles.inline}>
            <Feather name="map" size={16} color={t.foreground} /><Text style={[styles.chipText, { color: t.foreground }]}>Escoge un punto en el mapa</Text></Pressable>
          <View style={[styles.divider, { backgroundColor: t.border }]} />
          <ScrollView keyboardShouldPersistTaps="handled">
            {searchText.trim().length >= 3 ? <>
              {searching ? <ActivityIndicator style={{ marginTop: 12 }} color={t.mutedForeground} /> : null}
              {results.map((item, index) => <PlaceRow key={`r${index}`} testID={`search-result-${index}`} icon="map-pin" title={firstLine(item.address)} subtitle={rest(item.address)}
                meta={here ? `${km(here, item).toFixed(1)} km` : undefined} onPress={() => search && choose(search, item)} />)}
              {searchError ? <Text style={[styles.small, { color: t.mutedForeground, paddingTop: 10 }]}>{searchError}</Text> : null}
            </> : <>
              {search === 'origin' ? <PlaceRow testID="search-use-location" icon="navigation" title="Usar mi ubicación"
                subtitle={home.pickup?.address ?? (home.locationMessage || 'Te pediremos permiso de ubicación')}
                onPress={() => home.pickup ? choose('origin', home.pickup) : void home.retryLocation()} /> : null}
              {saved.filter(place => place.kind !== 'favorite').map(place => <PlaceRow key={place.id} testID={`search-saved-${place.kind}`} icon={place.kind === 'home' ? 'home' : 'briefcase'}
                title={place.label} subtitle={place.address} onPress={() => search && choose(search, place)} />)}
              {recent.length ? <Text style={[styles.section, { color: t.mutedForeground }]}>RECIENTES</Text> : null}
              {recent.map((item, index) => <PlaceRow key={`h${index}`} testID={`recent-${index}`} icon="clock" title={firstLine(item.address)} subtitle={rest(item.address)}
                onPress={() => search && choose(search, item)} />)}
              <Text style={[styles.section, { color: t.mutedForeground }]}>POPULARES EN PUERTO RICO</Text>
              {POPULAR.map((item, index) => <PlaceRow key={item.title} testID={`popular-${index}`} icon={item.icon} title={item.title} subtitle={item.subtitle}
                onPress={() => search && choose(search, item)} />)}
            </>}
          </ScrollView>
        </View>
      </View>
    </Modal>
    {overlays}
  </View>;
}

function PlaceRow({ icon, title, subtitle, meta, onPress, testID }: {
  icon: keyof typeof Feather.glyphMap; title: string; subtitle?: string; meta?: string; onPress: () => void; testID?: string;
}) {
  const t = useWayrideTheme();
  return <Pressable testID={testID} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.listRow, { borderBottomColor: 'transparent', backgroundColor: pressed ? t.signalSoft : 'transparent' }]}>
    <View style={[styles.rowIcon, { backgroundColor: t.signalSoft }]}><Feather name={icon} size={17} color={t.foreground} /></View>
    <View style={{ flex: 1 }}>
      <Text numberOfLines={1} style={[styles.h4, { color: t.foreground }]}>{title}</Text>
      {subtitle ? <Text numberOfLines={1} style={[styles.small, { color: t.mutedForeground }]}>{subtitle}</Text> : null}
    </View>
    {meta ? <Text style={[styles.small, { color: t.mutedForeground }]}>{meta}</Text> : <Feather name="arrow-up-left" size={16} color={t.mutedForeground} />}
  </Pressable>;
}

const styles = StyleSheet.create({
  panel: { paddingHorizontal: 20, paddingTop: 22, gap: 14 },
  h1: { fontFamily: 'Jakarta-Bold', fontSize: 32, lineHeight: 38, letterSpacing: -0.9 },
  h2: { fontFamily: 'Jakarta-Bold', fontSize: 18 },
  h3: { fontFamily: 'Jakarta-Bold', fontSize: 20 },
  h4: { fontFamily: 'Jakarta-SemiBold', fontSize: 15 },
  lead: { fontFamily: 'Jakarta', fontSize: 15, marginTop: -4 },
  small: { fontFamily: 'Jakarta', fontSize: 12.5, lineHeight: 18 },
  section: { fontFamily: 'Jakarta-SemiBold', fontSize: 11, letterSpacing: 1, paddingTop: 14, paddingBottom: 4 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 14 },
  fieldValue: { fontFamily: 'Jakarta-Medium', fontSize: 16, marginTop: 2 },
  ringDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2.5 },
  squareDot: { width: 11, height: 11, borderRadius: 2 },
  divider: { height: StyleSheet.hairlineWidth, marginHorizontal: 18 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  chipText: { fontFamily: 'Jakarta-SemiBold', fontSize: 13.5 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, paddingVertical: 10, paddingHorizontal: 12 },
  car: { width: 78, height: 52 },
  price: { fontFamily: 'Jakarta-Bold', fontSize: 15 },
  routeStrip: { borderRadius: 14, padding: 14, gap: 4 },
  payRow: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, padding: 12 },
  promo: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, padding: 16, marginTop: 8 },
  rowIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 4, borderRadius: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  mapButton: { position: 'absolute', width: 42, height: 42, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', elevation: 2 },
  center: { flex: 1, backgroundColor: 'rgba(8,19,33,.45)', justifyContent: 'center', padding: 18 },
  dialog: { borderRadius: 22, padding: 20, gap: 12 },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1.5, borderRadius: 14, paddingHorizontal: 14 },
  searchInput: { flex: 1, fontFamily: 'Jakarta-Medium', fontSize: 16, paddingVertical: 12 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontFamily: 'Jakarta-Medium', fontSize: 15 },
  slotGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  slot: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, minWidth: 84, alignItems: 'center' },
  pinCard: { position: 'absolute', left: 14, right: 14, borderRadius: 20, borderWidth: 1, padding: 18, gap: 10 },
  addressBox: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 14 },
});
