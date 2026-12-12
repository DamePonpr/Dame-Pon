import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Linking, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppButton } from '@workspace/dame-pon-shared/components/AppButton';
import { LiveRideMap } from '@workspace/dame-pon-shared/components/LiveRideMap';
import { TripFareEstimate } from '@workspace/dame-pon-shared/components/FareEstimateCard';
import { TripFareSummary } from '@workspace/dame-pon-shared/components/TripFareSummary';
import { WaitTimer } from '@workspace/dame-pon-shared/components/WaitTimer';
import { useColors } from '@workspace/dame-pon-shared/hooks/useColors';
import { useRoadRoute } from '@workspace/dame-pon-shared/hooks/useRoadRoute';
import { formatUsd } from '@workspace/dame-pon-shared/lib/fareEstimate';
import { getDriverEarnings, type DriverEarnings, type Trip, type TripParty } from '@workspace/dame-pon-shared/lib/rideService';
import type { useDriverHome } from '@/hooks/useDriverHome';
import { navigationUrls } from '../lib/navigationLinks';
import { NoShowButton } from './NoShowButton';
import { isInsideZone, KM_CHOICES, type ClassifiedTrip, type DriverZone, type ZoneMode } from '../lib/driverZone';

type Home = ReturnType<typeof useDriverHome>;
type Sheet = null | 'preferences' | 'agenda' | 'rider' | 'safety' | 'requests';

const REQUEST_SECONDS = 20;
// Uber's "¿Algo salió mal?" list (video 3:00). Each one cancels without a fee.
const PROBLEMS: Array<[string, string]> = [
  ['accepted_by_mistake', 'Acepté el viaje por error'],
  ['pickup_route_problem', 'Hay un problema con la ruta de inicio de viaje'],
  ['wrong_turn', 'Giré en el lugar equivocado'],
  ['not_worth_it', 'No vale la pena iniciar el viaje'],
  ['unsafe_pickup', 'Punto de partida poco seguro'],
  ['vehicle_problem', 'Problema con el vehículo'],
];
const firstLine = (address?: string | null) => (address ?? '').split(',')[0]?.trim() || address || '';
const kmLabel = (km: number) => km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;

