import { Feather } from '@expo/vector-icons';
import { Linking, Modal, Platform, Pressable, StyleSheet, Switch, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useEffect, useState } from 'react';
import { AppButton } from '@workspace/dame-pon-shared/components/AppButton';
import { LiveRideMap } from '@workspace/dame-pon-shared/components/LiveRideMap';
import { RideLayout } from '@workspace/dame-pon-shared/components/RideLayout';
import { TripCompletionScreen } from '@workspace/dame-pon-shared/components/TripCompletionScreen';
import { useColors } from '@workspace/dame-pon-shared/hooks/useColors';
import { useDriverHome } from '@/hooks/useDriverHome';
import type { Profile } from '@workspace/dame-pon-shared/context/AuthContext';
import type { MunicipalityDecision } from '@workspace/dame-pon-shared/lib/municipality';
import type { DriverServiceCoverageMode } from '@workspace/dame-pon-shared/lib/rideService';
import { MunicipalityPicker } from '@workspace/dame-pon-shared/components/MunicipalityPicker';
import { DriverDocumentsPanel } from './DriverDocumentsPanel';
import { useDriverDocuments } from '../hooks/useDriverDocuments';
import { useRoadRoute } from '@workspace/dame-pon-shared/hooks/useRoadRoute';
import { tripRoutePoints } from '@workspace/dame-pon-shared/lib/roadRouting';
import { RoadRouteCard } from '@workspace/dame-pon-shared/components/RoadRouteCard';
import { TripFareSummary, paymentLine } from '@workspace/dame-pon-shared/components/TripFareSummary';
import { FareEstimateCard, TripFareEstimate } from '@workspace/dame-pon-shared/components/FareEstimateCard';
import { WaitTimer } from '@workspace/dame-pon-shared/components/WaitTimer';
import { getTripParty, type TripParty } from '@workspace/dame-pon-shared/lib/rideService';
import { NavigationButtons } from './NavigationButtons';
import { NoShowButton } from './NoShowButton';

const coverageOptions: Array<{
  mode: DriverServiceCoverageMode;
  label: string;
  description: string;
}> = [
  {
    mode: 'municipality',
    label: 'Solo mi municipio',
    description: 'Recogida y destino dentro de tu Pueblo activo.',
  },
  {
    mode: 'neighbors',
    label: 'Municipios limítrofes',
    description: 'Ambos extremos dentro de tu Pueblo activo o un municipio adyacente verificado.',
  },
  {
    mode: 'island',
    label: 'Toda la isla de Puerto Rico',
    description: 'Recogida y destino dentro de los municipios con límites oficiales cargados.',
  },
];

