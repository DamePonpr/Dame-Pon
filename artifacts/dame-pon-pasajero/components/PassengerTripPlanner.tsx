import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Keyboard, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppButton } from '@workspace/dame-pon-shared/components/AppButton';
import { BrandMark } from '@workspace/dame-pon-shared/components/BrandMark';
import GoogleTextInput from '@workspace/dame-pon-shared/components/GoogleTextInput';
import { LiveRideMap } from '@workspace/dame-pon-shared/components/LiveRideMap';
import { RideCard } from '@workspace/dame-pon-shared/components/RideCard';
import { RoadRouteCard } from '@workspace/dame-pon-shared/components/RoadRouteCard';
import { useColors } from '@workspace/dame-pon-shared/hooks/useColors';
import { useFareQuote } from '@workspace/dame-pon-shared/hooks/useFareQuote';
import { useRoadRoute } from '@workspace/dame-pon-shared/hooks/useRoadRoute';
import { isPuertoRicoPoint } from '@workspace/dame-pon-shared/lib/roadRouting';
import { SUPPORTED_PASSENGER_CATEGORIES, CREDIT_PAYMENT_ENABLED, OFFERED_PASSENGER_PAYMENT_METHODS, UPCOMING_PASSENGER_PAYMENT_METHODS, validatePassengerTripPlan } from '@workspace/dame-pon-shared/lib/passengerTripPlan';
import { getAvailableRideCategories, getMyCredit, type PassengerCredit } from '@workspace/dame-pon-shared/lib/rideService';
import type { Profile } from '@workspace/dame-pon-shared/context/AuthContext';
import type { LocationValue } from '@workspace/dame-pon-shared/types/type';
import type { usePassengerHome } from '@/hooks/usePassengerHome';
import type { PassengerRequestSnapshot } from '@/lib/passenger-trip-draft';
import { usePassengerTripPlan } from '@/store/passenger-trip-plan';
import { PassengerRideSheet } from './PassengerRideSheet';
import { FareEstimateCard } from '@workspace/dame-pon-shared/components/FareEstimateCard';

