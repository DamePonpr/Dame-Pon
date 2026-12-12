// Driver screen, Wayride "Driver view" layout: availability, zone, earnings,
// active trip and incoming offers (one at a time, 25 s to respond).
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Linking, Modal, Platform, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TripFareEstimate } from '@workspace/dame-pon-shared/components/FareEstimateCard';
import { TripFareSummary, paymentLine } from '@workspace/dame-pon-shared/components/TripFareSummary';
import { WaitTimer } from '@workspace/dame-pon-shared/components/WaitTimer';
import { BrandHeader, StatusPill, StopConnector, WButton, WCard, useWayrideTheme } from '@workspace/dame-pon-shared/components/WayrideKit';
import { formatUsd } from '@workspace/dame-pon-shared/lib/fareEstimate';
import { getDriverEarnings, getTripHistory, type DriverEarnings, type Trip, type TripHistoryItem, type TripParty } from '@workspace/dame-pon-shared/lib/rideService';
import type { useDriverHome } from '@/hooks/useDriverHome';
import { navigationUrls } from '../lib/navigationLinks';
import { NoShowButton } from './NoShowButton';
import { isInsideZone, KM_CHOICES, type ClassifiedTrip, type DriverZone, type ZoneMode } from '../lib/driverZone';

type Home = ReturnType<typeof useDriverHome>;

const OFFER_SECONDS = 25;
const PROBLEMS: Array<[string, string]> = [
  ['accepted_by_mistake', 'Acepté el viaje por error'],
  ['pickup_route_problem', 'Hay un problema con la ruta hacia la recogida'],
  ['not_worth_it', 'No vale la pena iniciar el viaje'],
  ['unsafe_pickup', 'Punto de recogida poco seguro'],
  ['vehicle_problem', 'Problema con el vehículo'],
];
const STATUS: Record<string, string> = {
  requested: 'Solicitado', offered: 'Ofrecido', accepted: 'Aceptado', arrived: 'Llegaste', in_progress: 'En viaje',
  completed: 'Completado', cancelled: 'Cancelado',
};
const kmLabel = (km: number) => km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
const ZONES: Array<[ZoneMode, string, string]> = [
  ['municipio', 'Zona municipal', 'Viajes que empiezan en tu municipio.'],
  ['limitrofes', 'Municipio y pueblos limítrofes', 'Tu pueblo y los de alrededor.'],
  ['isla', 'Toda la isla', 'Cualquier recogida en Puerto Rico.'],
];

