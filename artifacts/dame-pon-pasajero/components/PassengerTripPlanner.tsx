import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Keyboard, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppButton } from '@workspace/dame-pon-shared/components/AppButton';
import { LiveRideMap } from '@workspace/dame-pon-shared/components/LiveRideMap';
import { useColors } from '@workspace/dame-pon-shared/hooks/useColors';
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
import { PassengerRideSheet } from './PassengerRideSheet';

type Field = 'origin' | 'destination';
type When = { mode: 'now' } | { mode: 'later'; at: Date };
type Rider = { name: string; phone: string } | null;
type Overlay = null | 'when' | 'schedule' | 'rider' | 'payment' | 'saved';

const km = (a: RoadPoint, b: RoadPoint) => {
  const r = (d: number) => d * Math.PI / 180;
  const h = Math.sin(r(b.latitude - a.latitude) / 2) ** 2 + Math.cos(r(a.latitude)) * Math.cos(r(b.latitude)) * Math.sin(r(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};
const distanceLabel = (value: number) => value < 1 ? `${Math.round(value * 1000)} m` : `${value < 10 ? value.toFixed(1) : Math.round(value)} km`;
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
  const colors = useColors(), insets = useSafeAreaInsets(), { height } = useWindowDimensions();
  const { draft, activate, dispatch } = usePassengerTripPlan();
  const scoped = draft.actorId === userId;
  const stage = scoped ? draft.stage : 'home';
  const origin = scoped ? draft.origin : null, destination = scoped ? draft.destination : null;
  const locked = scoped && (draft.submitting || draft.uncertain);
  const bottomInset = (Platform.OS === 'web' ? 84 : 58 + insets.bottom) + 8;

  const [focus, setFocus] = useState<Field>('destination');
  const [results, setResults] = useState<AddressResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [when, setWhen] = useState<When>({ mode: 'now' });
  const [rider, setRider] = useState<Rider>(null);
  const [riderDraft, setRiderDraft] = useState({ mode: 'me' as 'me' | 'other', name: '', phone: '' });
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [scheduleDay, setScheduleDay] = useState(0);
  const [scheduleTime, setScheduleTime] = useState<Date | null>(null);
  const [afterSchedule, setAfterSchedule] = useState<'plan' | 'review'>('plan');
  const [pin, setPin] = useState<null | { field: Field; start: RoadPoint; point: LocationValue | null; resolving: boolean }>(null);
  const [confirmPoint, setConfirmPoint] = useState<LocationValue | null>(null);
  const [confirmResolving, setConfirmResolving] = useState(false);
  const [nearby, setNearby] = useState<NearbyCar[]>([]);
  const [fareConfig, setFareConfig] = useState<FareConfig | null>(null);
  const [saved, setSaved] = useState<SavedPlace[]>([]);
  const [reservations, setReservations] = useState<ScheduledRide[]>([]);
  const [localError, setLocalError] = useState('');
  const [localNotice, setLocalNotice] = useState('');
  const [showUpcoming, setShowUpcoming] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const submitting = useRef(false);
  const reverseSeq = useRef(0);

  const road = useRoadRoute(`${userId}:planner:${scoped ? draft.requestId : 'empty'}`, origin, destination);
  const fare = useFareQuote(userId, origin, destination, (stage === 'review' || stage === 'confirm') && road.status === 'ready' && !draft.uncertain);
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
  // GPS fills the pickup, like Uber's "Ubicación actual".
  useEffect(() => {
    if (home.pickup && isPuertoRicoPoint(home.pickup)) dispatch(userId, { type: 'gps', point: home.pickup });
  }, [dispatch, home.pickup, userId]);
  // Cars near the pickup on the map and the pickup time, refreshed every 20 s.
  useEffect(() => {
    if (!here || (stage !== 'review' && stage !== 'confirm')) { setNearby([]); return; }
    let alive = true;
    const load = () => void getNearbyDrivers(here).then(cars => { if (alive) setNearby(cars); });
    load();
    const timer = setInterval(load, 20_000);
    return () => { alive = false; clearInterval(timer); };
  }, [here?.latitude, here?.longitude, stage]); // eslint-disable-line react-hooks/exhaustive-deps

  // Address search for the field being edited.
  const query = scoped ? (focus === 'origin' ? draft.originQuery : draft.destinationQuery) : '';
  const selectedForFocus = focus === 'origin' ? origin : destination;
  useEffect(() => {
    if (stage !== 'plan' || selectedForFocus || query.trim().length < 3) { setResults([]); setSearching(false); setSearchError(''); return; }
    const controller = new AbortController();
    setSearching(true); setSearchError('');
    const timer = setTimeout(() => {
      void searchAddresses(query, controller.signal).then(found => {
        if (controller.signal.aborted) return;
        setResults(found); setSearching(false);
        if (!found.length) setSearchError('No encontramos esa dirección. Prueba con otro nombre o fíjala en el mapa.');
      }).catch(() => {
        if (controller.signal.aborted) return;
        setSearching(false); setSearchError('El buscador está lento. Inténtalo otra vez o fija la ubicación en el mapa.');
      });
    }, 350);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query, selectedForFocus, stage]);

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
    return list.slice(0, 8);
  }, [home.history]);

  const go = useCallback((next: 'home' | 'plan' | 'review' | 'confirm') => {
    Keyboard.dismiss(); setLocalError('');
    dispatch(userId, { type: 'stage', stage: next });
  }, [dispatch, userId]);
  const goBack = useCallback(() => {
    if (overlay) { setOverlay(null); return; }
    if (pin) { setPin(null); return; }
    const current = usePassengerTripPlan.getState().draft;
    if (current.uncertain) { go('home'); return; }
    go(current.stage === 'confirm' ? 'review' : current.stage === 'review' ? 'plan' : 'home');
  }, [go, overlay, pin]);
  useEffect(() => {
    if (stage === 'home' && !overlay && !pin) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { goBack(); return true; });
    return () => subscription.remove();
  }, [goBack, overlay, pin, stage]);

  const choose = (field: Field, point: LocationValue) => {
    if (locked) return;
    dispatch(userId, { type: 'select', field, point });
    if (field === 'origin') home.choosePickup(point);
    setResults([]); setLocalError('');
    const state = usePassengerTripPlan.getState().draft;
    if (field === 'origin' && !state.destination) { setFocus('destination'); return; }
    if (field === 'destination' && !state.origin) { setFocus('origin'); return; }
    if (state.origin && state.destination) { setExpanded(false); go('review'); }
  };
  const startPlan = (nextFocus: Field = 'destination') => {
    activate(userId); setFocus(nextFocus);
    if (scoped && draft.uncertain) { go('review'); return; }
    go('plan');
  };
  const openPin = (field: Field) => {
    const start = (field === 'origin' ? origin : destination) ?? home.pickup ?? { latitude: 18.2341, longitude: -66.0485 };
    Keyboard.dismiss();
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
  const pickupMinutes = nearby.length ? Math.min(...nearby.map(car => car.minutesAway)) : null;
  const tripMinutes = road.route ? Math.max(1, Math.round(road.route.durationSeconds / 60)) : null;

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
    if (!recovering && !validity.ready) { setLocalError(validity.error ?? 'Revisa tu viaje antes de confirmar.'); return; }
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
        if (result.errorCode === 'quote_expired') fare.invalidate(snapshot.quote?.id);
      } else if (result?.data) { dispatch(userId, { type: 'reset' }); setRider(null); }
      else dispatch(userId, { type: 'settled' });
    } catch {
      dispatch(userId, { type: 'uncertain' });
      setLocalError('No pudimos confirmar la respuesta. Reintenta la misma solicitud para comprobarla.');
    } finally { submitting.current = false; }
  };

  const error = localError || home.error;
  const notices = <>
    {localNotice ? <Pressable testID="passenger-local-notice" onPress={() => setLocalNotice('')} style={[styles.notice, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <Feather name="calendar" size={18} color={colors.primary} />
      <Text style={[styles.noticeText, { color: colors.foreground }]}>{localNotice}</Text></Pressable> : null}
    {home.notice ? <Pressable testID="passenger-request-expired" accessibilityRole="button" onPress={home.clearNotice}
      style={[styles.notice, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <Feather name="info" size={18} color={colors.primary} />
      <Text accessibilityLiveRegion="polite" style={[styles.noticeText, { color: colors.foreground }]}>{home.notice}</Text></Pressable> : null}
    {error ? <Text selectable accessibilityLiveRegion="polite" style={[styles.error, { color: colors.destructive }]}>{error}</Text> : null}
  </>;
  const chip = (id: string, icon: keyof typeof Feather.glyphMap, label: string, onPress: () => void, active = false) =>
    <Pressable testID={id} accessibilityRole="button" onPress={onPress}
      style={[styles.chip, { backgroundColor: active ? colors.foreground : colors.secondary }]}>
      <Feather name={icon} size={17} color={active ? colors.background : colors.foreground} />
      <Text numberOfLines={1} style={[styles.chipText, { color: active ? colors.background : colors.foreground }]}>{label}</Text>
      <Feather name="chevron-down" size={16} color={active ? colors.background : colors.foreground} /></Pressable>;
  const whenLabel = when.mode === 'now' ? 'Iniciar viaje' : `${dayLabel(when.at)} ${clock(when.at)}`;
  const riderLabel = rider ? `Para ${firstLine(rider.name)}` : 'Para mí';
  const placeRow = (key: string, icon: keyof typeof Feather.glyphMap, title: string, subtitle: string, onPress: () => void, meta?: string) =>
    <Pressable key={key} testID={key} accessibilityRole="button" onPress={onPress} style={[styles.placeRow, { borderBottomColor: colors.border }]}>
      <View style={styles.placeIcon}><Feather name={icon} size={20} color={colors.foreground} />
        {meta ? <Text style={[styles.placeMeta, { color: colors.mutedForeground }]}>{meta}</Text> : null}</View>
      <View style={{ flex: 1 }}><Text numberOfLines={1} style={[styles.placeTitle, { color: colors.foreground }]}>{title}</Text>
        {subtitle ? <Text numberOfLines={1} style={[styles.placeSub, { color: colors.mutedForeground }]}>{subtitle}</Text> : null}</View>
    </Pressable>;

  // ---------- Overlays (Uber's bottom sheets) ----------
  const days = Array.from({ length: 8 }, (_, index) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + index); return d; });
  const slots = (() => {
    const base = days[scheduleDay]; const list: Date[] = [];
    const earliest = Date.now() + 30 * 60_000;
    for (let m = 0; m < 24 * 60; m += 15) {
      const t = new Date(base); t.setMinutes(m);
      if (t.getTime() >= earliest) list.push(t);
    }
    return list;
  })();
  const sheet = (title: string, body: React.ReactNode, footer?: React.ReactNode) =>
    <Modal transparent animationType="slide" visible onRequestClose={() => setOverlay(null)}>
      <Pressable style={styles.backdrop} onPress={() => setOverlay(null)} />
      <View style={[styles.modalSheet, { backgroundColor: colors.background, paddingBottom: insets.bottom + 16 }]}>
        <View style={[styles.grip, { backgroundColor: colors.mutedForeground }]} />
        <Text accessibilityRole="header" style={[styles.modalTitle, { color: colors.foreground }]}>{title}</Text>
        <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: height * .6 }}>{body}</ScrollView>
        {footer}
      </View>
    </Modal>;
  const radioRow = (id: string, icon: keyof typeof Feather.glyphMap, title: string, subtitle: string, checked: boolean, onPress: () => void) =>
    <Pressable testID={id} accessibilityRole="radio" accessibilityState={{ checked }} onPress={onPress}
      style={[styles.radioRow, { borderBottomColor: colors.border }]}>
      <Feather name={icon} size={24} color={colors.foreground} />
      <View style={{ flex: 1 }}><Text style={[styles.placeTitle, { color: colors.foreground }]}>{title}</Text>
        {subtitle ? <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>{subtitle}</Text> : null}</View>
      <Feather name={checked ? 'disc' : 'circle'} size={24} color={colors.foreground} /></Pressable>;

  const overlays = <>
    {overlay === 'when' ? sheet('¿Cuándo necesitas un viaje?', <>
      {radioRow('when-now', 'clock', 'Ahora', 'Pide un viaje, súbete al vehículo y relájate', when.mode === 'now', () => { setWhen({ mode: 'now' }); setOverlay(null); })}
      {radioRow('when-later', 'calendar', 'Más tarde', 'Reserva para más tranquilidad', when.mode === 'later', () => {
        setScheduleDay(0); setScheduleTime(when.mode === 'later' ? when.at : null); setOverlay('schedule');
      })}
    </>) : null}
    {overlay === 'schedule' ? sheet('Elige un horario', <View style={{ gap: 14 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {days.map((d, index) => <Pressable key={d.toISOString()} testID={`schedule-day-${index}`} onPress={() => { setScheduleDay(index); setScheduleTime(null); }}
          style={[styles.dayChip, { backgroundColor: index === scheduleDay ? colors.foreground : colors.secondary }]}>
          <Text style={{ color: index === scheduleDay ? colors.background : colors.foreground, fontFamily: 'Jakarta-SemiBold' }}>{dayLabel(d)}</Text></Pressable>)}
      </ScrollView>
      <View style={styles.slotGrid}>
        {slots.length ? slots.map(t => {
          const active = scheduleTime?.getTime() === t.getTime();
          return <Pressable key={t.toISOString()} testID={`schedule-slot-${t.getHours()}-${t.getMinutes()}`} onPress={() => setScheduleTime(t)}
            style={[styles.slot, { backgroundColor: active ? colors.foreground : colors.secondary }]}>
            <Text style={{ color: active ? colors.background : colors.foreground, fontFamily: 'Jakarta-SemiBold' }}>{clock(t)}</Text></Pressable>;
        }) : <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>Ya no quedan horas para hoy. Escoge otro día.</Text>}
      </View>
      {scheduleTime && tripMinutes ? <Text style={[styles.placeTitle, { color: colors.foreground, textAlign: 'center' }]}>
        Hora de llegada al destino: {clock(new Date(scheduleTime.getTime() + tripMinutes * 60_000))}{'\n'}
        <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>Aproximadamente {tripMinutes} min de viaje</Text></Text> : null}
      <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>Política de reservas de Pa’Hora: cancela gratis antes de que se asigne un conductor. Te buscamos conductor 10 minutos antes de la hora.</Text>
    </View>, <AppButton testID="schedule-continue" label="Continuar" disabled={!scheduleTime} onPress={() => {
      if (!scheduleTime) return;
      setWhen({ mode: 'later', at: scheduleTime }); setOverlay(null);
      if (afterSchedule === 'review' && origin && destination) go('review'); else if (stage === 'home') startPlan();
    }} />) : null}
    {overlay === 'rider' ? sheet('Cambia de usuario', <View>
      {radioRow('rider-me', 'user', 'Para mí', profile.full_name ?? '', riderDraft.mode === 'me', () => setRiderDraft(value => ({ ...value, mode: 'me' })))}
      {radioRow('rider-other', 'user-plus', 'Para otra persona', 'El conductor verá su nombre y la llamará al llegar', riderDraft.mode === 'other', () => setRiderDraft(value => ({ ...value, mode: 'other' })))}
      {riderDraft.mode === 'other' ? <View style={{ gap: 10, paddingVertical: 12 }}>
        <TextInput testID="rider-name" placeholder="Nombre de quien viaja" placeholderTextColor={colors.mutedForeground} value={riderDraft.name}
          onChangeText={name => setRiderDraft(value => ({ ...value, name }))} style={[styles.input, { color: colors.foreground, backgroundColor: colors.secondary }]} />
        <TextInput testID="rider-phone" placeholder="Teléfono (787…)" keyboardType="phone-pad" placeholderTextColor={colors.mutedForeground} value={riderDraft.phone}
          onChangeText={phone => setRiderDraft(value => ({ ...value, phone }))} style={[styles.input, { color: colors.foreground, backgroundColor: colors.secondary }]} />
      </View> : null}
    </View>, <AppButton testID="rider-done" label="Listo" disabled={riderDraft.mode === 'other' && (riderDraft.name.trim().length < 2 || !/^[0-9+() -]{7,20}$/.test(riderDraft.phone.trim()))}
      onPress={() => { setRider(riderDraft.mode === 'other' ? { name: riderDraft.name.trim(), phone: riderDraft.phone.trim() } : null); setOverlay(null); }} />) : null}
    {overlay === 'saved' ? sheet('Ubicaciones guardadas', <View>
      {saved.length ? saved.map(place => <View key={place.id} style={[styles.radioRow, { borderBottomColor: colors.border }]}>
        <Pressable style={{ flex: 1, flexDirection: 'row', gap: 14, alignItems: 'center' }} onPress={() => { setOverlay(null); choose(focus, place); }}>
          <Feather name={place.kind === 'home' ? 'home' : place.kind === 'work' ? 'briefcase' : 'star'} size={22} color={colors.foreground} />
          <View style={{ flex: 1 }}><Text style={[styles.placeTitle, { color: colors.foreground }]}>{place.label}</Text>
            <Text numberOfLines={1} style={[styles.placeSub, { color: colors.mutedForeground }]}>{place.address}</Text></View></Pressable>
        <Pressable accessibilityLabel={`Borrar ${place.label}`} hitSlop={10} onPress={() => void deleteSavedPlace(place.id).then(refreshLists)}>
          <Feather name="trash-2" size={20} color={colors.mutedForeground} /></Pressable>
      </View>) : <Text style={[styles.placeSub, { color: colors.mutedForeground, paddingVertical: 12 }]}>Todavía no tienes ubicaciones guardadas.</Text>}
      {(destination ?? origin) ? <View style={{ gap: 8, paddingTop: 14 }}>
        <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>Guardar «{firstLine((destination ?? origin)!.address)}» como:</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {([['home', 'Casa', 'home'], ['work', 'Trabajo', 'briefcase'], ['favorite', 'Favorito', 'star']] as const).map(([kind, label, icon]) =>
            <Pressable key={kind} testID={`save-place-${kind}`} onPress={() => {
              const place = (destination ?? origin)!;
              void savePlace(userId, { kind, label: kind === 'favorite' ? firstLine(place.address) : label, address: place.address,
                latitude: place.latitude, longitude: place.longitude }).then(result => { if (result.error) setLocalError(result.error); refreshLists(); });
            }} style={[styles.chip, { backgroundColor: colors.secondary }]}>
              <Feather name={icon} size={16} color={colors.foreground} /><Text style={[styles.chipText, { color: colors.foreground }]}>{label}</Text></Pressable>)}
        </View></View> : null}
    </View>) : null}
  </>;

  // ---------- Paga con ----------
  if (overlay === 'payment') return <View testID="passenger-payment-screen" style={[styles.screen, { backgroundColor: colors.background, paddingTop: insets.top + 12 }]}>
    <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: bottomInset + 24, gap: 6 }}>
      <Pressable accessibilityLabel="Cerrar" onPress={() => setOverlay(null)} hitSlop={10}><Feather name="x" size={28} color={colors.foreground} /></Pressable>
      <Text accessibilityRole="header" style={[styles.bigTitle, { color: colors.foreground }]}>Paga con</Text>
      <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Métodos de pago</Text>
      <Pressable testID="passenger-payment-cash" accessibilityRole="radio" accessibilityState={{ checked: true }} onPress={() => setOverlay(null)}
        style={[styles.radioRow, { borderBottomColor: colors.border }]}>
        <View style={[styles.cashIcon]}><MaterialCommunityIcons name="cash" size={26} color="#1B5E20" /></View>
        <Text style={[styles.placeTitle, { color: colors.foreground, flex: 1 }]}>Efectivo</Text>
        <Feather name="check-circle" size={24} color={colors.foreground} /></Pressable>
      <Pressable testID="passenger-payment-add" accessibilityRole="button" onPress={() => setShowUpcoming(value => !value)} style={[styles.radioRow, { borderBottomColor: colors.border }]}>
        <Feather name="plus" size={24} color={colors.foreground} />
        <Text style={[styles.placeTitle, { color: colors.foreground, flex: 1 }]}>Agrega un método de pago</Text>
        <Feather name={showUpcoming ? 'chevron-up' : 'chevron-down'} size={20} color={colors.mutedForeground} /></Pressable>
      {showUpcoming ? UPCOMING_PASSENGER_PAYMENT_METHODS.map(name => <View key={name} style={[styles.radioRow, { borderBottomColor: colors.border, opacity: .6 }]}>
        <Feather name="credit-card" size={22} color={colors.mutedForeground} />
        <Text style={[styles.placeTitle, { color: colors.foreground, flex: 1, fontSize: 15 }]}>{name}</Text>
        <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>Próximamente</Text></View>) : null}
      <Text style={[styles.sectionTitle, { color: colors.foreground, marginTop: 18 }]}>Cupones</Text>
      <View style={[styles.radioRow, { borderBottomColor: colors.border, opacity: .6 }]}>
        <Feather name="tag" size={22} color={colors.mutedForeground} />
        <Text style={[styles.placeTitle, { color: colors.foreground, flex: 1, fontSize: 15 }]}>Agregar código del cupón</Text>
        <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>Próximamente</Text></View>
    </ScrollView>
  </View>;

  // ---------- Fija el punto en el mapa ----------
  if (pin) return <View testID="passenger-pin-screen" style={styles.screen}>
    <View style={StyleSheet.absoluteFill}><LiveRideMap passengerLocation={null} driverLocation={null} pickupLocation={null}
      cameraBottomPadding={260} centerPicker={{ initial: pin.start, onCenterChange: point =>
        resolveCenter(point, (value, resolving) => setPin(current => current ? { ...current, point: value, resolving } : current)) }} /></View>
    <Pressable testID="pin-back" accessibilityLabel="Volver" onPress={() => setPin(null)} style={[styles.roundButton, { top: insets.top + 12, left: 16, backgroundColor: colors.background }]}>
      <Feather name="arrow-left" size={24} color={colors.foreground} /></Pressable>
    <Pressable testID="pin-recenter" accessibilityLabel="Ir a mi ubicación" onPress={() => {
      void home.retryLocation();
      if (home.pickup) setPin(current => current ? { ...current, start: { latitude: home.pickup!.latitude + 1e-7 * Math.random(), longitude: home.pickup!.longitude } } : current);
    }} style={[styles.roundButton, { bottom: bottomInset + 200, right: 16, backgroundColor: colors.background }]}>
      <MaterialCommunityIcons name="crosshairs-gps" size={24} color={colors.foreground} /></Pressable>
    <View style={[styles.bottomCard, { bottom: bottomInset, backgroundColor: colors.background }]}>
      <View style={[styles.grip, { backgroundColor: colors.mutedForeground }]} />
      <Text style={[styles.modalTitle, { color: colors.foreground, marginBottom: 2 }]}>{pin.field === 'origin' ? 'Fija el punto de recolección' : 'Fija el destino'}</Text>
      <Text style={[styles.placeSub, { color: colors.mutedForeground, textAlign: 'center' }]}>Arrastra el mapa para mover el marcador</Text>
      <View style={[styles.addressBox, { backgroundColor: colors.secondary }]}>
        <View style={[styles.dot, { backgroundColor: colors.foreground }]} />
        <Text numberOfLines={1} style={[styles.placeTitle, { color: colors.foreground, flex: 1 }]}>{pin.resolving ? 'Buscando la dirección…' : pin.point?.address ?? 'Mueve el mapa'}</Text>
        {pin.resolving ? <ActivityIndicator color={colors.mutedForeground} /> : <Feather name="search" size={18} color={colors.mutedForeground} />}
      </View>
      <AppButton testID="pin-confirm" label={pin.field === 'origin' ? 'Confirmar punto de recolección' : 'Confirmar destino'}
        disabled={pin.resolving || !pin.point} onPress={() => { const value = pin.point; const field = pin.field; setPin(null); if (value) choose(field, value); }} />
    </View>
  </View>;

  // ---------- Planifica tu viaje ----------
  if (stage === 'plan') {
    const fieldInput = (field: Field) => {
      const value = scoped ? (field === 'origin' ? draft.originQuery : draft.destinationQuery) : '';
      return <View style={styles.fieldRow}>
        <TextInput testID={field === 'origin' ? 'plan-origin' : 'plan-destination'} value={value} editable={!locked}
          autoFocus={field === focus} onFocus={() => setFocus(field)} selectTextOnFocus
          placeholder={field === 'origin' ? '¿Dónde te recogemos?' : '¿A dónde vas?'} placeholderTextColor={colors.mutedForeground}
          onChangeText={text => { setFocus(field); dispatch(userId, { type: 'edit', field, text }); }}
          style={[styles.fieldInput, { color: colors.foreground }]} />
        {value ? <Pressable accessibilityLabel="Borrar" hitSlop={8} onPress={() => { setFocus(field); dispatch(userId, { type: 'edit', field, text: '' }); }}>
          <Feather name="x-circle" size={20} color={colors.mutedForeground} /></Pressable> : null}
      </View>;
    };
    const typing = query.trim().length >= 3 && !selectedForFocus;
    return <View testID="passenger-plan-screen" style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.planHeader, { paddingTop: insets.top + 10 }]}>
        <Pressable testID="passenger-plan-back" accessibilityLabel="Volver" onPress={goBack} hitSlop={10}><Feather name="arrow-left" size={26} color={colors.foreground} /></Pressable>
        <Text accessibilityRole="header" style={[styles.headerTitle, { color: colors.foreground }]}>Planifica tu viaje</Text>
        <View style={{ width: 26 }} />
      </View>
      <View style={styles.chipRow}>
        {chip('plan-when', when.mode === 'now' ? 'clock' : 'calendar', whenLabel, () => { setAfterSchedule('plan'); setOverlay('when'); }, when.mode === 'later')}
        {chip('plan-rider', 'user', riderLabel, () => { setRiderDraft({ mode: rider ? 'other' : 'me', name: rider?.name ?? '', phone: rider?.phone ?? '' }); setOverlay('rider'); }, !!rider)}
      </View>
      <View style={[styles.routeBox, { borderColor: colors.foreground }]}>
        <View style={styles.routeRail}>
          <View style={[styles.railDot, { borderColor: colors.foreground }]} /><View style={[styles.railLine, { backgroundColor: colors.foreground }]} />
          <View style={[styles.railSquare, { backgroundColor: colors.foreground }]} />
        </View>
        <View style={{ flex: 1 }}>{fieldInput('origin')}<View style={[styles.divider, { backgroundColor: colors.border }]} />{fieldInput('destination')}</View>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: bottomInset + 24 }}>
        <View style={{ paddingHorizontal: 20 }}>{notices}</View>
        {typing ? <>
          {searching ? <ActivityIndicator style={{ marginTop: 16 }} color={colors.mutedForeground} /> : null}
          {results.map((item, index) => placeRow(`search-result-${index}`, 'map-pin', firstLine(item.address), rest(item.address), () => choose(focus, item),
            here ? distanceLabel(km(here, item)) : undefined))}
          {searchError ? <Text style={[styles.placeSub, { color: colors.mutedForeground, paddingHorizontal: 20, paddingTop: 12 }]}>{searchError}</Text> : null}
        </> : <>
          {focus === 'origin' && home.pickup ? placeRow('use-current-location', 'navigation', 'Ubicación actual', home.pickup.address, () => choose('origin', home.pickup!)) : null}
          {focus === 'origin' && !home.pickup ? placeRow('find-current-location', 'navigation', 'Usar mi ubicación actual', home.locationMessage || 'Activa la ubicación del teléfono', () => void home.retryLocation()) : null}
          {saved.filter(place => place.kind !== 'favorite').map(place => placeRow(`saved-${place.kind}`, place.kind === 'home' ? 'home' : 'briefcase', place.label, place.address, () => choose(focus, place)))}
          {recent.map((item, index) => placeRow(`recent-${index}`, 'clock', firstLine(item.address), rest(item.address), () => choose(focus, item),
            here ? distanceLabel(km(here, item)) : undefined))}
        </>}
        {placeRow('plan-set-on-map', 'map-pin', 'Establece la ubicación en el mapa', '', () => openPin(focus))}
        {placeRow('plan-saved-places', 'star', 'Ubicaciones guardadas', saved.length ? `${saved.length} guardada(s)` : 'Casa, Trabajo y favoritos', () => setOverlay('saved'))}
      </ScrollView>
      {overlays}
    </View>;
  }

  // ---------- Elige un viaje / Confirma el punto de partida ----------
  if (stage === 'review' || stage === 'confirm') {
    const confirming = stage === 'confirm';
    const sheetFraction = expanded ? .85 : .5;
    const mapPadding = Math.round((height - bottomInset) * sheetFraction) + bottomInset;
    const price = priceFor(categoryVehicleType(draft.categoryId));
    const bookingLater = when.mode === 'later';
    return <View testID={confirming ? 'passenger-confirm-screen' : 'passenger-review-screen'} style={styles.screen}>
      <View style={StyleSheet.absoluteFill}>
        {confirming
          ? <LiveRideMap passengerLocation={null} driverLocation={null} pickupLocation={null} cameraBottomPadding={300}
              centerPicker={origin ? { initial: origin, onCenterChange: point => {
                if (origin && km(point, origin) < 0.012) { setConfirmPoint(null); setConfirmResolving(false); return; }
                resolveCenter(point, (value, resolving) => { setConfirmPoint(value); setConfirmResolving(resolving); });
              } } : null} />
          : <LiveRideMap passengerLocation={null} driverLocation={null} pickupLocation={origin} route={road.route}
              routePoints={origin && destination ? { origin, destination } : null} nearbyCars={nearby} cameraBottomPadding={mapPadding} />}
      </View>
      <Pressable testID="passenger-review-back" accessibilityLabel="Volver" onPress={goBack}
        style={[styles.roundButton, { top: insets.top + 12, left: 16, backgroundColor: colors.background }]}>
        <Feather name="arrow-left" size={24} color={colors.foreground} /></Pressable>
      {!confirming ? <Pressable testID="passenger-edit-addresses" onPress={() => go('plan')}
        style={[styles.routePill, { top: insets.top + 12, backgroundColor: colors.background }]}>
        <Text numberOfLines={1} style={[styles.placeSub, { color: colors.mutedForeground }]}>● {origin ? firstLine(origin.address) : 'Recogida'}</Text>
        <Text numberOfLines={1} style={[styles.placeTitle, { color: colors.foreground }]}>{destination ? firstLine(destination.address) : 'Destino'}</Text>
      </Pressable> : <View style={[styles.routePill, { top: insets.top + 12, backgroundColor: colors.foreground }]}>
        <Text numberOfLines={1} style={[styles.placeTitle, { color: colors.background }]}>Inicio de viaje en {firstLine((confirmPoint ?? origin)?.address ?? '')}</Text>
      </View>}
      {confirming ? <View style={[styles.bottomCard, { bottom: bottomInset, backgroundColor: colors.background }]}>
        <View style={[styles.grip, { backgroundColor: colors.mutedForeground }]} />
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text accessibilityRole="header" style={[styles.modalTitle, { color: colors.foreground, flex: 1 }]}>Confirma el punto de partida</Text>
          <Pressable testID="confirm-search" accessibilityLabel="Buscar otra dirección" onPress={() => { setFocus('origin'); go('plan'); }} hitSlop={10}>
            <Feather name="search" size={22} color={colors.foreground} /></Pressable>
        </View>
        <View style={[styles.selectedCard, { borderColor: colors.foreground }]}>
          <Text numberOfLines={1} style={[styles.placeTitle, { color: colors.foreground }]}>{confirmResolving ? 'Buscando la dirección…' : firstLine((confirmPoint ?? origin)?.address ?? '')}</Text>
          <Text numberOfLines={1} style={[styles.placeSub, { color: colors.mutedForeground }]}>{confirmPoint ? `Cerca de ${firstLine(origin?.address ?? '')}` : rest(origin?.address ?? '') || 'Arrastra el mapa si el punto exacto es otro'}</Text>
        </View>
        {notices}
        <AppButton testID="passenger-confirm-trip" label={bookingLater ? `Reservar ${category.name}` : draft.uncertain ? 'Comprobar solicitud' : 'Confirma el inicio de viaje'}
          loading={draft.submitting || home.actionLoading || (!!confirmPoint && road.status === 'loading')}
          disabled={confirmResolving || (!bookingLater && !home.tripLoadReady) || road.status !== 'ready'}
          onPress={() => {
            if (confirmPoint) { choose('origin', confirmPoint); setConfirmPoint(null); dispatch(userId, { type: 'stage', stage: 'confirm' }); return; }
            void submit();
          }} />
        {confirmPoint ? <Text style={[styles.placeSub, { color: colors.mutedForeground, textAlign: 'center' }]}>Toca para usar este punto; volveremos a calcular el precio.</Text> : null}
      </View> : <PassengerRideSheet expanded={expanded} onExpandedChange={setExpanded} bottomInset={bottomInset}
        title={bookingLater ? 'Reservar un viaje' : 'Elige un viaje'}
        footer={<View style={{ gap: 10 }}>
          <Pressable testID="passenger-open-payment" accessibilityRole="button" onPress={() => setOverlay('payment')} style={styles.paymentRow}>
            <View style={styles.cashIcon}><MaterialCommunityIcons name="cash" size={24} color="#1B5E20" /></View>
            <Text style={[styles.placeTitle, { color: colors.foreground, flex: 1 }]}>Efectivo</Text>
            <Feather name="chevron-right" size={22} color={colors.foreground} /></Pressable>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><AppButton testID="passenger-choose-ride" label={`${bookingLater ? 'Reservar' : 'Elegir'} ${category.name}`}
              disabled={road.status !== 'ready' || locked && !draft.uncertain}
              onPress={() => { setConfirmPoint(null); go('confirm'); }} /></View>
            <Pressable testID="passenger-schedule" accessibilityLabel="Reservar para más tarde" onPress={() => { setAfterSchedule('review'); setScheduleDay(0); setScheduleTime(null); setOverlay('schedule'); }}
              style={[styles.calendarButton, { backgroundColor: colors.secondary }]}><Feather name="calendar" size={24} color={colors.foreground} /></Pressable>
          </View>
        </View>}>
        {road.status === 'loading' ? <Text style={[styles.placeSub, { color: colors.mutedForeground, textAlign: 'center' }]}>Calculando la ruta…</Text> : null}
        {road.status !== 'loading' && road.status !== 'ready' && road.message ? <View style={{ gap: 8 }}>
          <Text style={[styles.error, { color: colors.destructive }]}>{road.message}</Text>
          <AppButton label="Reintentar" variant="secondary" onPress={road.retry} /></View> : null}
        {SUPPORTED_PASSENGER_CATEGORIES.map(item => {
          const selected = item.id === draft.categoryId;
          const cents = priceFor(item.vehicleType);
          const startAt = bookingLater ? when.at : new Date(Date.now() + (pickupMinutes ?? 0) * 60_000);
          const eta = bookingLater ? `Hora de inicio: ${dayLabel(when.at)} ${clock(when.at)}`
            : pickupMinutes != null && tripMinutes != null ? `${clock(new Date(startAt.getTime() + tripMinutes * 60_000))} · ${pickupMinutes} min`
            : 'Te buscamos el conductor más cercano';
          return <Pressable key={item.id} testID={`passenger-category-${item.id}`} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled: locked }}
            disabled={locked} onPress={() => dispatch(userId, { type: 'category', id: item.id })}
            style={[styles.category, { borderColor: selected ? colors.foreground : 'transparent' }]}>
            <MaterialCommunityIcons name={item.id === 'xl' ? 'van-passenger' : 'car-side'} size={52} color={colors.foreground} />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={[styles.categoryName, { color: colors.foreground }]}>{item.name}  <Feather name="user" size={15} color={colors.foreground} />{item.seats}</Text>
              <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>{eta}</Text>
              {item.id === 'xl' ? <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>{item.detail}</Text>
                : selected && !bookingLater && pickupMinutes != null ? <View style={[styles.badge, { backgroundColor: '#2E5BBA' }]}><Feather name="zap" size={13} color="#FFFFFF" /><Text style={styles.badgeText}>Más rápido</Text></View> : null}
            </View>
            <Text testID={selected ? 'passenger-quote-total' : undefined} style={[styles.price, { color: colors.foreground }]}>{cents != null ? formatUsd(cents) : '—'}</Text>
          </Pressable>;
        })}
        {rider ? <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>Viaja: {rider.name} · {rider.phone}</Text> : null}
        <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>Precio fijo antes de pedir. Si el conductor espera más de 1:50 min al llegar, se cobra $1 por minuto. Si nadie acepta en 5 minutos, la solicitud se cancela sola sin cargo.</Text>
        {!pickupMinutes && !bookingLater ? <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>Ahora mismo no vemos conductores cerca, pero puedes pedir igual: avisamos a los que se conecten.</Text> : null}
        {draft.uncertain ? <Text style={[styles.placeSub, { color: colors.foreground }]}>La respuesta quedó pendiente. Conservamos los mismos datos: reintenta para comprobar esta solicitud sin duplicarla.</Text> : null}
        {notices}
        {price == null && road.status === 'ready' ? <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>Cargando precios…</Text> : null}
      </PassengerRideSheet>}
      {overlays}
    </View>;
  }

  // ---------- Inicio (como Uber) ----------
  const firstName = profile.full_name?.trim().split(' ')[0] || 'de nuevo';
  return <View testID="passenger-home-screen" style={[styles.screen, { backgroundColor: colors.background }]}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: insets.top + 14, paddingBottom: bottomInset + 24, paddingHorizontal: 20, gap: 18 }}>
      <View style={styles.homeTop}>
        <Pressable testID="passenger-home-location" onPress={() => startPlan('origin')} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
          <View style={[styles.blueDot]} />
          <Text numberOfLines={1} style={[styles.placeTitle, { color: colors.foreground, flexShrink: 1 }]}>{home.pickup ? firstLine(home.pickup.address) : 'Buscando tu ubicación…'}</Text>
          <Feather name="chevron-down" size={18} color={colors.foreground} /></Pressable>
        <Pressable accessibilityLabel="Cerrar sesión" onPress={() => { activate(null); onSignOut(); }} hitSlop={10}>
          <Feather name="log-out" size={20} color={colors.mutedForeground} /></Pressable>
      </View>
      <Text style={[styles.bigTitle, { color: colors.foreground }]}>Hola, {firstName}</Text>
      <Pressable testID="passenger-start-plan" accessibilityRole="button" onPress={() => startPlan()} style={[styles.searchPill, { backgroundColor: colors.secondary }]}>
        <Feather name="search" size={26} color={colors.foreground} />
        <Text style={[styles.searchText, { color: colors.foreground }]}>{scoped && draft.uncertain ? 'Revisar solicitud pendiente' : '¿A dónde vas?'}</Text>
        <Pressable testID="passenger-later" accessibilityRole="button" onPress={() => { setAfterSchedule('plan'); setScheduleDay(0); setScheduleTime(null); setOverlay('schedule'); }}
          style={[styles.laterButton, { backgroundColor: colors.background }]}>
          <Feather name="calendar" size={18} color={colors.foreground} /><Text style={[styles.chipText, { color: colors.foreground }]}>Más tarde</Text></Pressable>
      </Pressable>
      {notices}
      {home.loading ? <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>Cargando tus viajes…</Text> : null}
      {!home.tripLoadReady && !home.loading ? <AppButton label="Reintentar conexión" variant="secondary" onPress={home.retry} /> : null}
      {recent.length ? <View style={[styles.recentCard, { borderColor: colors.border }]}>
        {recent.slice(0, 2).map((item, index) => <Pressable key={item.address} testID={`home-recent-${index}`} onPress={() => { activate(userId); setFocus('destination'); choose('destination', item); if (!usePassengerTripPlan.getState().draft.origin) go('plan'); }}
          style={[styles.recentRow, index === 0 && recent.length > 1 ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border } : null]}>
          <View style={[styles.recentIcon, { backgroundColor: colors.secondary }]}><Feather name="clock" size={20} color={colors.foreground} /></View>
          <View style={{ flex: 1 }}><Text numberOfLines={1} style={[styles.placeTitle, { color: colors.foreground }]}>{firstLine(item.address)}</Text>
            <Text numberOfLines={1} style={[styles.placeSub, { color: colors.mutedForeground }]}>{rest(item.address)}</Text></View>
          <Feather name="chevron-right" size={20} color={colors.mutedForeground} /></Pressable>)}
      </View> : null}
      <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Para ti</Text>
      <View style={styles.tiles}>
        {([
          ['tile-ride', 'car-side', 'Viaje', () => { dispatch(userId, { type: 'category', id: 'sedan' }); startPlan(); }],
          ['tile-reserve', 'calendar-clock', 'Reserva', () => { setAfterSchedule('plan'); setScheduleDay(0); setScheduleTime(null); setOverlay('schedule'); }],
          ['tile-xl', 'van-passenger', 'XL (6)', () => { dispatch(userId, { type: 'category', id: 'xl' }); startPlan(); }],
        ] as const).map(([id, icon, label, onPress]) => <Pressable key={id} testID={id} onPress={onPress} style={styles.tile}>
          <View style={[styles.tileCircle, { backgroundColor: colors.secondary }]}><MaterialCommunityIcons name={icon} size={40} color={colors.foreground} /></View>
          <Text style={[styles.placeTitle, { color: colors.foreground, textAlign: 'center' }]}>{label}</Text></Pressable>)}
      </View>
      {reservations.length ? <View style={{ gap: 8 }}>
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Tus reservas</Text>
        {reservations.map(item => <View key={item.id} testID={`reservation-${item.id}`} style={[styles.reservation, { borderColor: colors.border }]}>
          <Feather name="calendar" size={20} color={colors.foreground} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.placeTitle, { color: colors.foreground }]}>{dayLabel(new Date(item.scheduled_for))} · {clock(new Date(item.scheduled_for))}</Text>
            <Text numberOfLines={1} style={[styles.placeSub, { color: colors.mutedForeground }]}>{firstLine(item.pickup_address)} → {firstLine(item.dropoff_address)}</Text>
            <Text style={[styles.placeSub, { color: colors.mutedForeground }]}>{item.requested_vehicle_type === 'suv' ? 'Pa’Hora XL' : 'Pa’Hora'}{item.fare_estimate != null ? ` · ${formatUsd(Math.round(Number(item.fare_estimate) * 100))}` : ''}{item.rider_name ? ` · Para ${item.rider_name}` : ''}</Text>
          </View>
          <Pressable testID={`reservation-cancel-${item.id}`} onPress={() => void cancelScheduledRide(item.id).then(result => { if (result.error) setLocalError(result.error); refreshLists(); })}
            style={[styles.cancelChip, { borderColor: colors.border }]}><Text style={[styles.placeSub, { color: colors.foreground }]}>Cancelar</Text></Pressable>
        </View>)}
      </View> : null}
      <View style={[styles.safety, { backgroundColor: colors.secondary }]}>
        <Feather name="shield" size={22} color={colors.primary} />
        <Text style={[styles.placeSub, { color: colors.foreground, flex: 1 }]}>Cada viaje tiene PIN, precio fijo y chat con tu conductor. Comparte tu viaje desde el botón Seguridad.</Text>
      </View>
    </ScrollView>
    {overlays}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  notice: { flexDirection: 'row', gap: 10, alignItems: 'center', borderWidth: 1, borderRadius: 14, padding: 12, marginTop: 8 },
  noticeText: { flex: 1, fontFamily: 'Jakarta-Medium', fontSize: 14, lineHeight: 20 },
  error: { fontFamily: 'Jakarta-Medium', fontSize: 14, lineHeight: 20, marginTop: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 11, maxWidth: 220 },
  chipText: { fontFamily: 'Jakarta-SemiBold', fontSize: 15, flexShrink: 1 },
  chipRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 20, paddingBottom: 14 },
  planHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 16 },
  headerTitle: { fontFamily: 'Jakarta-Bold', fontSize: 22 },
  bigTitle: { fontFamily: 'Jakarta-Bold', fontSize: 30 },
  sectionTitle: { fontFamily: 'Jakarta-Bold', fontSize: 22 },
  routeBox: { flexDirection: 'row', marginHorizontal: 20, borderWidth: 2, borderRadius: 16, paddingVertical: 4, paddingRight: 12, marginBottom: 6 },
  routeRail: { width: 40, alignItems: 'center', paddingVertical: 18 },
  railDot: { width: 14, height: 14, borderRadius: 7, borderWidth: 4 },
  railLine: { width: 2, flex: 1, marginVertical: 3 },
  railSquare: { width: 12, height: 12, borderRadius: 2 },
  fieldRow: { flexDirection: 'row', alignItems: 'center', minHeight: 50, gap: 8 },
  fieldInput: { flex: 1, fontFamily: 'Jakarta-Medium', fontSize: 17, paddingVertical: 10 },
  divider: { height: StyleSheet.hairlineWidth },
  placeRow: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  placeIcon: { width: 44, alignItems: 'center', gap: 3 },
  placeMeta: { fontFamily: 'Jakarta', fontSize: 11 },
  placeTitle: { fontFamily: 'Jakarta-SemiBold', fontSize: 16 },
  placeSub: { fontFamily: 'Jakarta', fontSize: 13, lineHeight: 19 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,.55)' },
  modalSheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 10, gap: 12 },
  grip: { alignSelf: 'center', width: 42, height: 4, borderRadius: 8, marginBottom: 6, opacity: .6 },
  modalTitle: { fontFamily: 'Jakarta-Bold', fontSize: 21, textAlign: 'center', marginBottom: 6 },
  radioRow: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  input: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontFamily: 'Jakarta-Medium', fontSize: 16 },
  dayChip: { borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10 },
  slotGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  slot: { borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, minWidth: 86, alignItems: 'center' },
  cashIcon: { width: 40, height: 40, borderRadius: 8, backgroundColor: '#C5E1A5', alignItems: 'center', justifyContent: 'center' },
  roundButton: { position: 'absolute', width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', elevation: 4,
    shadowColor: '#000', shadowOpacity: .3, shadowRadius: 6 },
  bottomCard: { position: 'absolute', left: 0, right: 0, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingTop: 10, gap: 14 },
  addressBox: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 16 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  routePill: { position: 'absolute', left: 80, right: 24, borderRadius: 26, paddingHorizontal: 18, paddingVertical: 10, alignItems: 'center', elevation: 4 },
  selectedCard: { borderWidth: 2, borderRadius: 16, padding: 16, gap: 4 },
  paymentRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 4 },
  calendarButton: { width: 58, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  category: { flexDirection: 'row', alignItems: 'center', gap: 14, borderWidth: 2, borderRadius: 18, padding: 12 },
  categoryName: { fontFamily: 'Jakarta-Bold', fontSize: 19 },
  price: { fontFamily: 'Jakarta-Bold', fontSize: 19 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { color: '#FFFFFF', fontFamily: 'Jakarta-SemiBold', fontSize: 13 },
  homeTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  blueDot: { width: 14, height: 14, borderRadius: 7, backgroundColor: '#3B82F6', borderWidth: 2, borderColor: '#FFFFFF' },
  searchPill: { flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 34, paddingLeft: 20, paddingRight: 8, minHeight: 68 },
  searchText: { flex: 1, fontFamily: 'Jakarta-Bold', fontSize: 21 },
  laterButton: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 26, paddingHorizontal: 14, paddingVertical: 12 },
  recentCard: { borderWidth: 1, borderRadius: 20, overflow: 'hidden' },
  recentRow: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14 },
  recentIcon: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  tiles: { flexDirection: 'row', gap: 12 },
  tile: { flex: 1, alignItems: 'center', gap: 8 },
  tileCircle: { width: 86, height: 86, borderRadius: 43, alignItems: 'center', justifyContent: 'center' },
  reservation: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 16, padding: 12 },
  cancelChip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  safety: { flexDirection: 'row', gap: 12, alignItems: 'center', borderRadius: 16, padding: 14 },
});
