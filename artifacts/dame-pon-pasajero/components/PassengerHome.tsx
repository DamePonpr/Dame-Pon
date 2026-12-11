import { Feather } from '@expo/vector-icons';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppButton } from '@workspace/dame-pon-shared/components/AppButton';
import { BrandMark } from '@workspace/dame-pon-shared/components/BrandMark';
import { LiveRideMap } from '@workspace/dame-pon-shared/components/LiveRideMap';
import { RoadRouteCard } from '@workspace/dame-pon-shared/components/RoadRouteCard';
import { RideCard } from '@workspace/dame-pon-shared/components/RideCard';
import { TripCompletionScreen } from '@workspace/dame-pon-shared/components/TripCompletionScreen';
import { TripFareSummary } from '@workspace/dame-pon-shared/components/TripFareSummary';
import { TripFareEstimate } from '@workspace/dame-pon-shared/components/FareEstimateCard';
import { WaitTimer } from '@workspace/dame-pon-shared/components/WaitTimer';
import { formatUsd } from '@workspace/dame-pon-shared/lib/fareEstimate';
import { passengerCancelFeeCents } from '@workspace/dame-pon-shared/lib/waitFee';
import { useColors } from '@workspace/dame-pon-shared/hooks/useColors';
import { useRoadRoute } from '@workspace/dame-pon-shared/hooks/useRoadRoute';
import { tripRoutePoints } from '@workspace/dame-pon-shared/lib/roadRouting';
import { isActiveTripStatus } from '@workspace/dame-pon-shared/lib/rideService';
import type { Profile } from '@workspace/dame-pon-shared/context/AuthContext';
import { usePassengerHome } from '@/hooks/usePassengerHome';
import { useLocationStore } from '@/store';
import { usePassengerTripPlan } from '@/store/passenger-trip-plan';
import { PassengerTripPlanner } from './PassengerTripPlanner';

