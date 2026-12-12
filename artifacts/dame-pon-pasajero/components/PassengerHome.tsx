import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Image, Linking, Modal, Pressable, ScrollView, Share, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LiveRideMap } from '@workspace/dame-pon-shared/components/LiveRideMap';
import { TripCompletionScreen } from '@workspace/dame-pon-shared/components/TripCompletionScreen';
import { TripFareSummary } from '@workspace/dame-pon-shared/components/TripFareSummary';
import { WaitTimer } from '@workspace/dame-pon-shared/components/WaitTimer';
import { formatUsd } from '@workspace/dame-pon-shared/lib/fareEstimate';
import { passengerCancelFeeCents } from '@workspace/dame-pon-shared/lib/waitFee';
import { BrandHeader, StatRow, StatusPill, StopConnector, WButton, WCard, useWayrideTheme } from '@workspace/dame-pon-shared/components/WayrideKit';
import { useRoadRoute } from '@workspace/dame-pon-shared/hooks/useRoadRoute';
import { tripRoutePoints } from '@workspace/dame-pon-shared/lib/roadRouting';
import { getTripParty, type TripParty } from '@workspace/dame-pon-shared/lib/rideService';
import type { Profile } from '@workspace/dame-pon-shared/context/AuthContext';
import { usePassengerHome } from '@/hooks/usePassengerHome';
import { PassengerTripPlanner } from './PassengerTripPlanner';