export function PassengerTripPlanner({ userId, profile, home, onSignOut }: {
  userId: string; profile: Profile; home: ReturnType<typeof usePassengerHome>; onSignOut: () => void;
}) {
  const colors = useColors(), insets = useSafeAreaInsets(), { height } = useWindowDimensions();
  const { draft, activate, dispatch } = usePassengerTripPlan();
  const [expanded, setExpanded] = useState(false), [localError, setLocalError] = useState('');
  const [availability, setAvailability] = useState<{
    loading: boolean; status: string; categories: Array<{ vehicleType: string; minimumSeatCapacity: number; maximumSeatCapacity: number; availableVehicleCount: number }>;
    checkedAt: string | null; error: string;
  }>({ loading: false, status: 'unavailable', categories: [], checkedAt: null, error: '' });
  const [availabilityClock, setAvailabilityClock] = useState(Date.now());
  const [credit, setCredit] = useState<PassengerCredit | null>(null);
  const [showUpcoming, setShowUpcoming] = useState(false);
  const explicitlyRequestedGps = useRef(false), submitting = useRef(false);
  const availabilityGeneration = useRef(0);
  const scoped = draft.actorId === userId;
  const stage = scoped ? draft.stage : 'home';
  const origin = scoped ? draft.origin : null, destination = scoped ? draft.destination : null;
  const locked = scoped && (draft.submitting || draft.uncertain);
  const bottomInset = (Platform.OS === 'web' ? 84 : 58 + insets.bottom) + 8;
  const road = useRoadRoute(`${userId}:planner:${scoped ? draft.requestId : 'empty'}`, origin, destination);
  const availabilityKey = JSON.stringify([userId, origin?.latitude, origin?.longitude, destination?.latitude, destination?.longitude, stage]);
  const availabilityKeyRef = useRef(availabilityKey);
  availabilityKeyRef.current = availabilityKey;
  useEffect(() => {
    if (stage !== 'review' || road.status !== 'ready' || !origin || !destination) {
      setAvailability({ loading: false, status: 'unavailable', categories: [], checkedAt: null, error: '' });
      return;
    }
    let current = true;
    const generation = ++availabilityGeneration.current;
    setAvailability({ loading: true, status: 'unavailable', categories: [], checkedAt: null, error: '' });
    void getAvailableRideCategories(origin, destination).then(result => {
      if (!current || generation !== availabilityGeneration.current || availabilityKeyRef.current !== availabilityKey) return;
      setAvailability({
        loading: false,
        status: result.data?.status ?? 'unavailable',
        categories: result.data?.categories ?? [],
        checkedAt: result.data?.checkedAt ?? null,
        error: result.error ?? '',
      });
    }).catch(error => {
      if (current && generation === availabilityGeneration.current && availabilityKeyRef.current === availabilityKey) setAvailability({ loading: false, status: 'unavailable', categories: [], checkedAt: null,
        error: error instanceof Error ? error.message : 'No pudimos verificar opciones disponibles.' });
    });
    return () => { current = false; if (generation === availabilityGeneration.current) availabilityGeneration.current++; };
  // The request key also fences results from edited endpoints and stale routes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availabilityKey, road.status]);
  useEffect(() => {
    if (stage !== 'review') return;
    const timer = setInterval(() => setAvailabilityClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [stage]);
  const checkedAtMs = availability.checkedAt ? Date.parse(availability.checkedAt) : NaN;
  const availabilityFresh = availability.status === 'available' && Number.isFinite(checkedAtMs)
    && checkedAtMs <= availabilityClock && availabilityClock - checkedAtMs < 30_000;
  const visibleCategories = availabilityFresh
    ? SUPPORTED_PASSENGER_CATEGORIES.flatMap(category => availability.categories.some(item =>
        item.vehicleType === category.vehicleType && item.availableVehicleCount > 0)
        ? [category] : [])
    : [];
  const selectedCategoryAvailable = visibleCategories.some(category => category.id === draft.categoryId);
  const fare = useFareQuote(userId, origin, destination,
    stage === 'review' && road.status === 'ready' && selectedCategoryAvailable && !draft.uncertain);
  const validity = validatePassengerTripPlan({ userId, origin, destination, route: road.route,
    categoryId: draft.categoryId, paymentMethod: draft.paymentMethod, quotesRequired: fare.required,
    quote: fare.quote, quoteValidUntil: fare.quoteValidUntil });

  useEffect(() => { activate(userId); }, [activate, userId]);
  // "Fiar el viaje" is offered only with an admin-approved limit; the server re-checks it.
  useEffect(() => {
    if (stage !== 'review' || !CREDIT_PAYMENT_ENABLED) return;
    let current = true;
    void getMyCredit().then(result => { if (current) setCredit(result.data); }).catch(() => undefined);
    return () => { current = false; };
  }, [stage, userId]);
  const money = (cents: number) => new Intl.NumberFormat('es-PR', { style: 'currency', currency: 'USD' }).format(cents / 100);
  const creditUsable = !!credit?.active && credit.availableCents > 0;
  useEffect(() => {
    if (scoped && draft.paymentMethod === 'credit' && (!CREDIT_PAYMENT_ENABLED || (credit && !creditUsable)) && !locked) dispatch(userId, { type: 'payment', id: 'cash' });
  }, [credit, creditUsable, dispatch, draft.paymentMethod, locked, scoped, userId]);
  useEffect(() => {
    if (!home.pickup || !isPuertoRicoPoint(home.pickup)) return;
    if (explicitlyRequestedGps.current) {
      explicitlyRequestedGps.current = false;
      dispatch(userId, { type: 'select', field: 'origin', point: home.pickup });
    } else dispatch(userId, { type: 'gps', point: home.pickup });
  }, [dispatch, home.pickup, userId]);
  const goBack = useCallback(() => {
    Keyboard.dismiss();
    const current = usePassengerTripPlan.getState().draft;
    dispatch(userId, { type: 'stage', stage: current.uncertain || current.stage === 'plan' ? 'home' : 'plan' });
    setLocalError('');
  }, [dispatch, userId]);
  useEffect(() => {
    if (stage === 'home') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { goBack(); return true; });
    return () => subscription.remove();
  }, [goBack, stage]);
  const choosePoint = (field: 'origin' | 'destination', point: LocationValue) => {
    explicitlyRequestedGps.current = false;
    dispatch(userId, { type: 'select', field, point });
    if (field === 'origin') home.choosePickup(point);
    setLocalError('');
  };
  const editPoint = (field: 'origin' | 'destination', text: string) => {
    explicitlyRequestedGps.current = false;
    dispatch(userId, { type: 'edit', field, text });
    setLocalError('');
  };
  const confirm = async () => {
    if (submitting.current) return;
    const current = usePassengerTripPlan.getState().draft;
    if (current.actorId !== userId || current.submitting || !home.tripLoadReady) return;
    const recovering = current.uncertain && !!current.pending;
    if (!recovering && !validity.ready) { setLocalError(validity.error ?? 'Revisa tu viaje antes de confirmar.'); return; }
    const snapshot: PassengerRequestSnapshot = recovering ? current.pending! : {
      userId, origin: current.origin!, destination: current.destination!, route: road.route!, categoryId: current.categoryId,
      paymentMethod: current.paymentMethod, quote: fare.quote, quoteValidUntil: fare.quoteValidUntil, requestId: current.requestId,
    };
    submitting.current = true;
    dispatch(userId, { type: 'submitting', snapshot }); setLocalError('');
    try {
      const result = await home.confirmTrip(snapshot, recovering);
      if (result?.errorCode === 'request_uncertain' || result?.errorCode === 'request_conflict') dispatch(userId, { type: 'uncertain' });
      else if (result?.error) {
        dispatch(userId, { type: 'settled' });
        if (result.errorCode === 'quote_expired') fare.invalidate(snapshot.quote?.id);
      } else if (result?.data) dispatch(userId, { type: 'reset' });
      else dispatch(userId, { type: 'settled' });
    } catch {
      dispatch(userId, { type: 'uncertain' });
      setLocalError('No pudimos confirmar la respuesta. Reintenta la misma solicitud para comprobarla.');
    } finally { submitting.current = false; }
  };
  const error = localError || home.error;
  const infoNotice = home.notice ? <Pressable testID="passenger-request-expired" accessibilityRole="button" onPress={home.clearNotice}
    style={{ borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 14, padding: 12, gap: 4 }}>
    <Text accessibilityLiveRegion="polite" style={{ color: colors.foreground, fontFamily: 'Jakarta-Medium' }}>{home.notice}</Text>
    <Text style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 12 }}>Toca para cerrar</Text></Pressable> : null;
  const errorNotice = error ? <Text selectable accessibilityLiveRegion="polite" style={[styles.error, { color: colors.destructive }]}>{error}</Text> : null;
  const backButton = (id: string) => <Pressable testID={id} accessibilityRole="button" accessibilityLabel="Volver" onPress={goBack}
    style={[styles.back, { backgroundColor: colors.card, borderColor: colors.border }]}><Feather name="arrow-left" size={22} color={colors.foreground} /></Pressable>;

  if (stage === 'plan') return <View testID="passenger-plan-screen" style={[styles.screen, { backgroundColor: colors.background }]}>
    <View style={[styles.planHeader, { paddingTop: insets.top + 12 }]}>{backButton('passenger-plan-back')}
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.foreground }]}>Planifica tu viaje</Text></View>
    <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" bottomOffset={24} style={{ flex: 1 }}
      contentContainerStyle={[styles.planContent, { paddingBottom: bottomInset + 28 }]}>
      <View style={[styles.immediate, { backgroundColor: colors.secondary }]}><Feather name="clock" size={16} color={colors.primary} />
        <Text style={{ color: colors.foreground, fontFamily: 'Jakarta-SemiBold' }}>Viaje inmediato</Text></View>
      <Text style={[styles.label, { color: colors.foreground }]}>Origen</Text>
      <GoogleTextInput testID="plan-origin" placeholder="¿Dónde te recogemos?" value={scoped ? draft.originQuery : ''}
        initialLocation={origin?.address ?? null} editable={!locked} onQueryChange={text => editPoint('origin', text)}
        onSelectionCleared={() => dispatch(userId, { type: 'select', field: 'origin', point: null })} handlePress={point => choosePoint('origin', point)} />
      <Text accessibilityLiveRegion="polite" style={[styles.copy, { color: colors.mutedForeground }]}>{home.locationMessage || 'Busca una dirección o utiliza tu ubicación.'}</Text>
      <AppButton testID="passenger-gps" label="Usar mi ubicación" variant="secondary" disabled={locked}
        onPress={() => { explicitlyRequestedGps.current = true; void home.retryLocation(); }} />
      <Pressable testID="passenger-swap" accessibilityRole="button" accessibilityLabel="Intercambiar origen y destino" disabled={locked}
        onPress={() => { dispatch(userId, { type: 'swap' }); home.choosePickup(usePassengerTripPlan.getState().draft.origin); }}
        style={[styles.swap, { borderColor: colors.border }]}><Feather name="repeat" size={21} color={colors.primary} />
        <Text style={{ color: colors.primary, fontFamily: 'Jakarta-SemiBold' }}>Intercambiar</Text></Pressable>
      <Text style={[styles.label, { color: colors.foreground }]}>Destino</Text>
      <GoogleTextInput testID="plan-destination" placeholder="¿A dónde vas?" value={scoped ? draft.destinationQuery : ''}
        initialLocation={destination?.address ?? null} editable={!locked} onQueryChange={text => editPoint('destination', text)}
        onSelectionCleared={() => dispatch(userId, { type: 'select', field: 'destination', point: null })} handlePress={point => choosePoint('destination', point)} />
      <Text style={[styles.copy, { color: colors.mutedForeground }]}>Selecciona una dirección de las sugerencias para confirmar cada punto.</Text>
      {infoNotice}{errorNotice}
      <AppButton testID="passenger-review-route" label="Ver recorrido" disabled={!isPuertoRicoPoint(origin) || !isPuertoRicoPoint(destination) || locked}
        onPress={() => { Keyboard.dismiss(); setExpanded(false); dispatch(userId, { type: 'stage', stage: 'review' }); }} />
    </KeyboardAwareScrollView>
  </View>;

  const sheetAvailableHeight = Math.max(200, height - bottomInset - insets.top - 16);
  const sheetHeight = expanded ? sheetAvailableHeight * .78 : Math.max(240, sheetAvailableHeight * .42);
  const mapPadding = stage === 'review'
    ? Math.max(32, Math.min(height - insets.top - 80, Math.round(sheetHeight) + bottomInset + 12))
    : Math.round(height * .45) + bottomInset;
  return <View testID={stage === 'review' ? 'passenger-review-screen' : 'passenger-home-screen'} style={styles.screen}>
    <View style={StyleSheet.absoluteFill}><LiveRideMap passengerLocation={null} driverLocation={null}
      pickupLocation={origin ?? home.pickup} route={road.route} routePoints={origin && destination ? { origin, destination } : null}
      cameraBottomPadding={mapPadding} /></View>
    {stage === 'home' ? <>
      <View style={[styles.mapHeader, { top: insets.top + 12 }]}><BrandMark compact />
        <Pressable accessibilityLabel="Cerrar sesión" onPress={() => { activate(null); onSignOut(); }} style={[styles.back, { backgroundColor: colors.card }]}>
          <Feather name="log-out" size={20} color={colors.primary} /></Pressable></View>
      <View style={[styles.homePanel, { bottom: bottomInset, maxHeight: height * .52, backgroundColor: colors.card, borderColor: colors.border }]}>
        <KeyboardAwareScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 13 }} keyboardShouldPersistTaps="handled">
        <Text style={[styles.heading, { color: colors.foreground }]}>Hola, {profile.full_name?.trim().split(' ')[0] || 'de nuevo'}</Text>
        <Pressable testID="passenger-start-plan" accessibilityRole="button" onPress={() => {
          activate(userId); dispatch(userId, { type: 'stage', stage: scoped && draft.uncertain ? 'review' : 'plan' });
        }} style={[styles.where, { backgroundColor: colors.secondary }]}><Feather name="search" size={24} color={colors.primary} />
          <Text style={[styles.whereText, { color: colors.foreground }]}>{scoped && draft.uncertain ? 'Revisar solicitud pendiente' : '¿A dónde vas?'}</Text></Pressable>
        <Text style={[styles.copy, { color: colors.mutedForeground }]}>Planifica el recorrido antes de pedir tu viaje.</Text>
        {infoNotice}{errorNotice}
        {home.loading ? <Text style={{ color: colors.mutedForeground }}>Cargando tus viajes…</Text> : null}
        {!home.tripLoadReady && !home.loading ? <AppButton label="Reintentar conexión" variant="secondary" onPress={home.retry} /> : null}
        <Text style={[styles.label, { color: colors.foreground }]}>Viajes recientes</Text>
        {home.history.length ? <View>
          {home.history.slice(0, 3).map(item => <RideCard key={item.trip.id} item={item} />)}</View>
          : <Text style={[styles.copy, { color: colors.mutedForeground }]}>Tus viajes recientes aparecerán aquí.</Text>}
        </KeyboardAwareScrollView>
      </View>
    </> : <>
      <View style={[styles.reviewBack, { top: insets.top + 12 }]}>{backButton('passenger-review-back')}</View>
      <PassengerRideSheet expanded={expanded} onExpandedChange={setExpanded} bottomInset={bottomInset}
        footer={<View style={{ gap: 6 }}>{!home.tripLoadReady ? <Text style={[styles.copy, { color: colors.mutedForeground }]}>Comprobando tu viaje activo…</Text> : null}
           <AppButton testID="passenger-confirm-trip" label={draft.uncertain ? 'Comprobar solicitud' : 'Confirmar y pedir viaje'}
             loading={draft.submitting || home.actionLoading} disabled={!home.tripLoadReady || (!draft.uncertain && (!validity.ready || !selectedCategoryAvailable || availability.loading))} onPress={() => void confirm()} />
        </View>}>
        <Pressable testID="passenger-edit-addresses" accessibilityRole="button" disabled={locked}
          onPress={() => dispatch(userId, { type: 'stage', stage: 'plan' })} style={[styles.addressSummary, { borderColor: colors.border }]}>
          <Text numberOfLines={1} style={{ color: colors.foreground }}>A · {origin?.address ?? 'Selecciona el origen'}</Text>
          <Text numberOfLines={1} style={{ color: colors.foreground }}>B · {destination?.address ?? 'Selecciona el destino'}</Text>
          <Text style={{ color: colors.primary, fontSize: 12 }}>Editar direcciones</Text>
        </Pressable>
        <RoadRouteCard state={road} retry={road.retry} />
         {availability.loading ? <Text accessibilityLiveRegion="polite" style={[styles.copy, { color: colors.mutedForeground }]}>Comprobando viajes disponibles para esta ruta…</Text> : null}
         {visibleCategories.map(category => <Pressable key={category.id} testID={`passenger-category-${category.id}`}
          accessibilityRole="radio" aria-checked={draft.categoryId === category.id} accessibilityState={{ checked: draft.categoryId === category.id, disabled: locked }} disabled={locked}
          onPress={() => dispatch(userId, { type: 'category', id: category.id })}
          style={[styles.category, { backgroundColor: draft.categoryId === category.id ? colors.secondary : colors.card,
            borderColor: draft.categoryId === category.id ? colors.primary : colors.border }]}>
          <View style={[styles.vehicle, { backgroundColor: colors.background }]}><MaterialCommunityIcons name="car-side" size={36} color={colors.primary} /></View>
          <View style={{ flex: 1, gap: 4 }}><Text style={[styles.categoryName, { color: colors.foreground }]}>{category.name}</Text>
             <Text style={[styles.copy, { color: colors.mutedForeground }]}>{availability.categories.find(item => item.vehicleType === category.vehicleType)?.minimumSeatCapacity}–{availability.categories.find(item => item.vehicleType === category.vehicleType)?.maximumSeatCapacity} plazas · {availability.categories.find(item => item.vehicleType === category.vehicleType)?.availableVehicleCount} vehículo(s) verificados · recogida por confirmar</Text></View>
          <View style={{ alignItems: 'flex-end', gap: 4 }}><Feather name={draft.categoryId === category.id ? 'check-circle' : 'circle'} size={20} color={colors.primary} />
            <Text testID="passenger-quote-total" style={[styles.price, { color: colors.foreground }]}>{fare.quote
              ? new Intl.NumberFormat('es-PR', { style: 'currency', currency: 'USD' }).format(fare.quote.totalCents / 100) : 'Sin cotización'}</Text></View>
        </Pressable>)}
         {!availability.loading && !visibleCategories.length ? <Text testID="passenger-no-availability" accessibilityLiveRegion="polite"
           style={[styles.copy, { color: colors.mutedForeground }]}>{availability.error || (availabilityFresh
             ? 'No hay viajes disponibles para esta ruta.'
             : availability.status === 'geography_unavailable' || availability.status === 'municipality_unverified'
               ? 'No podemos verificar el municipio de esta ruta todavía.'
               : 'No hay disponibilidad verificada para esta ruta. Intenta actualizar más tarde.')}</Text> : null}
         {!availability.loading && stage === 'review' ? <AppButton label="Actualizar disponibilidad" variant="secondary" onPress={() => {
           const generation = ++availabilityGeneration.current, key = availabilityKey;
           setAvailability({ loading: true, status: 'unavailable', categories: [], checkedAt: null, error: '' });
           void getAvailableRideCategories(origin!, destination!).then(result => {
             if (generation !== availabilityGeneration.current || availabilityKeyRef.current !== key) return;
             setAvailability({ loading: false, status: result.data?.status ?? 'unavailable', categories: result.data?.categories ?? [],
               checkedAt: result.data?.checkedAt ?? null, error: result.error ?? '' });
           }).catch(error => {
             if (generation !== availabilityGeneration.current || availabilityKeyRef.current !== key) return;
             setAvailability({ loading: false, status: 'unavailable', categories: [], checkedAt: null,
               error: error instanceof Error ? error.message : 'No pudimos verificar opciones disponibles.' });
           });
         }} /> : null}
        {fare.required ? <Text accessibilityLiveRegion="polite" testID="passenger-quote-state" style={[styles.copy, { color: colors.mutedForeground }]}>
          {fare.message}
        </Text> : road.route ? <FareEstimateCard audience="passenger" distanceMeters={road.route.distanceMeters}
          durationSeconds={road.route.durationSeconds} vehicleType={SUPPORTED_PASSENGER_CATEGORIES.find(c => c.id === draft.categoryId)?.vehicleType ?? 'sedan'} /> : null}
        {fare.required && !fare.loading && !draft.uncertain ? <AppButton label="Actualizar cotización" variant="secondary" onPress={fare.retry} /> : null}
        <Text style={[styles.label, { color: colors.foreground }]}>Método de pago</Text>
        {OFFERED_PASSENGER_PAYMENT_METHODS.map(method => {
          const unavailable = method.id === 'credit' && !creditUsable;
          const detail = method.id !== 'credit' ? method.detail
            : !credit?.active ? 'Pídele a Pa’Hora que te apruebe crédito para usar esta opción.'
            : `${method.detail} Disponible: ${money(credit.availableCents)}${credit.owedCents > 0 ? ` · Debes: ${money(credit.owedCents)}` : ''}`;
          return <Pressable key={method.id} testID={`passenger-payment-${method.id}`}
            accessibilityRole="radio" aria-checked={draft.paymentMethod === method.id}
            accessibilityState={{ checked: draft.paymentMethod === method.id, disabled: locked || unavailable }} disabled={locked || unavailable}
            onPress={() => dispatch(userId, { type: 'payment', id: method.id })}
            style={[styles.payment, { borderColor: draft.paymentMethod === method.id ? colors.primary : colors.border, opacity: unavailable ? .55 : 1 }]}>
            <Feather name={method.id === 'credit' ? 'book-open' : 'dollar-sign'} size={22} color={colors.primary} /><View style={{ flex: 1 }}>
              <Text style={{ color: colors.foreground, fontFamily: 'Jakarta-SemiBold' }}>{method.name}</Text>
              <Text style={[styles.copy, { color: colors.mutedForeground }]}>{detail}</Text></View>
            <Feather name={draft.paymentMethod === method.id ? 'check-circle' : 'circle'} size={19} color={colors.primary} /></Pressable>;
        })}
        <Pressable testID="passenger-payment-upcoming" accessibilityRole="button" onPress={() => setShowUpcoming(value => !value)}
          style={[styles.payment, { borderColor: colors.border, borderStyle: 'dashed' }]}>
          <Feather name="credit-card" size={22} color={colors.mutedForeground} /><View style={{ flex: 1 }}>
            <Text style={{ color: colors.foreground, fontFamily: 'Jakarta-SemiBold' }}>Más formas de pago</Text>
            <Text style={[styles.copy, { color: colors.mutedForeground }]}>Tarjeta, Apple Pay, Google Pay, ATH Móvil y más · Próximamente</Text></View>
          <Feather name={showUpcoming ? 'chevron-up' : 'chevron-down'} size={19} color={colors.mutedForeground} /></Pressable>
        {showUpcoming ? <View style={{ gap: 6, paddingHorizontal: 6 }}>{UPCOMING_PASSENGER_PAYMENT_METHODS.map(name =>
          <View key={name} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text style={{ color: colors.foreground, fontFamily: 'Jakarta', fontSize: 13, flexShrink: 1 }}>{name}</Text>
            <Text style={{ color: colors.mutedForeground, fontFamily: 'Jakarta-Medium', fontSize: 12 }}>Próximamente</Text></View>)}</View> : null}
        {draft.uncertain ? <Text accessibilityLiveRegion="polite" style={[styles.copy, { color: colors.foreground }]}>La respuesta quedó pendiente. Conservamos los mismos datos: reintenta para comprobar esta solicitud sin duplicarla.</Text> : null}
        {infoNotice}{errorNotice}
        {!home.tripLoadReady && !home.loading ? <AppButton label="Reintentar conexión" variant="secondary" onPress={home.retry} /> : null}
      </PassengerRideSheet>
    </>}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  planHeader: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingBottom: 18 },
  heading: { fontFamily: 'Jakarta-Bold', fontSize: 24, flexShrink: 1 },
  planContent: { paddingHorizontal: 20, gap: 12 },
  back: { height: 44, width: 44, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: 'Jakarta-SemiBold', fontSize: 15 },
  copy: { fontFamily: 'Jakarta', fontSize: 12, lineHeight: 18 },
  error: { fontFamily: 'Jakarta-Medium', fontSize: 13, lineHeight: 19 },
  immediate: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 22, paddingHorizontal: 14, paddingVertical: 10 },
  swap: { flexDirection: 'row', gap: 8, justifyContent: 'center', alignItems: 'center', padding: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14 },
  mapHeader: { position: 'absolute', left: 20, right: 20, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  homePanel: { position: 'absolute', left: 16, right: 16, borderRadius: 24, padding: 18, gap: 13, borderWidth: 1 },
  where: { minHeight: 62, borderRadius: 18, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 14 },
  whereText: { fontFamily: 'Jakarta-Bold', fontSize: 21, flexShrink: 1 },
  reviewBack: { position: 'absolute', left: 16 },
  addressSummary: { gap: 5, borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 12 },
  category: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, borderWidth: 2, borderRadius: 18, padding: 12 },
  vehicle: { width: 60, height: 54, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  categoryName: { fontFamily: 'Jakarta-Bold', fontSize: 17 },
  price: { fontFamily: 'Jakarta-Bold', fontSize: 16 },
  payment: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 16, padding: 14 },
});