export function DriverHome({ profile, userId, onSignOut, onSessionExpired }: {
  profile: Profile;
  userId: string;
  onSignOut: () => void;
  onSessionExpired: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const viewport=useWindowDimensions();
  const home = useDriverHome(userId, onSessionExpired);
  const [party, setParty] = useState<TripParty | null>(null);
  useEffect(() => {
    const id = home.activeTrip?.id;
    if (!id) { setParty(null); return; }
    let alive = true;
    void getTripParty(id).then(result => { if (alive) setParty(result.data); });
    return () => { alive = false; };
  }, [home.activeTrip?.id, home.activeTrip?.status]);
  const documents = useDriverDocuments(userId);
  const points=tripRoutePoints(home.activeTrip);
  const road=useRoadRoute(`${userId}:${home.activeTrip?.id??'no-trip'}`,points?.origin??null,points?.destination??null);
  const [passengerPin, setPassengerPin] = useState('');
  const [pinPromptVisible, setPinPromptVisible] = useState(false);
  useEffect(() => { setPassengerPin(''); setPinPromptVisible(false); }, [userId]);
  const activeMunicipality = home.setup?.driver?.municipio_activo ?? home.setup?.driver?.municipio_base;

  if (home.completion) {
    return <TripCompletionScreen trip={home.completion} isDriver onContinue={home.clearCompletion} />;
  }

  return (
    <RideLayout
      title="Pa’Hora"
      snapPoints={['45%', '90%']}
      map={<LiveRideMap passengerLocation={null} driverLocation={home.driverLocation} pickupLocation={null}
        route={road.route} routePoints={points} cameraBottomPadding={Math.round(viewport.height*.45)+24}/>}
    >
      <View style={[styles.sheetContent, { paddingBottom: insets.bottom + 72 + 28 }]}>
        <View style={styles.sheetHeader}>
          <View style={styles.onlineCopy}>
            <Text style={[styles.eyebrow, { color: colors.mutedForeground }]}>PANEL DEL CONDUCTOR</Text>
            <Text style={[styles.title, { color: colors.foreground }]}>Hola, {profile.full_name?.split(' ')[0] ?? 'conductor'}</Text>
          </View>
          <Pressable accessibilityLabel="Cerrar sesión" onPress={onSignOut} style={[styles.iconButton, { backgroundColor: colors.secondary }]}>
            <Feather name="log-out" size={18} color={colors.primary} />
          </Pressable>
        </View>
        <DriverDocumentsPanel userId={userId} />
        <View style={[styles.onlineCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.onlineCopy}>
            <Text style={[styles.cardTitle, { color: colors.foreground }]}>{home.isOnline ? 'Conductor disponible' : 'No disponible'}</Text>
            <Text style={[styles.cardCaption, { color: colors.mutedForeground }]}>
              {!documents.isFullyApproved
                ? 'La disponibilidad se habilita cuando todos tus documentos estén aprobados.'
                : home.isOnline
                  ? home.workContext?.enabled ? 'Recibes solicitudes según la cobertura elegida.' : 'Actualmente pueden aparecer solicitudes de toda la isla.'
                  : 'Activa tu disponibilidad para recibir solicitudes.'}
            </Text>
          </View>
          <View style={styles.switchWrap}>
            <Switch testID="driver-availability" accessibilityLabel="Compartir GPS y disponibilidad" value={home.tracking.enabled} onValueChange={(value) => void home.toggleOnline(value)} disabled={!home.tracking.enabled && (home.actionLoading || !documents.isFullyApproved)} trackColor={{ false: colors.border, true: colors.star }} thumbColor={home.tracking.enabled ? colors.primaryForeground : colors.mutedForeground} />
          </View>
        </View>
        <Text accessibilityLiveRegion="polite" style={[styles.cardCaption, { color: colors.mutedForeground }]}>{home.tracking.message}</Text>
        <Text style={[styles.cardCaption, { color: colors.mutedForeground }]}>
          {home.tracking.lastPublishedAt ? `Última confirmación: ${new Date(home.tracking.lastPublishedAt).toLocaleTimeString('es-PR')}. ` : ''}
          Sin viaje activo, al salir de la app más de 10 segundos o cerrar sesión se detiene el GPS y quedas No disponible. Durante un viaje el GPS sigue activo aunque navegues con Waze o Google Maps.
        </Text>
        {home.tracking.state === 'permission_denied' && Platform.OS !== 'web' ? (
          <AppButton label="Abrir ajustes de ubicación" variant="secondary" onPress={async () => {
            try { await Linking.openSettings(); } catch { void home.retry(); }
          }} />
        ) : home.tracking.state === 'permission_denied' ? (
          <Text style={[styles.cardCaption, { color: colors.mutedForeground }]}>
            Permite la ubicación en los permisos de este sitio del navegador y vuelve a activar Disponible.
          </Text>
        ) : null}
        {home.error ? <Text style={[styles.error, { color: colors.destructive }]}>{home.error}</Text> : null}

        <DriverWorkCoverageCard home={home} colors={colors} />
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Pueblo activo</Text>
        <View style={styles.municipalityControls}>
          <View style={styles.municipalityRow}>
            {home.orderedMunicipalities.slice(0, 4).map((municipality) => {
              const selected = municipality.nombre === activeMunicipality;
              return (
                <Pressable
                  key={municipality.id}
                  onPress={() => void home.changeActiveMunicipality(municipality.nombre)}
                  style={({ pressed }) => [
                    styles.municipalityChip,
                    { backgroundColor: selected ? colors.primary : colors.secondary, borderColor: selected ? colors.primary : colors.border },
                    pressed && { opacity: 0.78 },
                  ]}
                >
                  <Text style={{ color: selected ? colors.primaryForeground : colors.foreground, fontFamily: 'Jakarta-SemiBold', fontSize: 12 }}>{municipality.nombre}</Text>
                </Pressable>
              );
            })}
          </View>
          <MunicipalityPicker
            compact
            placeholder="Buscar municipio"
            value={activeMunicipality}
            municipalities={home.municipalities}
            onSelect={(municipality) => void home.changeActiveMunicipality(municipality.nombre)}
          />
        </View>

        <View style={[styles.coverageCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Ámbito de servicio</Text>
          <Text style={[styles.cardCaption, { color: colors.mutedForeground }]}>
            Esta configuración es solo para el conductor y usa tu Pueblo activo como ancla.
            Municipio base y Pueblo activo no se modifican.
          </Text>
          {coverageOptions.map((option) => {
            const selected = home.serviceCoverage?.coverageMode === option.mode;
            const canChange = home.serviceCoverage?.canChange === true
              && !home.activeTrip && !home.actionLoading;
            return (
              <Pressable
                key={option.mode}
                accessibilityRole="radio"
                accessibilityLabel={option.label}
                accessibilityState={{ selected, disabled: !canChange }}
                testID={`driver-coverage-${option.mode}`}
                disabled={!canChange}
                onPress={() => void home.changeServiceCoverage(option.mode)}
                style={({ pressed }) => [
                  styles.coverageOption,
                  {
                    backgroundColor: selected ? colors.secondary : colors.background,
                    borderColor: selected ? colors.primary : colors.border,
                    opacity: !canChange ? 0.58 : pressed ? 0.76 : 1,
                  },
                ]}
              >
                <View style={styles.coverageOptionTop}>
                  <Text style={[styles.coverageOptionTitle, { color: colors.foreground }]}>{option.label}</Text>
                  <Feather
                    name={selected ? 'check-circle' : 'circle'}
                    size={17}
                    color={selected ? colors.primary : colors.mutedForeground}
                  />
                </View>
                <Text style={[styles.cardCaption, { color: colors.mutedForeground }]}>{option.description}</Text>
              </Pressable>
            );
          })}
          <Text accessibilityLiveRegion="polite" style={[styles.cardCaption, { color: colors.mutedForeground }]}>
            {!home.serviceCoverage
              ? 'El servidor aún no valida estos ámbitos. Los controles quedan desactivados y no se presume cobertura.'
              : home.activeTrip
                ? 'No se puede cambiar el ámbito durante un viaje activo.'
                : !home.serviceCoverage.enforcementEnabled || !home.serviceCoverage.geographyReady
                  ? 'El catálogo oficial de límites aún no está completo o la compuerta sigue apagada. Mientras tanto, solo se conserva Pueblo activo.'
                  : `Ámbito seleccionado: ${coverageLabel(home.serviceCoverage.coverageMode)} · ambos extremos del viaje deben cumplir la regla.`}
          </Text>
          {home.serviceCoverageError && home.serviceCoverage ? (
            <Text style={[styles.error, { color: colors.destructive }]}>
              No se pudo guardar el ámbito. Inténtalo de nuevo cuando la conexión esté estable.
            </Text>
          ) : null}
        </View>

        {!home.setup?.vehicle ? <VehicleForm home={home} colors={colors} /> : null}
        {home.activeTrip ? (
          <View style={[styles.activeTrip, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.tripLabel, { color: colors.mutedForeground }]}>VIAJE ACTIVO</Text>
            <Text style={[styles.passengerName, { color: colors.foreground }]}>{party?.rider_name ?? home.participantDetails?.passenger_name ?? 'Pasajero'}</Text>
            {party?.rider_name ? <Text style={[styles.routeText, { color: colors.mutedForeground }]}>Lo pidió {party.passenger_name ?? 'el pasajero'} para otra persona.</Text> : null}
            {home.activeTrip.requested_vehicle_type === 'suv' ? <Text style={[styles.routeText, { color: colors.primary, fontFamily: 'Jakarta-Bold' }]}>Pa’Hora XL · hasta 6 pasajeros</Text> : null}
            {(party?.rider_phone ?? party?.passenger_phone) ? <AppButton testID="driver-call-passenger" label={`Llamar a ${party?.rider_name ? 'quien viaja' : 'pasajero'}`} variant="secondary"
              onPress={() => void Linking.openURL(`tel:${(party?.rider_phone ?? party?.passenger_phone ?? '').replace(/[^0-9+]/g, '')}`)} /> : null}
            <Text style={[styles.routeText, { color: colors.mutedForeground }]} numberOfLines={2}>
              {home.activeTrip.pickup_address || home.activeTrip.municipio_origen || 'Origen'} → {home.activeTrip.dropoff_address || home.activeTrip.municipio_destino || 'Destino'}
            </Text>
            <RoadRouteCard state={road} retry={road.retry}/>
            <Text testID="driver-trip-payment" style={[styles.routeText, { color: home.activeTrip.payment_method === 'credit' ? colors.primary : colors.foreground, fontFamily: 'Jakarta-Bold' }]}>
              {paymentLine(home.activeTrip.payment_method, 'driver')}
            </Text>
            {road.route ? <FareEstimateCard audience="driver" distanceMeters={road.route.distanceMeters}
              durationSeconds={road.route.durationSeconds} vehicleType={home.activeTrip.requested_vehicle_type ?? 'sedan'}
              fixedTotal={home.activeTrip.fare_final ?? (typeof home.activeTrip.fare_estimate === 'number'
                ? home.activeTrip.fare_estimate + (home.activeTrip.wait_fee_cents ?? 0) / 100 : null)} />
              : <TripFareSummary trip={home.activeTrip} audience="driver"/>}
            {home.activeTrip.status === 'arrived' ? <WaitTimer arrivedAt={home.activeTrip.arrived_at} audience="driver" /> : null}
            {home.activeTrip.status === 'in_progress'
              ? <NavigationButtons label="Navegar al destino" target={{ latitude: home.activeTrip.dropoff_lat, longitude: home.activeTrip.dropoff_lng }} />
              : home.activeTrip.status === 'accepted'
                ? <NavigationButtons label="Navegar a la recogida" target={{ latitude: home.activeTrip.pickup_lat, longitude: home.activeTrip.pickup_lng }} />
                : null}
            <View style={styles.tripActions}>
              {home.activeTrip.status === 'accepted' ? (
                <AppButton label="Llegué" variant="secondary" onPress={() => void home.markArrived()}
                  loading={home.actionLoading} style={styles.tripAction} />
              ) : null}
              <AppButton
                label={home.activeTrip.status === 'accepted' || home.activeTrip.status === 'arrived' ? 'Iniciar viaje' : 'Completar viaje'}
                onPress={() => {
                  if (home.activeTrip?.status === 'accepted' || home.activeTrip?.status === 'arrived') {
                    setPinPromptVisible(true);
                  } else {
                    void home.updateStatus('completed');
                  }
                }}
                loading={home.actionLoading}
                style={styles.tripAction}
              />
              {home.activeTrip.status === 'arrived' ? (
                <NoShowButton arrivedAt={home.activeTrip.arrived_at} onReport={() => void home.cancel('no_show')}
                  loading={home.actionLoading} style={styles.tripAction} />
              ) : null}
              <AppButton label="Cancelar" variant="secondary" onPress={() => void home.cancel()} loading={home.actionLoading} style={styles.tripAction} />
              <AppButton label="Chat" variant="secondary" onPress={() => router.push('/(root)/(tabs)/chat')} style={styles.tripAction} />
            </View>
          </View>
        ) : (
          <>
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Solicitudes disponibles</Text>
            {home.loading ? <Text style={[styles.cardCaption, { color: colors.mutedForeground }]}>Cargando solicitudes…</Text> : null}
            {!home.loading && home.trips.length === 0 ? <Text style={[styles.cardCaption, { color: colors.mutedForeground }]}>Las nuevas solicitudes aparecerán aquí.</Text> : null}
            {home.trips.slice(0, 5).map((trip) => (
              <View key={trip.id} style={[styles.requestCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.cardTitle, { color: colors.foreground }]}>{trip.municipio_origen ?? 'Puerto Rico'}</Text>
                  <Text style={[styles.cardCaption, { color: colors.mutedForeground }]}>{trip.pickup_address} → {trip.dropoff_address}</Text>
                  <TripFareEstimate trip={trip} scope={userId} audience="driver" compact />
                  {trip.requested_vehicle_type === 'suv' ? <Text style={[styles.cardCaption, { color: colors.primary, fontFamily: 'Jakarta-Bold' }]}>Pa’Hora XL · necesitas carro de 6 asientos</Text> : null}
                  {trip.rider_name ? <Text style={[styles.cardCaption, { color: colors.mutedForeground }]}>Recoges a: {trip.rider_name}</Text> : null}
                  <Text style={[styles.cardCaption, { color: trip.payment_method === 'credit' ? colors.primary : colors.mutedForeground, fontFamily: 'Jakarta-SemiBold' }]}>
                    {trip.payment_method === 'credit' ? 'Pago: Fiado (Pa’Hora te paga)' : 'Pago: Efectivo'}
                  </Text>
                  {trip.requested_vehicle_type ? (
                    <Text style={[styles.cardCaption, { color: colors.primary }]}>
                      Categoría solicitada: {vehicleLabel(trip.requested_vehicle_type)}
                    </Text>
                  ) : null}
                </View>
                <AppButton label="Aceptar" onPress={() => void home.accept(trip)} loading={home.actionLoading} />
              </View>
            ))}
          </>
        )}
        {home.decision ? <MunicipalityDecisionCard home={home} colors={colors} /> : null}
      </View>
      <Modal visible={pinPromptVisible} transparent animationType="fade" onRequestClose={() => setPinPromptVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.pinModal, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.cardTitle, { color: colors.foreground }]}>Confirma el PIN del pasajero</Text>
            <Text style={[styles.cardCaption, { color: colors.mutedForeground }]}>Pídele el PIN de cuatro dígitos antes de iniciar el viaje.</Text>
            <TextInput
              value={passengerPin}
              onChangeText={(value) => setPassengerPin(value.replace(/\D/g, '').slice(0, 4))}
              keyboardType="number-pad"
              maxLength={4}
              placeholder="0000"
              placeholderTextColor={colors.mutedForeground}
              style={[styles.pinInput, { color: colors.foreground, borderColor: colors.border }]}
            />
            <View style={styles.modalActions}>
              <AppButton label="Volver" variant="secondary" onPress={() => setPinPromptVisible(false)} style={styles.tripAction} />
              <AppButton
                label="Iniciar viaje"
                onPress={() => {
                  void home.updateStatus('in_progress', passengerPin).then((success) => {
                    if (success) {
                      setPassengerPin('');
                      setPinPromptVisible(false);
                    }
                  });
                }}
                loading={home.actionLoading}
                style={styles.tripAction}
              />
            </View>
          </View>
        </View>
      </Modal>
      <Modal visible={!!home.pendingAcceptance} transparent animationType="fade" onRequestClose={home.dismissAcceptance}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.pinModal, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text accessibilityRole="header" style={[styles.cardTitle, { color: colors.foreground }]}>Al finalizar este viaje</Text>
            <Text style={[styles.cardCaption, { color: colors.mutedForeground }]}>Elige dónde quieres seguir disponible. Después confirma la aceptación.</Text>
            {(['return', 'stay'] as const).map(value => {
              const selected = home.pendingAcceptance?.afterTrip === value;
              const town = value === 'return' ? home.workContext?.initialMunicipality ?? home.pendingAcceptance?.trip.municipio_origen : home.pendingAcceptance?.trip.municipio_destino;
              const label = value === 'return' ? `Regresar a ${town ?? 'municipio inicial de la jornada'}` : `Quedarme en ${town ?? 'municipio de destino'}`;
              return <Pressable key={value} testID={`driver-after-trip-${value}`} accessibilityRole="radio" aria-checked={selected}
                accessibilityState={{checked: selected, disabled: home.actionLoading}} disabled={home.actionLoading}
                onPress={() => home.chooseAfterTrip(value)} style={[styles.preferenceOption, {borderColor: selected ? colors.primary : colors.border}]}>
                <Feather name={selected ? 'check-circle' : 'circle'} size={20} color={colors.primary}/>
                <Text style={[styles.preferenceLabel, {color: colors.foreground}]}>{label}</Text>
              </Pressable>;
            })}
            {!home.workContext?.initialMunicipality ? <Text style={[styles.cardCaption, {color: colors.mutedForeground}]}>El municipio inicial se fija al iniciar el primer viaje de la jornada, según la fecha de Puerto Rico.</Text> : null}
            {home.error ? <Text accessibilityLiveRegion="polite" style={[styles.error, {color: colors.destructive}]}>{home.error}</Text> : null}
            <AppButton testID="driver-confirm-acceptance" label="Confirmar y aceptar viaje" disabled={!home.pendingAcceptance?.afterTrip}
              loading={home.actionLoading} onPress={() => void home.confirmAcceptance()}/>
            <AppButton label="Volver" variant="secondary" disabled={home.actionLoading} onPress={home.dismissAcceptance}/>
          </View>
        </View>
      </Modal>
    </RideLayout>
  );
}

function DriverWorkCoverageCard({home, colors}: {home: ReturnType<typeof useDriverHome>; colors: ReturnType<typeof useColors>}) {
  const context = home.workContext, enabled = !!context?.enabled;
  const options = [
    {id: 'active' as const, title: 'Municipio activo', description: 'Solicitudes que empiezan en tu pueblo activo.'},
    {id: 'neighbors' as const, title: 'Inicial y pueblos limítrofes', description: 'Origen del primer viaje iniciado hoy y sus vecinos verificados.'},
    {id: 'islandwide' as const, title: 'Toda la isla', description: 'Solicitudes de cualquier municipio de Puerto Rico.'},
  ];
  return <View style={[styles.vehicleCard, {backgroundColor: colors.card, borderColor: colors.border}]}>
    <Text accessibilityRole="header" style={[styles.cardTitle, {color: colors.foreground}]}>Dónde recibir viajes</Text>
    <Text accessibilityLiveRegion="polite" testID="driver-work-coverage-state" style={[styles.cardCaption, {color: colors.mutedForeground}]}>
      {home.workContextError ? 'No pudimos comprobar tu cobertura. Reintenta la conexión antes de aceptar.'
        : !home.workContextReady ? 'Comprobando cobertura…'
        : enabled ? `Jornada ${context.workDate}. Municipio inicial: ${context.initialMunicipality ?? 'pendiente del primer viaje iniciado'}.`
        : 'La selección de cobertura todavía no está activa. Actualmente pueden aparecer solicitudes de toda la isla.'}
    </Text>
    {options.map(option => {
      const disabled = !enabled || home.actionLoading || !!home.activeTrip || (option.id === 'neighbors' && (!context.initialMunicipality || !context.neighborsReady));
      const selected = enabled && context.coverage === option.id;
      return <Pressable key={option.id} testID={`driver-coverage-${option.id}`} accessibilityRole="radio" aria-checked={selected}
        accessibilityState={{checked: selected, disabled}} disabled={disabled} onPress={() => void home.changeCoverage(option.id)}
        style={[styles.preferenceOption, {borderColor: selected ? colors.primary : colors.border, opacity: disabled ? .6 : 1}]}>
        <Feather name={selected ? 'check-circle' : 'circle'} size={20} color={colors.primary}/>
        <View style={{flex: 1}}><Text style={[styles.preferenceLabel, {color: colors.foreground}]}>{option.title}</Text>
          <Text style={[styles.cardCaption, {color: colors.mutedForeground}]}>{option.description}</Text></View>
      </Pressable>;
    })}
    {enabled && (!context.initialMunicipality || !context.neighborsReady) ? <Text style={[styles.cardCaption, {color: colors.mutedForeground}]}>
      Los limítrofes requieren un primer viaje iniciado hoy y un catálogo revisado. Puedes elegir municipio activo o toda la isla mientras tanto.
    </Text> : null}
    {home.workContextError ? <AppButton label="Reintentar cobertura" variant="secondary" onPress={home.retry}/> : null}
  </View>;
}

function VehicleForm({ home, colors }: { home: ReturnType<typeof useDriverHome>; colors: ReturnType<typeof useColors> }) {
  const fields: Array<['make' | 'model' | 'year' | 'color' | 'licensePlate', string]> = [
    ['make', 'Marca'], ['model', 'Modelo'], ['year', 'Año'], ['color', 'Color'], ['licensePlate', 'Matrícula'],
  ];
  return (
    <View style={[styles.vehicleCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Text style={[styles.cardTitle, { color: colors.foreground }]}>Registra tu vehículo</Text>
      <Text style={[styles.cardCaption, { color: colors.mutedForeground }]}>Necesitamos estos datos antes de activar tu perfil.</Text>
      {fields.map(([key, label]) => (
        <TextInput
          key={key}
          value={home.vehicle[key]}
          placeholder={label}
          placeholderTextColor={colors.mutedForeground}
          onChangeText={(value) => home.setVehicle({ ...home.vehicle, [key]: value })}
          style={[styles.input, { color: colors.foreground, borderColor: colors.border }]}
        />
      ))}
      <AppButton label="Guardar vehículo" onPress={() => void home.saveVehicle()} loading={home.actionLoading} />
    </View>
  );
}

function MunicipalityDecisionCard({ home, colors }: { home: ReturnType<typeof useDriverHome>; colors: ReturnType<typeof useColors> }) {
  if (!home.decision) return null;
  return (
    <View style={[styles.decisionCard, { backgroundColor: colors.secondary }]}>
      <Text style={[styles.cardTitle, { color: colors.foreground }]}>Terminaste fuera de tu municipio</Text>
      <Text style={[styles.cardCaption, { color: colors.mutedForeground }]}>¿Quieres quedarte en {home.decision.destination} o regresar a {home.decision.base}?</Text>
      <View style={styles.decisionRow}>
        <AppButton label={`Quedarme en ${home.decision.destination}`} onPress={() => void home.chooseMunicipality('stay')} loading={home.actionLoading} />
        <AppButton label={`Regresar a ${home.decision.base}`} variant="secondary" onPress={() => void home.chooseMunicipality('return')} loading={home.actionLoading} />
      </View>
    </View>
  );
}

function coverageLabel(mode: DriverServiceCoverageMode | null) {
  return coverageOptions.find((option) => option.mode === mode)?.label ?? 'Sin seleccionar';
}

function vehicleLabel(type: string) {
  switch (type) {
    case 'sedan': return 'Sedán';
    case 'suv': return 'SUV';
    case 'van': return 'Van';
    case 'wagon': return 'Wagon';
    case 'wheelchair_accessible': return 'Accesible';
    default: return 'Vehículo';
  }
}

const styles = StyleSheet.create({
  preferenceOption: {borderWidth: 1, borderRadius: 14, minHeight: 52, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12},
  preferenceLabel: {fontFamily: 'Jakarta-SemiBold', fontSize: 13, flexShrink: 1},
  sheetContent: { gap: 12 },
  sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  iconButton: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  eyebrow: { fontFamily: 'Jakarta-SemiBold', fontSize: 10, letterSpacing: 1.2 },
  title: { fontFamily: 'Jakarta-Bold', fontSize: 25, marginTop: 5 },
  onlineCard: { borderWidth: 1, borderRadius: 18, padding: 15, flexDirection: 'row', alignItems: 'center' },
  onlineCopy: { flex: 1, minWidth: 0 },
  switchWrap: { marginLeft: 12 },
  cardTitle: { fontFamily: 'Jakarta-SemiBold', fontSize: 15 },
  cardCaption: { fontFamily: 'Jakarta', fontSize: 12, lineHeight: 18, marginTop: 4 },
  error: { fontFamily: 'Jakarta-Medium', fontSize: 13, lineHeight: 19 },
  sectionTitle: { fontFamily: 'Jakarta-Bold', fontSize: 17, marginTop: 4 },
  municipalityControls: { gap: 9 },
  municipalityRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 2 },
  municipalityChip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 13, paddingVertical: 9 },
  coverageCard: { marginTop: 14, borderWidth: 1, borderRadius: 18, padding: 13, gap: 9 },
  coverageOption: { borderWidth: 1, borderRadius: 14, padding: 11, gap: 4 },
  coverageOptionTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  coverageOptionTitle: { fontFamily: 'Jakarta-SemiBold', fontSize: 13 },
  vehicleCard: { borderWidth: 1, borderRadius: 18, padding: 14, gap: 8 },
  input: { borderWidth: 1, borderRadius: 12, minHeight: 44, paddingHorizontal: 12, fontFamily: 'Jakarta', fontSize: 13 },
  activeTrip: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 9 },
  tripLabel: { fontFamily: 'Jakarta-SemiBold', fontSize: 10, letterSpacing: 1.2 },
  passengerName: { fontFamily: 'Jakarta-Bold', fontSize: 19 },
  routeText: { fontFamily: 'Jakarta', fontSize: 13, lineHeight: 19 },
  tripActions: { flexDirection: 'row', gap: 9, marginTop: 4 },
  tripAction: { flex: 1, minHeight: 52, paddingHorizontal: 10 },
  requestCard: { borderWidth: 1, borderRadius: 18, padding: 13, flexDirection: 'row', alignItems: 'center', gap: 10 },
  decisionCard: { borderRadius: 18, padding: 14, gap: 8 },
  decisionRow: { gap: 8 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 22 },
  pinModal: { borderRadius: 22, borderWidth: 1, padding: 18, gap: 10 },
  pinInput: { borderWidth: 1, borderRadius: 12, minHeight: 52, paddingHorizontal: 14, textAlign: 'center', fontFamily: 'Jakarta-Bold', fontSize: 24, letterSpacing: 5 },
  modalActions: { flexDirection: 'row', gap: 9, marginTop: 4 },
});