const kmBetween = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
  const r = (d: number) => d * Math.PI / 180;
  const h = Math.sin(r(b.latitude - a.latitude) / 2) ** 2 + Math.cos(r(a.latitude)) * Math.cos(r(b.latitude)) * Math.sin(r(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};
const clock = (date: Date) => date.toLocaleTimeString('es-PR', { hour: 'numeric', minute: '2-digit' });

export function PassengerHome({ profile, userId, onSignOut, onSessionExpired }: {
  profile: Profile;
  userId: string;
  onSignOut: () => void;
  onSessionExpired: () => void;
}) {
  const t = useWayrideTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const home = usePassengerHome(userId, onSessionExpired);
  const trip = home.activeTrip;
  const [party, setParty] = useState<TripParty | null>(null);
  const [safety, setSafety] = useState(false);
  const status = trip?.status;
  const searching = status === 'requested' || status === 'offered';
  const pickup = trip ? { latitude: Number(trip.pickup_lat), longitude: Number(trip.pickup_lng) } : null;
  const points = tripRoutePoints(trip);
  // Before pickup the map shows the driver coming; during the ride, the route to the destination.
  const driverLeg = (status === 'accepted' || status === 'arrived') && home.driverLocation && pickup
    ? { origin: home.driverLocation, destination: pickup } : null;
  const legPoints = driverLeg ?? points;
  const road = useRoadRoute(`${userId}:${trip?.id ?? 'active-trip'}:${driverLeg ? 'pickup' : 'trip'}`,
    legPoints?.origin ?? null, legPoints?.destination ?? null);

  useEffect(() => {
    if (!trip?.id || !trip.driver_id) { setParty(null); return; }
    let alive = true;
    void getTripParty(trip.id).then(result => { if (alive && result.data) setParty(result.data); });
    return () => { alive = false; };
  }, [trip?.id, trip?.driver_id, status]);

  if (home.completion) {
    return <TripCompletionScreen trip={home.completion.trip} isDriver={false} onContinue={home.clearCompletion} />;
  }
  if (!trip) return <PassengerTripPlanner key={userId} userId={userId} profile={profile} home={home} onSignOut={onSignOut} />;

  const minutesToPickup = status === 'accepted' && home.driverLocation && pickup
    ? Math.max(1, road.route && driverLeg ? Math.round(road.route.durationSeconds / 60) : Math.ceil(kmBetween(home.driverLocation, pickup) / 0.5))
    : null;
  const arrival = status === 'in_progress' && road.route ? new Date(Date.now() + road.route.durationSeconds * 1000) : null;
  // Wayride headlines, one per trip state.
  const headline = status === 'requested' ? 'Buscando tu viaje.'
    : status === 'offered' ? 'Un buen viaje está cerca.'
    : status === 'accepted' ? (minutesToPickup ? `Tu conductor llega en ${minutesToPickup} min.` : 'Tu conductor va en camino.')
    : status === 'arrived' ? 'Tu conductor llegó.'
    : status === 'in_progress' ? (arrival ? `Vas en camino. Llegas a las ${clock(arrival)}.` : 'Vas en camino.')
    : 'Tu viaje';
  const pill = status === 'requested' ? 'Solicitado' : status === 'offered' ? 'Ofrecido' : status === 'accepted' ? 'Aceptado'
    : status === 'arrived' ? 'Llegó' : status === 'in_progress' ? 'En viaje' : String(status);
  const vehicle = [party?.vehicle_color, party?.vehicle_make, party?.vehicle_model].filter(Boolean).join(' ');
  const cancel = () => {
    const fee = passengerCancelFeeCents(trip);
    Alert.alert('¿Cancelar este viaje?',
      fee > 0 ? `Tu conductor ya va en camino o llegó. Si cancelas ahora se cobrarán ${formatUsd(fee)}, que se sumarán a tu próximo viaje.` : 'Se le avisará al conductor. Puedes cancelar sin costo.',
      [{ text: 'Mantener viaje', style: 'cancel' },
       { text: fee > 0 ? `Cancelar (${formatUsd(fee)})` : 'Cancelar viaje', style: 'destructive', onPress: () => void home.cancel() }]);
  };
  const shareTrip = () => void Share.share({ message: [
    `Voy en un viaje de Pa’Hora.`,
    party?.driver_name ? `Conductor: ${party.driver_name}` : null,
    party?.vehicle_plate ? `Carro: ${vehicle} · Tablilla ${party.vehicle_plate}` : null,
    `De: ${trip.pickup_address}`, `A: ${trip.dropoff_address}`,
    home.driverLocation ? `Ubicación del carro: https://maps.google.com/?q=${home.driverLocation.latitude},${home.driverLocation.longitude}` : null,
  ].filter(Boolean).join('\n') }).catch(() => undefined);
  const pin = (trip.passenger_pin ?? '').split('');
  const mapHeight = Math.round(Math.min(320, height * .36));
  const distance = trip.distance_km != null && Number.isFinite(Number(trip.distance_km)) ? `${Number(trip.distance_km).toFixed(1)} km` : '—';
  const minutes = trip.distance_km != null && Number.isFinite(Number(trip.distance_km)) ? `${Math.max(1, Math.round(Number(trip.distance_km) / 0.6))} min` : '—';
  const estimate = trip.fare_final != null ? formatUsd(Math.round(Number(trip.fare_final) * 100))
    : trip.fare_estimate != null ? formatUsd(Math.round(Number(trip.fare_estimate) * 100)) : '—';

  return (
    <View testID="passenger-active-trip" style={[styles.screen, { backgroundColor: t.surface }]}>
      <View style={{ paddingTop: insets.top, backgroundColor: t.surface }}>
        <BrandHeader initial={profile.full_name ?? undefined} onAvatar={() => router.push('/(root)/(tabs)/profile')} />
      </View>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: insets.bottom + 110 }}>
        <View style={{ height: mapHeight }}>
          <LiveRideMap passengerLocation={null} driverLocation={home.driverLocation} pickupLocation={searching ? pickup : null}
            route={road.route} routePoints={legPoints} cameraBottomPadding={24} />
        </View>
        <View style={styles.panel}>
          <StatusPill label={pill} tone={status === 'arrived' ? 'good' : 'signal'} testID="passenger-trip-status" />
          <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[styles.headline, { color: t.foreground }]}>{headline}</Text>
          <Text style={[styles.body, { color: t.mutedForeground }]}>
            {searching ? 'Le ofrecemos tu viaje al conductor más cercano. Si no responde en 25 segundos, pasa al siguiente.'
              : 'Te mantenemos al tanto mientras avanza tu viaje.'}</Text>
          {home.error ? <Text style={[styles.body, { color: t.destructive }]}>{home.error}</Text> : null}

          <StopConnector pickup={trip.pickup_address} dropoff={trip.dropoff_address} pickupLabel="Recogida" dropoffLabel="Destino" />
          <StatRow items={[['Estimado', estimate], ['Distancia', distance], ['Tiempo', minutes]]} />
          {searching ? <Text style={[styles.small, { color: t.mutedForeground }]}>Si nadie acepta en {trip.scheduled_ride_id ? '15' : '5'} minutos, la solicitud se cancela sola y no se te cobra nada.</Text> : null}

          {(status === 'accepted' || status === 'arrived') && pin.length ? <WCard testID="passenger-pin-card" style={{ backgroundColor: t.signal, borderColor: t.signal, flexDirection: 'row', alignItems: 'center' }}>
            <Text style={[styles.pinLabel, { color: t.signalText }]}>PIN de tu viaje{'\n'}<Text style={styles.small}>Díselo al conductor para empezar</Text></Text>
            <View style={{ flexDirection: 'row', gap: 6 }}>{pin.map((digit, index) =>
              <View key={index} style={[styles.pinDigit, { backgroundColor: t.signalText }]}><Text style={[styles.pinDigitText, { color: t.signal }]}>{digit}</Text></View>)}</View>
          </WCard> : null}
          {status === 'arrived' ? <WaitTimer arrivedAt={trip.arrived_at} audience="passenger" /> : null}

          {trip.driver_id ? <WCard testID="passenger-driver-card">
            <Text style={[styles.small, { color: t.mutedForeground }]}>Tu conductor</Text>
            <View style={styles.driverRow}>
              {party?.driver_avatar_url ? <Image source={{ uri: party.driver_avatar_url }} style={styles.avatar} />
                : <View style={[styles.avatar, { backgroundColor: t.signalSoft, alignItems: 'center', justifyContent: 'center' }]}><Feather name="user" size={26} color={t.foreground} /></View>}
              <View style={{ flex: 1 }}>
                <Text style={[styles.driverName, { color: t.foreground }]}>{party?.driver_name ?? 'Tu conductor'}</Text>
                <Text style={[styles.small, { color: t.mutedForeground }]}>
                  {party?.driver_rating != null ? `★ ${party.driver_rating.toFixed(2)}` : ''}{party?.driver_trips != null ? ` · ${party.driver_trips} viajes` : ''}</Text>
                <Text style={[styles.small, { color: t.mutedForeground }]}>{home.driverPresence.label}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text testID="passenger-driver-plate" style={[styles.plate, { color: t.foreground }]}>{party?.vehicle_plate ?? '—'}</Text>
                <Text style={[styles.small, { color: t.mutedForeground }]}>{vehicle || 'Vehículo'}</Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <WButton testID="passenger-message-driver" variant="outline" icon="message-circle" label="Mensaje" style={{ flex: 1 }}
                onPress={() => router.push('/(root)/(tabs)/chat')} />
              <WButton testID="passenger-call-driver" variant="outline" icon="phone" label="Llamar" style={{ flex: 1 }} disabled={!party?.driver_phone}
                onPress={() => party?.driver_phone && void Linking.openURL(`tel:${party.driver_phone.replace(/[^0-9+]/g, '')}`)} />
            </View>
          </WCard> : null}

          {trip.rider_name ? <Text style={[styles.small, { color: t.mutedForeground }]}>Viaja: {trip.rider_name}{trip.rider_phone ? ` · ${trip.rider_phone}` : ''}</Text> : null}
          {status === 'in_progress' || trip.fare_final != null ? <TripFareSummary trip={trip} /> : null}

          {status !== 'in_progress' ? <WButton testID="passenger-cancel-trip" variant="outline" label="Cancelar viaje" onPress={cancel} loading={home.actionLoading} /> : null}
          <WButton testID="passenger-safety" variant="link" icon="shield" label="Seguridad" onPress={() => setSafety(true)} />
          <WButton testID="passenger-view-activity" variant="link" icon="file-text" label="Ver actividad del viaje" onPress={() => router.push('/(root)/(tabs)/rides')} />
          <View style={[styles.footer]}>
            <Feather name="shield" size={13} color={t.mutedForeground} />
            <Text style={[styles.small, { color: t.mutedForeground }]}>Tu viaje, en buenas manos.</Text>
          </View>
        </View>
      </ScrollView>

      <Modal transparent animationType="fade" visible={safety} onRequestClose={() => setSafety(false)}>
        <View style={styles.center}>
          <View style={[styles.dialog, { backgroundColor: t.surface }]}>
            <Text accessibilityRole="header" style={[styles.headline, { color: t.foreground, fontSize: 22 }]}>Seguridad</Text>
            <Pressable testID="safety-share" onPress={() => { setSafety(false); shareTrip(); }} style={[styles.row, { borderBottomColor: t.border }]}>
              <Feather name="share-2" size={20} color={t.foreground} /><View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { color: t.foreground }]}>Compartir mi viaje</Text>
                <Text style={[styles.small, { color: t.mutedForeground }]}>Envía el conductor, la tablilla y la ruta a alguien de confianza</Text></View></Pressable>
            <Pressable testID="safety-911" onPress={() => Alert.alert('¿Llamar al 911?', 'Usa esta opción solo en una emergencia.', [
              { text: 'No', style: 'cancel' }, { text: 'Llamar al 911', style: 'destructive', onPress: () => void Linking.openURL('tel:911') }])}
              style={[styles.row, { borderBottomColor: t.border }]}>
              <Feather name="alert-triangle" size={20} color="#B42335" /><View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { color: '#B42335' }]}>Llamar al 911</Text>
                <Text style={[styles.small, { color: t.mutedForeground }]}>Para emergencias</Text></View></Pressable>
            <WButton variant="outline" label="Cerrar" onPress={() => setSafety(false)} />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  panel: { paddingHorizontal: 20, paddingTop: 20, gap: 14 },
  headline: { fontFamily: 'Jakarta-Bold', fontSize: 30, lineHeight: 36, letterSpacing: -0.8 },
  body: { fontFamily: 'Jakarta', fontSize: 14, lineHeight: 20 },
  small: { fontFamily: 'Jakarta', fontSize: 12.5, lineHeight: 18 },
  cardTitle: { fontFamily: 'Jakarta-SemiBold', fontSize: 15 },
  pinLabel: { fontFamily: 'Jakarta-Bold', fontSize: 16, flex: 1 },
  pinDigit: { borderRadius: 10, width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
  pinDigitText: { fontFamily: 'Jakarta-Bold', fontSize: 22 },
  driverRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 54, height: 54, borderRadius: 27 },
  plate: { fontFamily: 'Jakarta-Bold', fontSize: 18, letterSpacing: 1 },
  driverName: { fontFamily: 'Jakarta-Bold', fontSize: 17 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingTop: 4 },
  center: { flex: 1, backgroundColor: 'rgba(8,19,33,.45)', justifyContent: 'center', padding: 18 },
  dialog: { borderRadius: 22, padding: 20, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
});