export function DriverDashboard({ home, party, offers, zone, onZone, onAnchorHere, zoneDecision, onZoneDecision, onStartTrip, firstName, vehicleLabel, plate }: {
  home: Home; party: TripParty | null; offers: ClassifiedTrip<Trip>[];
  zone: DriverZone; onZone: (next: DriverZone) => void; onAnchorHere: () => void;
  zoneDecision: boolean; onZoneDecision: (choice: 'return' | 'stay') => void;
  onStartTrip: () => void; firstName: string; vehicleLabel: string | null; plate: string | null;
}) {
  const t = useWayrideTheme();
  const insets = useSafeAreaInsets();
  const [earnings, setEarnings] = useState<DriverEarnings | null>(null);
  const [recent, setRecent] = useState<TripHistoryItem[]>([]);
  const [problems, setProblems] = useState(false);
  const [now, setNow] = useState(Date.now());
  const trip = home.activeTrip;
  const status = trip?.status;
  const driverId = home.setup?.driver?.id;

  useEffect(() => {
    let alive = true;
    const load = () => {
      void getDriverEarnings().then(value => { if (alive) setEarnings(value); });
      if (driverId) void getTripHistory(driverId, 'conductor').then(result => { if (alive && result.data) setRecent(result.data.slice(0, 5)); });
    };
    load();
    const timer = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(timer); };
  }, [driverId, home.completion, status]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);

  const riderName = party?.rider_name ?? party?.passenger_name ?? 'Pasajero';
  const riderPhone = party?.rider_phone ?? party?.passenger_phone ?? null;
  const navigate = (lat: unknown, lng: unknown) => {
    const target = { latitude: Number(lat), longitude: Number(lng) };
    if (!Number.isFinite(target.latitude) || !Number.isFinite(target.longitude)) {
      Alert.alert('Sin coordenadas', 'Este viaje no tiene coordenadas válidas para navegar.'); return;
    }
    const urls = navigationUrls(target);
    Alert.alert('Navegar', 'Tu ubicación se sigue compartiendo. Vuelve a Pa’Hora para marcar cada paso del viaje.', [
      { text: 'Waze', onPress: () => void Linking.openURL(urls.waze).catch(() => Alert.alert('No pudimos abrir tu app de navegación.')) },
      { text: 'Google Maps', onPress: () => void Linking.openURL(urls.google).catch(() => Alert.alert('No pudimos abrir tu app de navegación.')) },
      { text: 'Cancelar', style: 'cancel' },
    ]);
  };
  const cancelTrip = (code?: string, label?: string) => Alert.alert(label ?? '¿Cancelar este viaje?',
    'Se le avisará al pasajero. Esto no se puede deshacer.', [
      { text: 'Mantener viaje', style: 'cancel' },
      { text: 'Cancelar viaje', style: 'destructive', onPress: () => { setProblems(false); void home.cancel(code); } },
    ]);
  const complete = () => Alert.alert('¿Completar el viaje?', `Confirma que dejaste a ${riderName} en su destino.`, [
    { text: 'Todavía no', style: 'cancel' }, { text: 'Completar viaje', onPress: () => void home.updateStatus('completed') },
  ]);

  const gpsState = home.tracking.state;
  const lastFix = home.tracking.lastPublishedAt
    ? new Date(home.tracking.lastPublishedAt).toLocaleString('es-PR', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : null;
  const away = zone.returning && home.driverLocation && !isInsideZone(zone, home.driverLocation);

  return <View testID="driver-dashboard" style={{ flex: 1, backgroundColor: t.canvas }}>
    <View style={{ paddingTop: insets.top, backgroundColor: t.surface }}>
      <BrandHeader initial={firstName} onAvatar={() => router.push('/(root)/(tabs)/profile')} />
    </View>
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 110 }]}
      refreshControl={<RefreshControl refreshing={false} onRefresh={() => void home.retry()} />}>
      <View style={styles.titleRow}>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={[styles.h1, { color: t.foreground }]}>Tu día de trabajo.</Text>
          <Text style={[styles.lead, { color: t.mutedForeground }]}>Mantente conectado. Toma el próximo buen viaje.</Text>
        </View>
        <Pressable testID="driver-refresh" accessibilityLabel="Actualizar" onPress={() => void home.retry()} style={[styles.roundBtn, { borderColor: t.border }]}>
          <Feather name="refresh-cw" size={18} color={t.foreground} />
        </Pressable>
      </View>

      {/* ---------------------------------------------------------- availability */}
      <WCard testID="driver-availability-card">
        <View style={styles.row}>
          <View style={[styles.iconTile, { backgroundColor: t.signalSoft }]}><MaterialCommunityIcons name="car-side" size={22} color={t.foreground} /></View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.h3, { color: t.foreground }]}>Disponibilidad</Text>
            <Text style={[styles.body, { color: t.mutedForeground }]}>{home.isOnline ? 'Estás disponible para viajes nuevos' : 'No estás recibiendo viajes'}</Text>
          </View>
          <Switch testID="driver-availability" accessibilityLabel="Disponibilidad" value={home.tracking.enabled}
            disabled={home.actionLoading && !home.tracking.enabled} onValueChange={value => void home.toggleOnline(value)}
            trackColor={{ false: t.border, true: t.signal }} thumbColor="#FFFFFF" />
        </View>
        <View style={[styles.row, { gap: 14 }]}>
          <StatusPill label="Aprobado" tone="good" />
          <Pressable testID="driver-edit-vehicle" onPress={() => router.push('/(root)/(tabs)/profile')} style={styles.inlineLink}>
            <Feather name="edit-2" size={14} color={t.foreground} /><Text style={[styles.linkText, { color: t.foreground }]}>Editar vehículo</Text>
          </Pressable>
        </View>
        <Text style={[styles.small, { color: t.mutedForeground }]}>Activa tu disponibilidad para compartir tu ubicación GPS. Solo los conductores aprobados con una ubicación reciente reciben ofertas.</Text>
        {vehicleLabel ? <View><Text style={[styles.h4, { color: t.foreground }]}>{vehicleLabel}</Text>
          {plate ? <Text style={[styles.body, { color: t.mutedForeground }]}>{plate}</Text> : null}</View> : null}
        <WButton testID="driver-update-gps" variant="outline" icon="crosshair" label="Actualizar ubicación GPS" style={{ alignSelf: 'flex-start' }}
          onPress={() => void (home.isOnline ? home.retry() : home.toggleOnline(true))} disabled={home.actionLoading} />
        <Text style={[styles.small, { color: t.mutedForeground }]}>
          {lastFix ? `Última posición · ${lastFix}` : 'Todavía no has compartido tu ubicación.'}{'\n'}Usa el permiso del teléfono. Sin viaje activo, si sales de la app más de 10 segundos quedas desconectado.</Text>
        {home.tracking.message && (gpsState === 'permission_denied' || gpsState === 'services_disabled' || gpsState === 'error')
          ? <Text style={[styles.small, { color: t.warn }]}>{home.tracking.message}</Text> : null}
        {gpsState === 'permission_denied' && Platform.OS !== 'web'
          ? <WButton variant="outline" label="Abrir permisos del teléfono" onPress={() => void Linking.openSettings()} /> : null}
      </WCard>

      {/* ------------------------------------------------------------------ zone */}
      <WCard testID="driver-zone-card">
        <View style={styles.row}>
          <View style={[styles.iconTile, { backgroundColor: t.signalSoft }]}><Feather name="map" size={20} color={t.foreground} /></View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.h3, { color: t.foreground }]}>Dónde recibir viajes</Text>
            <Text style={[styles.body, { color: t.mutedForeground }]}>Tu zona: {zone.mode === 'isla' ? 'toda la isla' : zone.anchor?.label ?? 'se fija cuando te conectes'}</Text>
          </View>
        </View>
        {ZONES.map(([mode, title, subtitle]) => {
          const selected = zone.mode === mode;
          return <View key={mode}>
            <Pressable testID={`driver-zone-${mode}`} accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={() => onZone({ ...zone, mode })}
              style={[styles.option, { borderColor: selected ? t.signal : t.border, backgroundColor: selected ? t.signalSoft : t.surface }]}>
              <Feather name={selected ? 'check-circle' : 'circle'} size={20} color={t.foreground} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.h4, { color: t.foreground }]}>{mode === 'isla' ? title : `${title} (${zone.km[mode]} km)`}</Text>
                <Text style={[styles.small, { color: t.mutedForeground }]}>{subtitle}</Text>
              </View>
            </Pressable>
            {selected && mode !== 'isla' ? <View style={styles.chips}>{KM_CHOICES[mode].map(km => {
              const on = zone.km[mode] === km;
              return <Pressable key={km} testID={`driver-zone-km-${mode}-${km}`} onPress={() => onZone({ ...zone, km: { ...zone.km, [mode]: km } })}
                style={[styles.chip, { backgroundColor: on ? t.signal : t.surface, borderColor: on ? t.signal : t.border }]}>
                <Text style={[styles.chipText, { color: on ? t.signalText : t.foreground }]}>{km} km</Text></Pressable>;
            })}</View> : null}
          </View>;
        })}
        {zone.mode !== 'isla' ? <>
          <WButton testID="driver-zone-anchor-here" variant="outline" icon="navigation" label="Mover mi zona a donde estoy ahora"
            onPress={onAnchorHere} disabled={!home.driverLocation} />
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.h4, { color: t.foreground }]}>Avisarme de viajes fuera de mi zona</Text>
              <Text style={[styles.small, { color: t.mutedForeground }]}>Llegan marcados en naranja, después de los de tu zona. Si te gusta lo que paga, lo aceptas.</Text>
            </View>
            <Switch testID="driver-zone-alerts" value={zone.outOfZoneAlerts} onValueChange={value => onZone({ ...zone, outOfZoneAlerts: value })}
              trackColor={{ false: t.border, true: t.warn }} thumbColor="#FFFFFF" />
          </View>
        </> : null}
        {away ? <Pressable testID="driver-returning" onPress={() => onZone({ ...zone, returning: false })} style={[styles.banner, { backgroundColor: t.goodSoft }]}>
          <Feather name="home" size={16} color={t.good} />
          <Text style={[styles.small, { color: t.good, flex: 1 }]}>Regresando a {zone.anchor?.label ?? 'tu zona'}: primero te llegan viajes que te acercan. Toca para ver todo.</Text>
        </Pressable> : null}
      </WCard>

      {/* -------------------------------------------------------------- earnings */}
      <WCard testID="driver-earnings-card">
        <View style={styles.between}>
          <Text style={[styles.body, { color: t.mutedForeground }]}>Ganancias estimadas de hoy</Text>
          <Feather name="credit-card" size={20} color={t.foreground} />
        </View>
        <Text style={[styles.big, { color: t.foreground }]}>{formatUsd(earnings?.todayCents ?? 0)}</Text>
        <Text style={[styles.small, { color: t.mutedForeground }]}>Esta semana: {formatUsd(earnings?.weekCents ?? 0)}. Tu parte de los viajes completados, no pagos ya recibidos.</Text>
      </WCard>
      <WCard>
        <View style={styles.between}>
          <Text style={[styles.body, { color: t.mutedForeground }]}>Viajes completados hoy</Text>
          <Feather name="check-circle" size={20} color={t.foreground} />
        </View>
        <Text style={[styles.big, { color: t.foreground }]}>{earnings?.todayTrips ?? 0}</Text>
        <Text style={[styles.small, { color: t.mutedForeground }]}>Esta semana: {earnings?.weekTrips ?? 0}</Text>
      </WCard>

      {/* ----------------------------------------------------------- active trip */}
      {trip ? <WCard testID="driver-active-trip">
        <View style={styles.between}>
          <Text style={[styles.h2, { color: t.foreground }]}>Tu viaje activo</Text>
          <StatusPill label={STATUS[status ?? ''] ?? String(status)} />
        </View>
        <StopConnector pickup={trip.pickup_address} dropoff={trip.dropoff_address} pickupLabel={null} dropoffLabel={null} compact />
        <View style={[styles.row, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border, paddingTop: 12 }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.h3, { color: t.foreground }]}>{riderName}</Text>
            <Text style={[styles.small, { color: t.mutedForeground }]}>
              {trip.requested_vehicle_type === 'suv' ? 'Pa’Hora XL · ' : ''}{paymentLine(trip.payment_method, 'driver')}
              {party?.rider_name ? ` · Lo pidió ${party.passenger_name ?? 'otra persona'}` : ''}</Text>
          </View>
          <Pressable testID="driver-call-rider" accessibilityLabel={`Llamar a ${riderName}`} disabled={!riderPhone}
            onPress={() => riderPhone && void Linking.openURL(`tel:${riderPhone.replace(/[^0-9+]/g, '')}`)}
            style={[styles.roundBtn, { borderColor: t.border, opacity: riderPhone ? 1 : .4 }]}><Feather name="phone" size={18} color={t.foreground} /></Pressable>
          <Pressable testID="driver-chat-rider" accessibilityLabel="Mensaje" onPress={() => router.push('/(root)/(tabs)/chat')}
            style={[styles.roundBtn, { borderColor: t.border }]}><Feather name="message-circle" size={18} color={t.foreground} /></Pressable>
        </View>
        {status === 'arrived' ? <WaitTimer arrivedAt={trip.arrived_at} audience="driver" /> : null}
        {status === 'in_progress' ? <TripFareSummary trip={trip} audience="driver" /> : null}
        <WButton testID="driver-trip-action" icon={status === 'accepted' ? 'map-pin' : status === 'arrived' ? 'play' : 'check'}
          variant={status === 'in_progress' ? 'danger' : 'primary'} loading={home.actionLoading} style={{ alignSelf: 'flex-start' }}
          label={status === 'accepted' ? 'Marcar llegada' : status === 'arrived' ? 'Iniciar viaje' : 'Completar viaje'}
          onPress={() => { if (status === 'accepted') void home.markArrived(); else if (status === 'arrived') onStartTrip(); else complete(); }} />
        {status === 'arrived' ? <NoShowButton arrivedAt={trip.arrived_at} onReport={() => void home.cancel('no_show')} loading={home.actionLoading} /> : null}
        <WButton testID="driver-navigate" variant="outline" icon="navigation" style={{ alignSelf: 'flex-start' }}
          label={status === 'in_progress' ? 'Navegar al destino' : 'Navegar a la recogida'}
          onPress={() => status === 'in_progress' ? navigate(trip.dropoff_lat, trip.dropoff_lng) : navigate(trip.pickup_lat, trip.pickup_lng)} />
        <View style={styles.row}>
          {status !== 'in_progress' ? <WButton testID="driver-cancel-trip" variant="link" label="Cancelar viaje" onPress={() => setProblems(true)} /> : null}
          <WButton testID="driver-safety" variant="link" icon="shield" label="Seguridad" onPress={() => Alert.alert('Seguridad', '¿Qué quieres hacer?', [
            { text: 'Compartir mi viaje', onPress: () => void Share.share({ message: [`Estoy en un viaje de Pa’Hora con ${riderName}.`,
              `De: ${trip.pickup_address}`, `A: ${trip.dropoff_address}`,
              home.driverLocation ? `Mi ubicación: https://maps.google.com/?q=${home.driverLocation.latitude},${home.driverLocation.longitude}` : '',
            ].filter(Boolean).join('\n') }).catch(() => undefined) },
            { text: 'Llamar al 911', style: 'destructive', onPress: () => void Linking.openURL('tel:911') },
            { text: 'Cerrar', style: 'cancel' },
          ])} />
        </View>
        {home.error ? <Text style={[styles.small, { color: t.destructive }]}>{home.error}</Text> : null}
      </WCard> : null}

      {/* -------------------------------------------------------- incoming offers */}
      <View style={{ gap: 4, marginTop: 8 }}>
        <Text style={[styles.h2, { color: t.foreground }]}>Ofertas entrantes</Text>
        <Text style={[styles.body, { color: t.mutedForeground }]}>{offers.length} disponible{offers.length === 1 ? '' : 's'}</Text>
      </View>
      {!trip && home.error ? <Text style={[styles.small, { color: t.destructive }]}>{home.error}</Text> : null}
      {offers.length === 0 ? <WCard>
        <View style={[styles.iconTile, { backgroundColor: t.signalSoft, alignSelf: 'center' }]}><Feather name="git-pull-request" size={20} color={t.foreground} /></View>
        <Text style={[styles.h3, { color: t.foreground, textAlign: 'center' }]}>{home.isOnline ? 'El próximo viaje empieza aquí.' : 'Conéctate para recibir ofertas.'}</Text>
        <Text style={[styles.small, { color: t.mutedForeground, textAlign: 'center' }]}>
          {home.isOnline ? 'Cuando un pasajero pida cerca de ti, te llega la oferta aquí. Mantén esta pantalla abierta para responder.'
            : 'Los conductores aprobados, conectados y con GPS reciente reciben ofertas automáticamente.'}</Text>
      </WCard> : offers.map(({ trip: offer, km, tag, outsideKm }) => {
        const expires = offer.offer_expires_at ? Date.parse(offer.offer_expires_at) : NaN;
        const left = Number.isFinite(expires) ? Math.max(0, Math.min(OFFER_SECONDS, Math.ceil((expires - now) / 1000))) : null;
        const tripKm = Number(offer.distance_km);
        const tripMin = Number.isFinite(tripKm) && tripKm > 0 ? Math.max(1, Math.round(tripKm / 0.6)) : null;
        return <WCard key={offer.id} testID="driver-offer">
          <View style={styles.between}>
            <TripFareEstimate trip={offer} scope={driverId ?? 'driver'} audience="driver" compact />
            <StatusPill testID="driver-offer-timer" tone={left != null && left <= 8 ? 'warn' : 'signal'}
              label={left == null ? 'Responde pronto' : left === 0 ? 'Oferta vencida' : `${left}s para responder`} />
          </View>
          {tag === 'outside' ? <View testID="driver-offer-outside" style={[styles.banner, { backgroundColor: t.warnSoft }]}>
            <Feather name="alert-triangle" size={14} color={t.warn} />
            <Text style={[styles.small, { color: t.warn, flex: 1 }]}>Fuera de tu zona{outsideKm != null ? ` · ${outsideKm.toFixed(0)} km más allá de ${zone.anchor?.label ?? 'tu zona'}` : ''}</Text></View> : null}
          {tag === 'homeward' ? <View testID="driver-offer-homeward" style={[styles.banner, { backgroundColor: t.goodSoft }]}>
            <Feather name="home" size={14} color={t.good} /><Text style={[styles.small, { color: t.good, flex: 1 }]}>Te acerca a {zone.anchor?.label ?? 'tu zona'}</Text></View> : null}
          <StopConnector pickup={offer.pickup_address} dropoff={offer.dropoff_address} pickupLabel={null} dropoffLabel={null} compact />
          <Text style={[styles.small, { color: t.mutedForeground }]}>
            {[Number.isFinite(tripKm) && tripKm > 0 ? kmLabel(tripKm) : null, tripMin ? `${tripMin} min` : null, 'Tarifa estimada',
              offer.payment_method === 'credit' ? 'Fiado' : 'Efectivo'].filter(Boolean).join(' · ')}
            {km != null ? `\nRecogida a ${kmLabel(km)} de ti` : ''}{offer.rider_name ? ` · Recoges a ${offer.rider_name}` : ''}</Text>
          {offer.requested_vehicle_type === 'suv' ? <StatusPill label="Pa’Hora XL · 6 asientos" /> : null}
          <View style={styles.row}>
            <WButton testID="driver-accept-offer" icon="check" label="Aceptar viaje" loading={home.actionLoading} disabled={left === 0}
              onPress={() => void home.accept(offer)} />
            <WButton testID="driver-decline-offer" variant="outline" label="Rechazar" disabled={home.actionLoading}
              onPress={() => void home.decline(offer)} />
          </View>
        </WCard>;
      })}

      {/* ---------------------------------------------------------- recent trips */}
      <Text style={[styles.h2, { color: t.foreground, marginTop: 8 }]}>Viajes recientes</Text>
      {recent.length === 0 ? <WCard>
        <Text style={[styles.h3, { color: t.foreground, textAlign: 'center' }]}>Todavía no hay viajes.</Text>
        <Text style={[styles.small, { color: t.mutedForeground, textAlign: 'center' }]}>Cada viaje tiene su historia. Aquí aparecerán los tuyos.</Text>
      </WCard> : recent.map(({ trip: item }) => <Pressable key={item.id} onPress={() => router.push('/(root)/(tabs)/rides')}>
        <WCard style={{ gap: 8 }}>
          <View style={styles.between}>
            <StatusPill label={STATUS[item.status] ?? item.status} tone={item.status === 'completed' ? 'good' : 'muted'} />
            <Text style={[styles.h4, { color: t.foreground }]}>{item.fare_final != null ? formatUsd(Math.round(Number(item.fare_final) * 100)) : ''}</Text>
          </View>
          <StopConnector pickup={item.pickup_address} dropoff={item.dropoff_address} pickupLabel={null} dropoffLabel={null} compact />
        </WCard>
      </Pressable>)}
    </ScrollView>

    <Modal transparent animationType="slide" visible={problems && !!trip} onRequestClose={() => setProblems(false)}>
      <Pressable style={styles.backdrop} onPress={() => setProblems(false)} />
      <View style={[styles.sheet, { backgroundColor: t.surface, paddingBottom: insets.bottom + 18 }]}>
        <Text accessibilityRole="header" style={[styles.h2, { color: t.foreground }]}>¿Por qué cancelas?</Text>
        {PROBLEMS.map(([code, label]) => <Pressable key={code} testID={`driver-problem-${code}`} onPress={() => cancelTrip(code, label)}
          style={[styles.option, { borderColor: t.border }]}><Feather name="x-circle" size={18} color={t.foreground} />
          <Text style={[styles.h4, { color: t.foreground, flex: 1 }]}>{label}</Text></Pressable>)}
        {status === 'arrived' ? <Text style={[styles.small, { color: t.mutedForeground }]}>Si el pasajero no llega, usa “El pasajero no se presentó” después de 5 minutos: así se cobra el cargo de $5.</Text> : null}
        <WButton variant="link" label="Volver" onPress={() => setProblems(false)} />
      </View>
    </Modal>

    <Modal transparent animationType="fade" visible={zoneDecision && !trip} onRequestClose={() => onZoneDecision('return')}>
      <View style={styles.center}>
        <View testID="driver-zone-decision" style={[styles.dialog, { backgroundColor: t.surface }]}>
          <Feather name="map-pin" size={28} color={t.warn} style={{ alignSelf: 'center' }} />
          <Text accessibilityRole="header" style={[styles.h2, { color: t.foreground, textAlign: 'center' }]}>Terminaste fuera de tu zona</Text>
          <Text style={[styles.body, { color: t.mutedForeground, textAlign: 'center' }]}>¿Dónde quieres trabajar ahora?</Text>
          <WButton testID="driver-zone-return" icon="home" label={`Regresar a mi zona (${zone.anchor?.label ?? 'mi zona'})`} onPress={() => onZoneDecision('return')} />
          <Text style={[styles.small, { color: t.mutedForeground, textAlign: 'center' }]}>Primero te llegan viajes que te llevan de vuelta, y los de tu zona.</Text>
          <WButton testID="driver-zone-stay" variant="outline" icon="map-pin" label="Quedarme a trabajar aquí" onPress={() => onZoneDecision('stay')} />
          <Text style={[styles.small, { color: t.mutedForeground, textAlign: 'center' }]}>Tu zona se mueve a donde estás ahora.</Text>
        </View>
      </View>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  content: { padding: 18, gap: 14 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginTop: 6, marginBottom: 4 },
  h1: { fontFamily: 'Jakarta-Bold', fontSize: 30, letterSpacing: -0.8 },
  h2: { fontFamily: 'Jakarta-Bold', fontSize: 21, letterSpacing: -0.3 },
  h3: { fontFamily: 'Jakarta-Bold', fontSize: 17 },
  h4: { fontFamily: 'Jakarta-SemiBold', fontSize: 15 },
  lead: { fontFamily: 'Jakarta', fontSize: 14, marginTop: 6 },
  body: { fontFamily: 'Jakarta', fontSize: 14, lineHeight: 20 },
  small: { fontFamily: 'Jakarta', fontSize: 12.5, lineHeight: 18 },
  big: { fontFamily: 'Jakarta-Bold', fontSize: 30, letterSpacing: -0.6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  iconTile: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  roundBtn: { width: 42, height: 42, borderRadius: 21, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  inlineLink: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  linkText: { fontFamily: 'Jakarta-SemiBold', fontSize: 14 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 14, padding: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingLeft: 32, paddingTop: 8 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 },
  chipText: { fontFamily: 'Jakarta-SemiBold', fontSize: 13 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,.45)' },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 20, gap: 10 },
  center: { flex: 1, backgroundColor: 'rgba(0,0,0,.55)', justifyContent: 'center', padding: 24 },
  dialog: { borderRadius: 22, padding: 22, gap: 10 },
});