export function DriverUberHome({ home, party, visibleTrips, zone, onZone, onAnchorHere, zoneDecision, onZoneDecision, onStartTrip, onSignOut, firstName, setupWarnings }: {
  home: Home; party: TripParty | null; visibleTrips: ClassifiedTrip<Trip>[];
  zone: DriverZone; onZone: (next: DriverZone) => void; onAnchorHere: () => void;
  zoneDecision: boolean; onZoneDecision: (choice: 'return' | 'stay') => void;
  onStartTrip: () => void; onSignOut: () => void;
  firstName: string; setupWarnings: React.ReactNode;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [expanded, setExpanded] = useState(true);
  const [earnings, setEarnings] = useState<DriverEarnings | null>(null);
  const [showWeek, setShowWeek] = useState(false);
  const [dismissed, setDismissed] = useState<Record<string, number>>({});
  const [now, setNow] = useState(Date.now());
  const trip = home.activeTrip;
  const status = trip?.status;
  const pickup = trip ? { latitude: Number(trip.pickup_lat), longitude: Number(trip.pickup_lng) } : null;
  const dropoff = trip ? { latitude: Number(trip.dropoff_lat), longitude: Number(trip.dropoff_lng) } : null;
  const toPickup = status === 'accepted' || status === 'arrived';
  const legTarget = toPickup ? pickup : status === 'in_progress' ? dropoff : null;
  const leg = useRoadRoute(`${trip?.id ?? 'none'}:${toPickup ? 'pickup' : 'dropoff'}`,
    home.driverLocation && legTarget ? home.driverLocation : null, legTarget);
  const riderName = party?.rider_name ?? party?.passenger_name ?? 'Pasajero';
  const riderPhone = party?.rider_phone ?? party?.passenger_phone ?? null;
  const bottomInset = (Platform.OS === 'web' ? 84 : 58 + insets.bottom) + 6;

  useEffect(() => {
    let alive = true;
    const load = () => void getDriverEarnings().then(value => { if (alive) setEarnings(value); });
    load();
    const timer = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(timer); };
  }, [home.completion, status]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);

  // One request at a time, like Uber: the nearest one inside "Dónde recibir viajes".
  const offers = useMemo(() => visibleTrips.filter(item => !(item.trip.id in dismissed)), [dismissed, visibleTrips]);
  const offer = !trip && home.isOnline ? offers[0] ?? null : null;
  const [offerSeen, setOfferSeen] = useState<{ id: string; at: number } | null>(null);
  useEffect(() => { if (offer && offerSeen?.id !== offer.trip.id) setOfferSeen({ id: offer.trip.id, at: Date.now() }); }, [offer, offerSeen?.id]);
  const secondsLeft = offer && offerSeen?.id === offer.trip.id ? Math.max(0, REQUEST_SECONDS - Math.floor((now - offerSeen.at) / 1000)) : REQUEST_SECONDS;
  useEffect(() => { if (offer && secondsLeft === 0) setDismissed(value => ({ ...value, [offer.trip.id]: Date.now() })); }, [offer, secondsLeft]);

  const navigate = (target: { latitude: number; longitude: number } | null) => {
    if (!target) return;
    const urls = navigationUrls(target);
    Alert.alert('Navegar', 'Tu ubicación se sigue compartiendo. Vuelve a Pa’Hora para marcar los pasos del viaje.', [
      { text: 'Waze', onPress: () => void Linking.openURL(urls.waze).catch(() => undefined) },
      { text: 'Google Maps', onPress: () => void Linking.openURL(urls.google).catch(() => undefined) },
      { text: 'Cancelar', style: 'cancel' },
    ]);
  };
  const call = () => { if (riderPhone) void Linking.openURL(`tel:${riderPhone.replace(/[^0-9+]/g, '')}`); };
  const reportProblem = (code: string, label: string) => Alert.alert(label, 'Se cancelará el viaje sin cargo para el pasajero.', [
    { text: 'Volver', style: 'cancel' },
    { text: 'Cancelar viaje', style: 'destructive', onPress: () => { setSheet(null); void home.cancel(code); } },
  ]);
  const finish = () => Alert.alert('¿Terminar el viaje?', `Confirma que dejaste a ${riderName} en su destino.`, [
    { text: 'Todavía no', style: 'cancel' }, { text: 'Terminar viaje', onPress: () => void home.updateStatus('completed') },
  ]);
  const minutes = leg.route ? Math.max(1, Math.round(leg.route.durationSeconds / 60)) : null;
  const distance = leg.route ? kmLabel(leg.route.distanceMeters / 1000) : null;

  // ---- Banner (black, top), like the video's "Inicio de viaje en …" ----
  const banner = trip ? <View testID="driver-trip-banner" style={[styles.banner, { top: insets.top + 8 }]}>
    <View style={styles.bannerRow}>
      <View style={[styles.bannerDot, { backgroundColor: status === 'in_progress' ? '#E11D48' : '#22C55E' }]} />
      <Text numberOfLines={1} style={styles.bannerTitle}>
        {status === 'in_progress' ? `Destino: ${firstLine(trip.dropoff_address)}` : status === 'arrived' ? `Esperando a ${riderName}` : `Inicio de viaje en ${firstLine(trip.pickup_address)}`}</Text>
    </View>
    <Text numberOfLines={2} style={styles.bannerSub}>{status === 'in_progress' ? trip.dropoff_address : trip.pickup_address}</Text>
  </View> : null;

  // ---- Bottom bar: preferences · status · agenda ----
  const bar = (center: React.ReactNode, onCenter?: () => void) => <View style={styles.barRow}>
    <Pressable testID="driver-preferences" accessibilityLabel="Preferencias" onPress={() => setSheet('preferences')} hitSlop={10} style={styles.barIcon}>
      <Feather name="sliders" size={22} color={colors.foreground} /></Pressable>
    <Pressable testID="driver-bar-center" disabled={!onCenter} onPress={onCenter} style={{ flex: 1, alignItems: 'center' }}>{center}</Pressable>
    <Pressable testID="driver-agenda" accessibilityLabel="Agenda de viajes" onPress={() => setSheet('agenda')} hitSlop={10} style={styles.barIcon}>
      <Feather name="list" size={24} color={colors.foreground} /></Pressable>
  </View>;

  let panel: React.ReactNode;
  if (!trip && offer) {
    const o = offer.trip;
    const pickupMin = offer.km != null ? Math.max(1, Math.ceil(offer.km / 0.5)) : null;
    const tripKm = o.distance_km != null && Number.isFinite(Number(o.distance_km)) ? Number(o.distance_km) : null;
    // Rough island driving speed (~36 km/h); the exact fare was already locked by the server.
    const tripMin = tripKm != null ? Math.max(1, Math.round(tripKm / 0.6)) : null;
    panel = <View testID="driver-request-card" style={[styles.request, { backgroundColor: colors.background }]}>
      <View style={styles.requestTop}>
        <View style={[styles.categoryPill, { backgroundColor: o.requested_vehicle_type === 'suv' ? '#2563EB' : colors.foreground }]}>
          <Text style={[styles.categoryText, { color: colors.background }]}>{o.requested_vehicle_type === 'suv' ? 'Pa’Hora XL' : 'Pa’Hora'}</Text></View>
        <Pressable testID="driver-request-dismiss" accessibilityLabel="Rechazar" onPress={() => setDismissed(value => ({ ...value, [o.id]: Date.now() }))}
          style={[styles.closeRound, { backgroundColor: colors.secondary }]}><Feather name="x" size={22} color={colors.foreground} /></Pressable>
      </View>
      {offer.tag === 'outside' ? <View testID="driver-offer-outside" style={[styles.zoneBadge, { backgroundColor: '#F97316' }]}>
        <Feather name="alert-triangle" size={14} color="#FFFFFF" />
        <Text style={styles.zoneBadgeText}>Fuera de tu zona{offer.outsideKm != null ? ` · ${offer.outsideKm.toFixed(0)} km más allá de ${zone.anchor?.label ?? 'tu zona'}` : ''}</Text></View> : null}
      {offer.tag === 'homeward' ? <View testID="driver-offer-homeward" style={[styles.zoneBadge, { backgroundColor: '#16A34A' }]}>
        <Feather name="home" size={14} color="#FFFFFF" /><Text style={styles.zoneBadgeText}>Te acerca a {zone.anchor?.label ?? 'tu zona'}</Text></View> : null}
      <TripFareEstimate trip={o} scope={home.setup?.driver?.id ?? 'driver'} audience="driver" compact />
      <Text style={[styles.cash, { color: colors.mutedForeground }]}>Pago en efectivo{o.rider_name ? ` · Recoges a ${o.rider_name}` : ''}</Text>
      <View style={styles.stops}>
        <View style={styles.stop}><View style={[styles.stopDot, { borderColor: colors.foreground }]} />
          <View style={{ flex: 1 }}><Text style={[styles.stopTitle, { color: colors.foreground }]}>{pickupMin ? `${pickupMin} min (${kmLabel(offer.km!)}) de distancia` : 'Recogida'}</Text>
            <Text numberOfLines={1} style={[styles.small, { color: colors.mutedForeground }]}>{o.pickup_address}</Text></View></View>
        <View style={[styles.stopLine, { backgroundColor: colors.border }]} />
        <View style={styles.stop}><View style={[styles.stopSquare, { backgroundColor: colors.foreground }]} />
          <View style={{ flex: 1 }}><Text style={[styles.stopTitle, { color: colors.foreground }]}>{tripMin ? `Viaje de ${tripMin} min${tripKm ? ` (${kmLabel(tripKm)})` : ''}` : 'Destino'}</Text>
            <Text numberOfLines={1} style={[styles.small, { color: colors.mutedForeground }]}>{o.dropoff_address}</Text></View></View>
      </View>
      {o.requested_vehicle_type === 'suv' ? <Text style={[styles.small, { color: '#2563EB' }]}>Necesitas un carro de 6 asientos o más.</Text> : null}
      <Pressable testID="driver-accept-request" accessibilityRole="button" disabled={home.actionLoading} onPress={() => void home.accept(o)}
        style={[styles.acceptButton, { backgroundColor: '#2563EB', opacity: home.actionLoading ? .6 : 1 }]}>
        <View style={[styles.countdown, { width: `${(secondsLeft / REQUEST_SECONDS) * 100}%` }]} />
        <Text style={styles.acceptText}>{home.actionLoading ? 'Aceptando…' : `Aceptar · ${secondsLeft}`}</Text>
      </Pressable>
      {offers.length > 1 ? <Pressable testID="driver-more-requests" onPress={() => setSheet('requests')}>
        <Text style={[styles.small, { color: colors.mutedForeground, textAlign: 'center' }]}>Ver {offers.length - 1} solicitud(es) más</Text></Pressable> : null}
    </View>;
  } else if (!trip) {
    panel = <View style={[styles.bottom, { backgroundColor: colors.background }]}>
      {home.error ? <Text style={[styles.error, { color: colors.destructive }]}>{home.error}</Text> : null}
      {home.tracking.message && (home.tracking.state === 'permission_denied' || home.tracking.state === 'services_disabled' || home.tracking.state === 'error')
        ? <Text style={[styles.small, { color: colors.foreground, textAlign: 'center' }]}>{home.tracking.message}</Text> : null}
      {home.tracking.state === 'permission_denied' && Platform.OS !== 'web'
        ? <AppButton label="Abrir permisos del teléfono" variant="secondary" onPress={() => void Linking.openSettings()} /> : null}
      {bar(<>
        <Text style={[styles.barTitle, { color: colors.foreground }]}>{home.isOnline ? 'Estás conectado' : 'Estás desconectado'}</Text>
        <Text style={[styles.small, { color: colors.mutedForeground }]}>{home.isOnline
          ? offers.length === 0 && visibleTrips.length === 0 && home.trips.length > 0 ? 'Hay solicitudes fuera de tu zona' : 'Buscando viajes…'
          : 'Conéctate para recibir viajes'}</Text>
      </>)}
    </View>;
  } else {
    const isArrived = status === 'arrived', inTrip = status === 'in_progress';
    panel = <View testID="driver-trip-panel" style={[styles.bottom, { backgroundColor: colors.background }]}>
      {bar(<>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={[styles.barTitle, { color: colors.foreground }]}>{minutes != null ? `${minutes} min` : '—'}</Text>
          <MaterialCommunityIcons name="account-circle" size={20} color="#22C55E" />
          <Text style={[styles.barTitle, { color: colors.foreground }]}>{distance ?? ''}</Text>
        </View>
        <Text style={[styles.small, { color: colors.mutedForeground }]}>{inTrip ? `Dejar a ${riderName}` : isArrived ? `Esperando a ${riderName}` : `Llegar por ${riderName}`}</Text>
      </>, () => setExpanded(value => !value))}
      {expanded ? <>
        <View style={[styles.riderRow, { borderTopColor: colors.border }]}>
          <Pressable testID="driver-call-rider" accessibilityLabel={`Llamar a ${riderName}`} disabled={!riderPhone} onPress={call} style={[styles.round, { backgroundColor: colors.secondary, opacity: riderPhone ? 1 : .4 }]}>
            <Feather name="phone" size={20} color={colors.foreground} /></Pressable>
          <Pressable onPress={() => setSheet('rider')} style={{ flex: 1, alignItems: 'center' }}>
            <Text numberOfLines={1} style={[styles.riderName, { color: colors.foreground }]}>{riderName}</Text>
            {party?.rider_name ? <Text style={[styles.small, { color: colors.mutedForeground }]}>Lo pidió {party.passenger_name ?? 'otra persona'}</Text> : null}
            {trip.requested_vehicle_type === 'suv' ? <Text style={[styles.small, { color: '#2563EB' }]}>Pa’Hora XL</Text> : null}
          </Pressable>
          <Pressable testID="driver-chat-rider" accessibilityLabel="Mensaje" onPress={() => router.push('/(root)/(tabs)/chat')} style={[styles.round, { backgroundColor: colors.secondary }]}>
            <MaterialCommunityIcons name="message-text" size={20} color={colors.foreground} /></Pressable>
          <Pressable testID="driver-rider-profile" accessibilityLabel="Pasajero y problemas" onPress={() => setSheet('rider')} style={[styles.round, { backgroundColor: colors.secondary }]}>
            <Feather name="user" size={20} color={colors.foreground} /></Pressable>
        </View>
        {isArrived ? <WaitTimer arrivedAt={trip.arrived_at} audience="driver" /> : null}
        {inTrip ? <TripFareSummary trip={trip} audience="driver" /> : null}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Pressable testID="driver-trip-action" accessibilityRole="button" disabled={home.actionLoading}
            onPress={() => { if (status === 'accepted') void home.markArrived(); else if (isArrived) onStartTrip(); else finish(); }}
            style={[styles.slide, { backgroundColor: inTrip ? '#E11D48' : colors.foreground, opacity: home.actionLoading ? .6 : 1 }]}>
            <View style={[styles.slideKnob, { backgroundColor: colors.background }]}><Feather name="arrow-right" size={22} color={colors.foreground} /></View>
            <Text style={[styles.slideText, { color: inTrip ? '#FFFFFF' : colors.background }]}>
              {status === 'accepted' ? 'Llegué' : isArrived ? 'Iniciar viaje (PIN)' : 'Terminar viaje'}</Text>
          </Pressable>
          <Pressable testID="driver-navigate" accessibilityLabel="Navegar con Waze o Google Maps" onPress={() => navigate(legTarget)}
            style={[styles.navButton, { backgroundColor: '#2563EB' }]}><Feather name="navigation" size={22} color="#FFFFFF" /></Pressable>
        </View>
        {isArrived ? <NoShowButton arrivedAt={trip.arrived_at} onReport={() => void home.cancel('no_show')} loading={home.actionLoading} /> : null}
        {home.error ? <Text style={[styles.error, { color: colors.destructive }]}>{home.error}</Text> : null}
      </> : null}
    </View>;
  }

  // ---- Sheets ----
  const sheetBody = (title: string, body: React.ReactNode) => <Modal transparent animationType="slide" visible onRequestClose={() => setSheet(null)}>
    <Pressable style={styles.backdrop} onPress={() => setSheet(null)} />
    <View style={[styles.modal, { backgroundColor: colors.background, paddingBottom: insets.bottom + 18 }]}>
      <View style={[styles.grip, { backgroundColor: colors.mutedForeground }]} />
      <Text accessibilityRole="header" style={[styles.modalTitle, { color: colors.foreground }]}>{title}</Text>
      <ScrollView style={{ maxHeight: 520 }}>{body}</ScrollView>
    </View>
  </Modal>;
  const option = (id: string, title: string, subtitle: string, selected: boolean, onPress: () => void) =>
    <Pressable key={id} testID={id} accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={onPress} style={[styles.row, { borderBottomColor: colors.border }]}>
      <Feather name={selected ? 'check-circle' : 'circle'} size={22} color={colors.foreground} />
      <View style={{ flex: 1 }}><Text style={[styles.rowTitle, { color: colors.foreground }]}>{title}</Text>
        <Text style={[styles.small, { color: colors.mutedForeground }]}>{subtitle}</Text></View></Pressable>;
  const stopRequests = <Pressable testID="driver-stop-requests" accessibilityRole="button" disabled={home.actionLoading && !home.isOnline}
    onPress={() => void home.toggleOnline(!home.tracking.enabled)} style={styles.stopRequests}>
    <View style={[styles.hand, { backgroundColor: home.isOnline ? colors.secondary : '#DC2626' }]}>
      <MaterialCommunityIcons name="hand-back-right" size={30} color={home.isOnline ? colors.foreground : '#FFFFFF'} /></View>
    <Text style={[styles.small, { color: colors.foreground }]}>{home.isOnline ? 'Detener nuevos pedidos' : 'Reanudar pedidos'}</Text></Pressable>;

  const sheets = <>
    {sheet === 'preferences' ? sheetBody('Preferencias de viaje', <>
      <Text style={[styles.section, { color: colors.foreground }]}>Dónde recibir viajes</Text>
      <Text style={[styles.small, { color: colors.mutedForeground }]}>Tu zona: {zone.anchor?.label ?? 'se fija cuando te conectes'}</Text>
      {([['municipio', 'Zona municipal', 'Tu municipio'], ['limitrofes', 'Municipio y pueblos limítrofes', 'Tu pueblo y los de alrededor'], ['isla', 'Toda la isla', 'Cualquier recogida en Puerto Rico']] as const).map(([mode, title, subtitle]) => {
        const selected = zone.mode === mode;
        return <View key={mode}>
          {option(`driver-zone-${mode}`, mode === 'isla' ? title : `${title} (${zone.km[mode as Exclude<ZoneMode, 'isla'>]} km)`, subtitle, selected, () => onZone({ ...zone, mode }))}
          {selected && mode !== 'isla' ? <View style={styles.kmRow}>{KM_CHOICES[mode].map(km => {
            const on = zone.km[mode] === km;
            return <Pressable key={km} testID={`driver-zone-km-${mode}-${km}`} onPress={() => onZone({ ...zone, km: { ...zone.km, [mode]: km } })}
              style={[styles.kmChip, { backgroundColor: on ? colors.foreground : colors.secondary }]}>
              <Text style={[styles.rowTitle, { color: on ? colors.background : colors.foreground, fontSize: 14 }]}>{km} km</Text></Pressable>;
          })}</View> : null}
        </View>;
      })}
      {zone.mode !== 'isla' ? <>
        <Pressable testID="driver-zone-anchor-here" onPress={onAnchorHere} disabled={!home.driverLocation} style={[styles.row, { borderBottomColor: colors.border, opacity: home.driverLocation ? 1 : .5 }]}>
          <Feather name="crosshair" size={22} color={colors.foreground} />
          <View style={{ flex: 1 }}><Text style={[styles.rowTitle, { color: colors.foreground }]}>Mover mi zona a donde estoy ahora</Text>
            <Text style={[styles.small, { color: colors.mutedForeground }]}>{home.driverLocation ? 'Usa tu ubicación actual como centro de la zona' : 'Conéctate para usar tu ubicación'}</Text></View></Pressable>
        <Pressable testID="driver-zone-alerts" accessibilityRole="switch" accessibilityState={{ checked: zone.outOfZoneAlerts }}
          onPress={() => onZone({ ...zone, outOfZoneAlerts: !zone.outOfZoneAlerts })} style={[styles.row, { borderBottomColor: colors.border }]}>
          <Feather name={zone.outOfZoneAlerts ? 'toggle-right' : 'toggle-left'} size={30} color={zone.outOfZoneAlerts ? '#F97316' : colors.mutedForeground} />
          <View style={{ flex: 1 }}><Text style={[styles.rowTitle, { color: colors.foreground }]}>Avisarme de viajes fuera de mi zona</Text>
            <Text style={[styles.small, { color: colors.mutedForeground }]}>Salen marcados en naranja después de los de tu zona. Si te gusta lo que paga, lo aceptas.</Text></View></Pressable>
      </> : null}
      <Text style={[styles.small, { color: colors.mutedForeground, marginTop: 10 }]}>Si terminas un viaje fuera de tu zona, te preguntamos si quieres regresar o quedarte a trabajar allí. Sin viaje activo, si sales de la app más de 10 segundos quedas desconectado.</Text>
      <AppButton label="Cerrar sesión" variant="secondary" onPress={() => { setSheet(null); onSignOut(); }} style={{ marginTop: 14 }} />
    </>) : null}
    {sheet === 'agenda' ? sheetBody('Agenda de viajes', <>
      {trip ? <>
        <View style={[styles.row, { borderBottomColor: colors.border }]}>
          <MaterialCommunityIcons name="account-circle" size={30} color={status === 'in_progress' ? colors.mutedForeground : '#22C55E'} />
          <View style={{ flex: 1 }}><Text style={[styles.rowTitle, { color: colors.foreground }]}>Inicio · {trip.requested_vehicle_type === 'suv' ? 'Pa’Hora XL' : 'Pa’Hora'}</Text>
            <Text style={[styles.small, { color: colors.mutedForeground }]}>{riderName} · {firstLine(trip.pickup_address)}</Text></View></View>
        <View style={[styles.row, { borderBottomColor: colors.border }]}>
          <MaterialCommunityIcons name="account-circle" size={30} color={status === 'in_progress' ? '#22C55E' : colors.mutedForeground} />
          <View style={{ flex: 1 }}><Text style={[styles.rowTitle, { color: colors.foreground }]}>Destino · {trip.requested_vehicle_type === 'suv' ? 'Pa’Hora XL' : 'Pa’Hora'}</Text>
            <Text style={[styles.small, { color: colors.mutedForeground }]}>{riderName} · {firstLine(trip.dropoff_address)}</Text></View></View>
      </> : <Text style={[styles.small, { color: colors.mutedForeground, paddingVertical: 12 }]}>No tienes viajes en curso.</Text>}
      {!home.isOnline ? <View style={[styles.row, { borderBottomColor: colors.border }]}>
        <View style={[styles.redDot]} /><Text style={[styles.rowTitle, { color: colors.foreground, flex: 1 }]}>Se detuvieron los pedidos</Text></View> : null}
      {stopRequests}
    </>) : null}
    {sheet === 'requests' ? sheetBody('Solicitudes', offers.map(({ trip: item, km }) =>
      <View key={item.id} style={[styles.row, { borderBottomColor: colors.border }]}>
        <View style={{ flex: 1 }}><Text style={[styles.rowTitle, { color: colors.foreground }]}>{km != null ? `A ${kmLabel(km)} de ti` : firstLine(item.pickup_address)}</Text>
          <Text numberOfLines={1} style={[styles.small, { color: colors.mutedForeground }]}>{firstLine(item.pickup_address)} → {firstLine(item.dropoff_address)}</Text>
          <TripFareEstimate trip={item} scope="driver-list" audience="driver" compact /></View>
        <AppButton label="Aceptar" onPress={() => { setSheet(null); void home.accept(item); }} loading={home.actionLoading} />
      </View>)) : null}
    {sheet === 'rider' && trip ? sheetBody(riderName, <>
      <Text style={[styles.small, { color: colors.mutedForeground, textAlign: 'center' }]}>
        {party?.passenger_rating != null ? `${party.passenger_rating.toFixed(2)} ★ · ` : ''}{trip.requested_vehicle_type === 'suv' ? 'Pa’Hora XL' : 'Pa’Hora'}</Text>
      <Text style={[styles.section, { color: colors.foreground }]}>¿Algo salió mal? Elige un problema</Text>
      {PROBLEMS.map(([code, label]) => <Pressable key={code} testID={`driver-problem-${code}`} onPress={() => reportProblem(code, label)} style={[styles.row, { borderBottomColor: colors.border }]}>
        <Feather name="x" size={22} color={colors.foreground} /><Text style={[styles.rowTitle, { color: colors.foreground, flex: 1, fontSize: 15 }]}>{label}</Text></Pressable>)}
      {status === 'arrived' ? <Text style={[styles.small, { color: colors.mutedForeground, marginTop: 8 }]}>Si el pasajero no llega, usa "El pasajero no se presentó" después de 5 minutos: así se cobra el cargo de $5.</Text> : null}
    </>) : null}
    {sheet === 'safety' ? sheetBody('Seguridad', <>
      <Pressable testID="driver-safety-share" onPress={() => { setSheet(null); void Share.share({ message: [
        'Estoy en un viaje de Pa’Hora.', trip ? `Pasajero: ${riderName}` : null, trip ? `De: ${trip.pickup_address}` : null, trip ? `A: ${trip.dropoff_address}` : null,
        home.driverLocation ? `Mi ubicación: https://maps.google.com/?q=${home.driverLocation.latitude},${home.driverLocation.longitude}` : null,
      ].filter(Boolean).join('\n') }).catch(() => undefined); }} style={[styles.row, { borderBottomColor: colors.border }]}>
        <Feather name="share-2" size={22} color={colors.foreground} /><Text style={[styles.rowTitle, { color: colors.foreground, flex: 1 }]}>Compartir mi ubicación y el viaje</Text></Pressable>
      <Pressable testID="driver-safety-911" onPress={() => Alert.alert('¿Llamar al 911?', 'Solo en una emergencia.', [
        { text: 'No', style: 'cancel' }, { text: 'Llamar al 911', style: 'destructive', onPress: () => void Linking.openURL('tel:911') }])}
        style={[styles.row, { borderBottomColor: colors.border }]}>
        <Feather name="alert-triangle" size={22} color="#DC2626" /><Text style={[styles.rowTitle, { color: '#DC2626', flex: 1 }]}>Llamar al 911</Text></Pressable>
    </>) : null}
  </>;

  const mapPickup = offer ? { latitude: Number(offer.trip.pickup_lat), longitude: Number(offer.trip.pickup_lng) } : null;
  return <View testID="driver-uber-home" style={styles.screen}>
    <View style={StyleSheet.absoluteFill}>
      <LiveRideMap passengerLocation={null} driverLocation={home.driverLocation} pickupLocation={mapPickup}
        route={trip ? leg.route : null} routePoints={trip && home.driverLocation && legTarget ? { origin: home.driverLocation, destination: legTarget } : null}
        cameraBottomPadding={trip ? (expanded ? 380 : 170) + bottomInset : offer ? 430 + bottomInset : 150 + bottomInset} />
    </View>
    {banner}
    {!trip ? <Pressable testID="driver-earnings-pill" accessibilityRole="button" onPress={() => setShowWeek(value => !value)}
      style={[styles.earnings, { top: insets.top + 10, backgroundColor: colors.foreground }]}>
      <Text style={[styles.earningsText, { color: colors.background }]}>
        {earnings ? formatUsd(showWeek ? earnings.weekCents : earnings.todayCents) : '$0.00'}</Text>
      <Text style={[styles.earningsSub, { color: colors.background }]}>{showWeek ? 'esta semana' : 'hoy'}</Text>
    </Pressable> : null}
    {!trip ? <Pressable testID="driver-profile-shortcut" accessibilityLabel="Cuenta" onPress={() => router.push('/(root)/(tabs)/profile')}
      style={[styles.cornerButton, { top: insets.top + 10, right: 16, backgroundColor: colors.background }]}>
      <Text style={[styles.initial, { color: colors.foreground }]}>{firstName.slice(0, 1).toUpperCase()}</Text></Pressable> : null}
    <Pressable testID="driver-safety" accessibilityLabel="Seguridad" onPress={() => setSheet('safety')}
      style={[styles.cornerButton, { bottom: bottomInset + (trip ? (expanded ? 330 : 120) : offer ? 400 : 110), left: 16, backgroundColor: colors.background }]}>
      <MaterialCommunityIcons name="shield-check" size={24} color="#2563EB" /></Pressable>
    {!trip && !offer ? <View style={[styles.goWrap, { bottom: bottomInset + 110 }]}>
      {setupWarnings}
      {!home.isOnline ? <Pressable testID="driver-go-online" accessibilityRole="button" accessibilityLabel="Conectarse" disabled={home.actionLoading}
        onPress={() => void home.toggleOnline(true)} style={[styles.go, { opacity: home.actionLoading ? .6 : 1 }]}>
        <Text style={styles.goText}>{home.actionLoading ? '…' : 'Conectarse'}</Text></Pressable>
        : <Pressable testID="driver-go-offline" accessibilityRole="button" onPress={() => void home.toggleOnline(false)} style={[styles.stopPill, { backgroundColor: colors.background }]}>
          <MaterialCommunityIcons name="hand-back-right" size={20} color="#DC2626" /><Text style={[styles.rowTitle, { color: colors.foreground }]}>Desconectarse</Text></Pressable>}
    </View> : null}
    {!trip && zone.returning && home.driverLocation && !isInsideZone(zone, home.driverLocation) ? <Pressable testID="driver-returning"
      onPress={() => onZone({ ...zone, returning: false })} style={[styles.returning, { top: insets.top + 72 }]}>
      <Feather name="home" size={16} color="#FFFFFF" />
      <Text style={styles.zoneBadgeText}>Regresando a {zone.anchor?.label ?? 'tu zona'} · ves viajes que te acercan · Ver todo</Text></Pressable> : null}
    <View style={[styles.panelWrap, { bottom: bottomInset }]}>{panel}</View>
    {sheets}
    <Modal transparent animationType="fade" visible={zoneDecision && !trip} onRequestClose={() => onZoneDecision('return')}>
      <View style={styles.centerBackdrop}>
        <View testID="driver-zone-decision" style={[styles.decision, { backgroundColor: colors.background }]}>
          <Feather name="map-pin" size={30} color="#F97316" style={{ alignSelf: 'center' }} />
          <Text accessibilityRole="header" style={[styles.modalTitle, { color: colors.foreground }]}>Terminaste fuera de tu zona</Text>
          <Text style={[styles.small, { color: colors.mutedForeground, textAlign: 'center' }]}>¿Dónde quieres trabajar ahora?</Text>
          <AppButton testID="driver-zone-return" label={`Regresar a mi zona (${zone.anchor?.label ?? 'mi zona'})`} onPress={() => onZoneDecision('return')} />
          <Text style={[styles.small, { color: colors.mutedForeground, textAlign: 'center' }]}>Te mostramos viajes que te llevan de vuelta y los de tu zona.</Text>
          <AppButton testID="driver-zone-stay" label="Quedarme a trabajar aquí" variant="secondary" onPress={() => onZoneDecision('stay')} />
          <Text style={[styles.small, { color: colors.mutedForeground, textAlign: 'center' }]}>Tu zona se mueve a donde estás ahora.</Text>
        </View>
      </View>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  banner: { position: 'absolute', left: 12, right: 12, backgroundColor: '#000000', borderRadius: 14, padding: 14, gap: 4, elevation: 6 },
  bannerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bannerDot: { width: 10, height: 10, borderRadius: 2 },
  bannerTitle: { color: '#FFFFFF', fontFamily: 'Jakarta-Bold', fontSize: 18, flex: 1 },
  bannerSub: { color: '#D4D4D8', fontFamily: 'Jakarta', fontSize: 13 },
  panelWrap: { position: 'absolute', left: 0, right: 0 },
  bottom: { borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 18, paddingTop: 14, paddingBottom: 12, gap: 12, elevation: 8 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  barIcon: { width: 40, alignItems: 'center' },
  barTitle: { fontFamily: 'Jakarta-Bold', fontSize: 19 },
  small: { fontFamily: 'Jakarta', fontSize: 13, lineHeight: 18 },
  error: { fontFamily: 'Jakarta-Medium', fontSize: 14, textAlign: 'center' },
  riderRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  round: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  riderName: { fontFamily: 'Jakarta-Bold', fontSize: 22 },
  slide: { flex: 1, height: 58, borderRadius: 12, flexDirection: 'row', alignItems: 'center', paddingLeft: 6 },
  slideKnob: { width: 46, height: 46, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  slideText: { flex: 1, textAlign: 'center', fontFamily: 'Jakarta-Bold', fontSize: 18, marginRight: 46 },
  navButton: { width: 58, height: 58, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  request: { borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, gap: 12, elevation: 10 },
  requestTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  categoryPill: { borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  categoryText: { fontFamily: 'Jakarta-Bold', fontSize: 15 },
  closeRound: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  cash: { fontFamily: 'Jakarta-SemiBold', fontSize: 14 },
  stops: { gap: 2 },
  stop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stopDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 3 },
  stopSquare: { width: 11, height: 11, borderRadius: 2 },
  stopLine: { width: 2, height: 16, marginLeft: 5 },
  stopTitle: { fontFamily: 'Jakarta-Bold', fontSize: 16 },
  acceptButton: { height: 60, borderRadius: 14, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  countdown: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: 'rgba(255,255,255,.22)' },
  acceptText: { color: '#FFFFFF', fontFamily: 'Jakarta-Bold', fontSize: 20 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,.55)' },
  modal: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingTop: 10, gap: 8 },
  grip: { alignSelf: 'center', width: 42, height: 4, borderRadius: 8, opacity: .6 },
  modalTitle: { fontFamily: 'Jakarta-Bold', fontSize: 22, textAlign: 'center' },
  section: { fontFamily: 'Jakarta-Bold', fontSize: 17, marginTop: 10, marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  rowTitle: { fontFamily: 'Jakarta-SemiBold', fontSize: 16 },
  redDot: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#DC2626' },
  stopRequests: { alignItems: 'center', gap: 6, paddingTop: 18 },
  hand: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  earnings: { position: 'absolute', alignSelf: 'center', borderRadius: 26, paddingHorizontal: 22, paddingVertical: 8, alignItems: 'center', elevation: 6 },
  earningsText: { fontFamily: 'Jakarta-Bold', fontSize: 22 },
  earningsSub: { fontFamily: 'Jakarta', fontSize: 11, opacity: .8 },
  cornerButton: { position: 'absolute', width: 50, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center', elevation: 6 },
  initial: { fontFamily: 'Jakarta-Bold', fontSize: 20 },
  goWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', gap: 10 },
  go: { width: 108, height: 108, borderRadius: 54, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center', borderWidth: 6, borderColor: 'rgba(255,255,255,.85)', elevation: 8 },
  goText: { color: '#FFFFFF', fontFamily: 'Jakarta-Bold', fontSize: 17 },
  zoneBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
  zoneBadgeText: { color: '#FFFFFF', fontFamily: 'Jakarta-SemiBold', fontSize: 13, flexShrink: 1 },
  kmRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingLeft: 36, paddingVertical: 8 },
  kmChip: { borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8 },
  returning: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#16A34A', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, elevation: 6 },
  centerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,.6)', justifyContent: 'center', padding: 24 },
  decision: { borderRadius: 22, padding: 22, gap: 10 },
  stopPill: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 26, paddingHorizontal: 18, paddingVertical: 12, elevation: 6 },
});