export function PassengerHome({ profile, userId, onSignOut, onSessionExpired }: {
  profile: Profile;
  userId: string;
  onSignOut: () => void;
  onSessionExpired: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const home = usePassengerHome(userId, onSessionExpired);
  const points = tripRoutePoints(home.activeTrip);
  const road = useRoadRoute(`${userId}:${home.activeTrip?.id ?? 'active-trip'}`,
    points?.origin ?? null, points?.destination ?? null);
  const firstName = profile.full_name?.trim().split(' ')[0] || 'de nuevo';

  if (home.completion) {
    return <TripCompletionScreen trip={home.completion.trip} isDriver={false} onContinue={home.clearCompletion} />;
  }

  if (!home.activeTrip) return <PassengerTripPlanner key={userId} userId={userId} profile={profile} home={home} onSignOut={onSignOut} />;

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingTop: insets.top + 14, paddingBottom: insets.bottom + 105 }}
      >
        <View style={styles.header}>
          <BrandMark compact />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cerrar sesión"
            testID="passenger-home-signout"
            onPress={() => {
              usePassengerTripPlan.getState().activate(null);
              useLocationStore.getState().resetLocations();
              onSignOut();
            }}
            style={[styles.iconButton, { backgroundColor: colors.secondary }]}
          >
            <Feather name="log-out" size={18} color={colors.primary} />
          </Pressable>
        </View>

        <View style={styles.greeting}>
          <Text style={[styles.eyebrow, { color: colors.mutedForeground }]}>PA’HORA</Text>
          <Text style={[styles.title, { color: colors.foreground }]}>Hola, {firstName}</Text>
        </View>

        <View style={{ paddingHorizontal: 20 }}><RoadRouteCard state={road} retry={road.retry} /></View>
        {home.actionLoading ? <Text style={[styles.helper, { color: colors.mutedForeground }]}>Solicitando tu viaje…</Text> : null}
        {home.error ? <Text style={[styles.error, { color: colors.destructive }]}>{home.error}</Text> : null}

          <View style={[styles.activeCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.activeEyebrow, { color: colors.mutedForeground }]}>VIAJE ACTIVO</Text>
            <Text style={[styles.activeTitle, { color: colors.foreground }]}>{tripStatus(home.activeTrip.status)}</Text>
            {home.activeTrip.status === 'requested' || home.activeTrip.status === 'offered'
              ? <Text testID="passenger-request-timeout-hint" style={[styles.helper, { paddingHorizontal: 0, marginTop: 2, color: colors.mutedForeground }]}>Si nadie acepta en 5 minutos, la solicitud se cancela sola y no se te cobra nada.</Text>
              : null}
            {home.activeTrip.fare_final == null && home.activeTrip.fare_estimate == null
              ? <TripFareEstimate trip={home.activeTrip} scope={userId ?? 'passenger'} audience="passenger" />
              : <TripFareSummary trip={home.activeTrip} />}
            {home.activeTrip.status === 'arrived' ? <WaitTimer arrivedAt={home.activeTrip.arrived_at} audience="passenger" /> : null}
            <Text style={[styles.activeDestination, { color: colors.mutedForeground }]}>
              {home.activeTrip.dropoff_address}
            </Text>
            {home.activeTrip.passenger_pin ? (
              <View style={[styles.pinCard, { backgroundColor: colors.secondary }]}>
                <Text style={[styles.pinLabel, { color: colors.mutedForeground }]}>PIN PARA INICIAR</Text>
                <Text style={[styles.pinValue, { color: colors.primary }]}>{home.activeTrip.passenger_pin}</Text>
                <Text style={[styles.pinHint, { color: colors.mutedForeground }]}>
                  Compártelo con tu conductor al encontrarte.
                </Text>
              </View>
            ) : null}
            <AppButton label="Cancelar viaje" variant="secondary" onPress={() => {
              const fee = passengerCancelFeeCents(home.activeTrip);
              Alert.alert('¿Cancelar el viaje?',
                fee > 0
                  ? `Tu conductor ya va en camino o llegó. Si cancelas ahora se cobrarán ${formatUsd(fee)}, que se sumarán a tu próximo viaje.`
                  : 'Puedes cancelar sin costo.',
                [{ text: 'No cancelar', style: 'cancel' },
                 { text: fee > 0 ? `Cancelar (${formatUsd(fee)})` : 'Cancelar viaje', style: 'destructive', onPress: () => void home.cancel() }]);
            }} loading={home.actionLoading} />
          </View>

        {isActiveTripStatus(home.activeTrip.status) ? (
          <View style={[styles.sectionCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={styles.sectionHeader}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Ruta del viaje</Text>
                <Text style={[styles.sectionCaption, { color: colors.mutedForeground }]}>
                  {home.activeTrip.pickup_address || 'Recogida'} → {home.activeTrip.dropoff_address}
                </Text>
              </View>
              <Feather name="map-pin" size={19} color={colors.primary} />
            </View>
            <View style={styles.mapFrame}>
              <LiveRideMap
                passengerLocation={null}
                driverLocation={home.driverLocation}
                pickupLocation={null}
                route={road.route}
                routePoints={points}
              />
            </View>
            <RoadRouteCard state={road} retry={road.retry} />
            {home.activeTrip.driver_id ? (
              <View accessibilityLiveRegion="polite">
                <Text style={[styles.sectionCaption, { color: colors.mutedForeground }]}>{home.driverPresence.label}</Text>
                <Text style={[styles.sectionCaption, { color: colors.mutedForeground }]}>
                  {home.driverPresence.updatedAt
                    ? `Última ubicación: ${new Date(home.driverPresence.updatedAt).toLocaleTimeString('es-PR')}`
                    : 'Aún no hay una ubicación GPS confirmada.'}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={styles.recentHeader}>
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Viajes recientes</Text>
          <Text style={[styles.sectionCaption, { color: colors.mutedForeground }]}>{home.history.length} viajes</Text>
        </View>
        {home.loading ? (
          <Text style={[styles.empty, { color: colors.mutedForeground }]}>Cargando tus viajes…</Text>
        ) : home.history.length ? (
          home.history.slice(0, 3).map((item) => <RideCard key={item.trip.id} item={item} />)
        ) : (
          <Text style={[styles.empty, { color: colors.mutedForeground }]}>Tus viajes recientes aparecerán aquí.</Text>
        )}
        {home.error ? <Text style={[styles.error, { color: colors.destructive }]}>{home.error}</Text> : null}
      </ScrollView>
    </View>
  );
}

function tripStatus(status: string) {
  if (status === 'requested' || status === 'offered') return 'Buscando conductor';
  if (status === 'accepted') return 'Conductor en camino';
  if (status === 'arrived') return 'Conductor llegó';
  if (status === 'in_progress') return 'Viaje en curso';
  return 'Viaje no disponible';
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  iconButton: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  greeting: { paddingHorizontal: 20, marginTop: 25, marginBottom: 16 },
  eyebrow: { fontFamily: 'Jakarta-SemiBold', fontSize: 10, letterSpacing: 1.4 },
  title: { fontFamily: 'Jakarta-Bold', fontSize: 27, marginTop: 6 },
  helper: { paddingHorizontal: 20, marginTop: 8, fontFamily: 'Jakarta', fontSize: 13 },
  bookingCard: { marginHorizontal: 20, borderRadius: 22, borderWidth: 1, padding: 18, gap: 9 },
  bookingTitle: { fontFamily: 'Jakarta-Bold', fontSize: 23 },
  bookingCaption: { fontFamily: 'Jakarta', fontSize: 13, lineHeight: 19, marginBottom: 4 },
  activeCard: { marginHorizontal: 20, borderRadius: 22, borderWidth: 1, padding: 18, gap: 9 },
  activeEyebrow: { fontFamily: 'Jakarta-SemiBold', fontSize: 10, letterSpacing: 1.2 },
  activeTitle: { fontFamily: 'Jakarta-Bold', fontSize: 21 },
  activeDestination: { fontFamily: 'Jakarta', fontSize: 14, marginBottom: 5 },
  pinCard: { borderRadius: 15, padding: 12, marginTop: 2 },
  pinLabel: { fontFamily: 'Jakarta-SemiBold', fontSize: 10, letterSpacing: 1.2 },
  pinValue: { fontFamily: 'Jakarta-Bold', fontSize: 28, letterSpacing: 5, marginTop: 2 },
  pinHint: { fontFamily: 'Jakarta', fontSize: 11, marginTop: 3 },
  sectionCard: { margin: 20, marginTop: 18, padding: 14, borderRadius: 22, borderWidth: 1 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 },
  sectionTitle: { fontFamily: 'Jakarta-Bold', fontSize: 17 },
  sectionCaption: { fontFamily: 'Jakarta', fontSize: 12, marginTop: 4 },
  mapFrame: { height: 220, overflow: 'hidden', borderRadius: 16 },
  recentHeader: { paddingHorizontal: 20, marginTop: 4, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  empty: { paddingHorizontal: 20, marginTop: 14, fontFamily: 'Jakarta', fontSize: 14 },
  error: { paddingHorizontal: 20, marginTop: 12, fontFamily: 'Jakarta-Medium', fontSize: 13, lineHeight: 19 },
});
