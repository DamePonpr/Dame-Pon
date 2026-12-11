import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Linking, Modal, Pressable, ScrollView, Share, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppButton } from '@workspace/dame-pon-shared/components/AppButton';
import { LiveRideMap } from '@workspace/dame-pon-shared/components/LiveRideMap';
import { TripCompletionScreen } from '@workspace/dame-pon-shared/components/TripCompletionScreen';
import { TripFareSummary } from '@workspace/dame-pon-shared/components/TripFareSummary';
import { TripFareEstimate } from '@workspace/dame-pon-shared/components/FareEstimateCard';
import { WaitTimer } from '@workspace/dame-pon-shared/components/WaitTimer';
import { formatUsd } from '@workspace/dame-pon-shared/lib/fareEstimate';
import { passengerCancelFeeCents } from '@workspace/dame-pon-shared/lib/waitFee';
import { useColors } from '@workspace/dame-pon-shared/hooks/useColors';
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
const firstLine = (address?: string | null) => (address ?? '').split(',')[0]?.trim() || address || '';

export function PassengerHome({ profile, userId, onSignOut, onSessionExpired }: {
  profile: Profile;
  userId: string;
  onSignOut: () => void;
  onSessionExpired: () => void;
}) {
  const colors = useColors();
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
  const headline = searching ? 'Buscando tu conductor…'
    : status === 'accepted' ? (minutesToPickup ? `Tu conductor llega en ${minutesToPickup} min` : 'Tu conductor va en camino')
    : status === 'arrived' ? 'Tu conductor llegó'
    : status === 'in_progress' ? (arrival ? `Llegas a las ${clock(arrival)}` : 'En camino a tu destino')
    : 'Viaje';
  const vehicle = [party?.vehicle_color, party?.vehicle_make, party?.vehicle_model].filter(Boolean).join(' ');
  const cancel = () => {
    const fee = passengerCancelFeeCents(trip);
    Alert.alert('¿Cancelar el viaje?',
      fee > 0 ? `Tu conductor ya va en camino o llegó. Si cancelas ahora se cobrarán ${formatUsd(fee)}, que se sumarán a tu próximo viaje.` : 'Puedes cancelar sin costo.',
      [{ text: 'No cancelar', style: 'cancel' },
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
  const mapHeight = Math.round(height * .42);

  return (
    <View testID="passenger-active-trip" style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={{ height: mapHeight }}>
        <LiveRideMap passengerLocation={null} driverLocation={home.driverLocation} pickupLocation={searching ? pickup : null}
          route={road.route} routePoints={legPoints} cameraBottomPadding={40} />
        <Pressable testID="passenger-safety" accessibilityRole="button" onPress={() => setSafety(true)}
          style={[styles.safetyButton, { top: insets.top + 12, backgroundColor: colors.background }]}>
          <MaterialCommunityIcons name="shield-check" size={20} color="#3B82F6" />
          <Text style={[styles.safetyText, { color: colors.foreground }]}>Seguridad</Text></Pressable>
        {minutesToPickup && road.route ? <View style={[styles.mapTag, { backgroundColor: colors.foreground }]}>
          <Text style={[styles.mapTagText, { color: colors.background }]}>{(road.route.distanceMeters / 1000).toFixed(1)} km</Text></View> : null}
      </View>
      <ScrollView style={[styles.sheet, { backgroundColor: colors.background }]} showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 110, gap: 14 }}>
        <View style={[styles.grip, { backgroundColor: colors.mutedForeground }]} />
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[styles.headline, { color: colors.foreground }]}>{headline}</Text>
        {home.error ? <Text style={[styles.error, { color: colors.destructive }]}>{home.error}</Text> : null}

        {searching ? <View style={[styles.card, { borderColor: colors.border, alignItems: 'center' }]}>
          <ActivityIndicator size="large" color={colors.foreground} />
          <Text style={[styles.body, { color: colors.foreground, textAlign: 'center' }]}>Avisamos a los conductores cerca de {firstLine(trip.pickup_address)}.</Text>
          <Text style={[styles.small, { color: colors.mutedForeground, textAlign: 'center' }]}>Si nadie acepta en {trip.scheduled_ride_id ? '15' : '5'} minutos, la solicitud se cancela sola y no se te cobra nada.</Text>
        </View> : null}

        {(status === 'accepted' || status === 'arrived') && pin.length ? <View testID="passenger-pin-card" style={[styles.pinCard, { backgroundColor: '#0B2A5B' }]}>
          <Text style={styles.pinLabel}>Código PIN de este viaje</Text>
          <View style={{ flexDirection: 'row', gap: 6 }}>{pin.map((digit, index) =>
            <View key={index} style={styles.pinDigit}><Text style={styles.pinDigitText}>{digit}</Text></View>)}</View>
        </View> : null}

        {status === 'arrived' ? <WaitTimer arrivedAt={trip.arrived_at} audience="passenger" /> : null}

        {!searching ? <View style={[styles.card, { borderColor: colors.border }]}>
          <Text style={[styles.small, { color: colors.mutedForeground }]}>{trip.requested_vehicle_type === 'suv' ? 'Detalles de Pa’Hora XL' : 'Detalles de Pa’Hora'}</Text>
          <Text style={[styles.cardTitle, { color: colors.foreground }]}>
            {status === 'in_progress' ? `Vas hacia ${firstLine(trip.dropoff_address)}` : `Espera en el punto de partida: ${firstLine(trip.pickup_address)}`}</Text>
          {trip.rider_name ? <Text style={[styles.small, { color: colors.mutedForeground }]}>Viaja: {trip.rider_name}{trip.rider_phone ? ` · ${trip.rider_phone}` : ''}</Text> : null}
        </View> : null}

        {trip.driver_id ? <View testID="passenger-driver-card" style={[styles.card, { borderColor: colors.border }]}>
          <View style={styles.driverRow}>
            <View>
              {party?.driver_avatar_url ? <Image source={{ uri: party.driver_avatar_url }} style={styles.avatar} />
                : <View style={[styles.avatar, { backgroundColor: colors.secondary, alignItems: 'center', justifyContent: 'center' }]}><Feather name="user" size={34} color={colors.foreground} /></View>}
              {party?.driver_rating != null ? <View style={[styles.ratingTag, { backgroundColor: colors.secondary }]}>
                <Feather name="star" size={12} color={colors.foreground} /><Text style={[styles.small, { color: colors.foreground }]}>{party.driver_rating.toFixed(2)}</Text></View> : null}
            </View>
            <MaterialCommunityIcons name={trip.requested_vehicle_type === 'suv' ? 'van-passenger' : 'car-side'} size={64} color={colors.foreground} />
            <View style={{ flex: 1, alignItems: 'flex-end' }}>
              <Text testID="passenger-driver-plate" style={[styles.plate, { color: colors.foreground }]}>{party?.vehicle_plate ?? '—'}</Text>
              <Text style={[styles.body, { color: colors.mutedForeground, textAlign: 'right' }]}>{vehicle || 'Vehículo'}</Text>
            </View>
          </View>
          <Text style={[styles.driverName, { color: colors.foreground }]}>{(party?.driver_name ?? 'Tu conductor').toUpperCase()}
            {party?.driver_trips != null ? <Text style={[styles.small, { color: colors.mutedForeground }]}>   {party.driver_trips} viajes</Text> : null}</Text>
          <Text style={[styles.small, { color: colors.mutedForeground }]}>{home.driverPresence.label}</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable testID="passenger-message-driver" accessibilityRole="button" onPress={() => router.push('/(root)/(tabs)/chat')}
              style={[styles.action, { flex: 1, backgroundColor: colors.secondary }]}>
              <MaterialCommunityIcons name="message-text" size={22} color={colors.foreground} /><Text style={[styles.actionText, { color: colors.foreground }]}>Mensaje</Text></Pressable>
            <Pressable testID="passenger-call-driver" accessibilityRole="button" accessibilityLabel="Llamar al conductor" disabled={!party?.driver_phone}
              onPress={() => party?.driver_phone && void Linking.openURL(`tel:${party.driver_phone.replace(/[^0-9+]/g, '')}`)}
              style={[styles.action, { backgroundColor: colors.secondary, opacity: party?.driver_phone ? 1 : .4 }]}>
              <Feather name="phone" size={22} color={colors.foreground} /></Pressable>
            <Pressable testID="passenger-trip-more" accessibilityLabel="Más opciones" onPress={() => setSafety(true)} style={[styles.action, { backgroundColor: colors.secondary }]}>
              <Feather name="more-horizontal" size={22} color={colors.foreground} /></Pressable>
          </View>
        </View> : null}

        <View style={[styles.card, { borderColor: colors.border }]}>
          <View style={styles.stop}><View style={[styles.stopDot, { borderColor: colors.foreground }]} /><Text style={[styles.body, { color: colors.foreground, flex: 1 }]}>{trip.pickup_address}</Text></View>
          <View style={styles.stop}><View style={[styles.stopSquare, { backgroundColor: colors.foreground }]} /><Text style={[styles.body, { color: colors.foreground, flex: 1 }]}>{trip.dropoff_address}</Text></View>
          {trip.fare_final == null && trip.fare_estimate == null
            ? <TripFareEstimate trip={trip} scope={userId ?? 'passenger'} audience="passenger" />
            : <TripFareSummary trip={trip} />}
        </View>

        {status !== 'in_progress' ? <AppButton testID="passenger-cancel-trip" label="Cancelar viaje" variant="secondary" onPress={cancel} loading={home.actionLoading} /> : null}
      </ScrollView>

      <Modal transparent animationType="slide" visible={safety} onRequestClose={() => setSafety(false)}>
        <Pressable style={styles.backdrop} onPress={() => setSafety(false)} />
        <View style={[styles.modal, { backgroundColor: colors.background, paddingBottom: insets.bottom + 18 }]}>
          <View style={[styles.grip, { backgroundColor: colors.mutedForeground }]} />
          <Text style={[styles.headline, { color: colors.foreground, textAlign: 'center' }]}>Seguridad</Text>
          <Pressable testID="safety-share" onPress={() => { setSafety(false); shareTrip(); }} style={[styles.row, { borderBottomColor: colors.border }]}>
            <Feather name="share-2" size={22} color={colors.foreground} /><View style={{ flex: 1 }}>
              <Text style={[styles.cardTitle, { color: colors.foreground }]}>Compartir mi viaje</Text>
              <Text style={[styles.small, { color: colors.mutedForeground }]}>Envía el conductor, la tablilla y la ruta a alguien de confianza</Text></View></Pressable>
          <Pressable testID="safety-911" onPress={() => Alert.alert('¿Llamar al 911?', 'Usa esta opción solo en una emergencia.', [
            { text: 'No', style: 'cancel' }, { text: 'Llamar al 911', style: 'destructive', onPress: () => void Linking.openURL('tel:911') }])}
            style={[styles.row, { borderBottomColor: colors.border }]}>
            <Feather name="alert-triangle" size={22} color="#DC2626" /><View style={{ flex: 1 }}>
              <Text style={[styles.cardTitle, { color: '#DC2626' }]}>Llamar al 911</Text>
              <Text style={[styles.small, { color: colors.mutedForeground }]}>Para emergencias</Text></View></Pressable>
          {status !== 'in_progress' ? <Pressable testID="safety-cancel" onPress={() => { setSafety(false); cancel(); }} style={[styles.row, { borderBottomColor: colors.border }]}>
            <Feather name="x-circle" size={22} color={colors.foreground} /><Text style={[styles.cardTitle, { color: colors.foreground }]}>Cancelar viaje</Text></Pressable> : null}
          <AppButton label="Cerrar" variant="secondary" onPress={() => setSafety(false)} />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  sheet: { flex: 1, marginTop: -24, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  grip: { alignSelf: 'center', width: 42, height: 4, borderRadius: 8, opacity: .6 },
  headline: { fontFamily: 'Jakarta-Bold', fontSize: 24, textAlign: 'center' },
  error: { fontFamily: 'Jakarta-Medium', fontSize: 14, lineHeight: 20 },
  card: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 10 },
  cardTitle: { fontFamily: 'Jakarta-Bold', fontSize: 18 },
  body: { fontFamily: 'Jakarta', fontSize: 15, lineHeight: 21 },
  small: { fontFamily: 'Jakarta', fontSize: 13, lineHeight: 18 },
  pinCard: { borderRadius: 18, padding: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  pinLabel: { color: '#FFFFFF', fontFamily: 'Jakarta-SemiBold', fontSize: 17, flex: 1 },
  pinDigit: { backgroundColor: '#2563EB', borderRadius: 10, width: 38, height: 46, alignItems: 'center', justifyContent: 'center' },
  pinDigitText: { color: '#FFFFFF', fontFamily: 'Jakarta-Bold', fontSize: 24 },
  driverRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  avatar: { width: 72, height: 72, borderRadius: 36 },
  ratingTag: { position: 'absolute', bottom: -6, left: 6, flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 2 },
  plate: { fontFamily: 'Jakarta-Bold', fontSize: 26, letterSpacing: 1 },
  driverName: { fontFamily: 'Jakarta-Bold', fontSize: 20, marginTop: 6 },
  action: { minHeight: 52, minWidth: 58, borderRadius: 14, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  actionText: { fontFamily: 'Jakarta-SemiBold', fontSize: 17 },
  stop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stopDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 3 },
  stopSquare: { width: 11, height: 11, borderRadius: 2 },
  safetyButton: { position: 'absolute', right: 16, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 11, elevation: 4 },
  safetyText: { fontFamily: 'Jakarta-SemiBold', fontSize: 16 },
  mapTag: { position: 'absolute', left: 16, bottom: 36, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  mapTagText: { fontFamily: 'Jakarta-SemiBold', fontSize: 15 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,.55)' },
  modal: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingTop: 10, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 16, borderBottomWidth: StyleSheet.hairlineWidth },
});
