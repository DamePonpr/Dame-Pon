import { Feather } from '@expo/vector-icons';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Platform, Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { AppButton } from '@workspace/dame-pon-shared/components/AppButton';
import GoogleTextInput from '@workspace/dame-pon-shared/components/GoogleTextInput';
import { LiveRideMap } from '@workspace/dame-pon-shared/components/LiveRideMap';
import { RoadRouteCard } from '@workspace/dame-pon-shared/components/RoadRouteCard';
import { useFareQuote } from '@workspace/dame-pon-shared/hooks/useFareQuote';
import { useRoadRoute } from '@workspace/dame-pon-shared/hooks/useRoadRoute';
import { useColors } from '@workspace/dame-pon-shared/hooks/useColors';
import { canAdvancePassengerBooking, canConfirmPassengerBooking, hasPreciseTripPoints } from '@workspace/dame-pon-shared/lib/passengerBooking';
import { isPuertoRicoPoint } from '@workspace/dame-pon-shared/lib/roadRouting';
import { useAuth } from '@workspace/dame-pon-shared/context/AuthContext';
import type { LocationValue } from '@workspace/dame-pon-shared/types/type';
import { PassengerBookingExperience } from './PassengerBookingExperience';
import { usePassengerHome } from '@/hooks/usePassengerHome';
import { useLocationStore } from '@/store';
import { usePassengerBookingDraft } from '@/store/passengerBooking';

export function PassengerBookingScreen() {
  const colors = useColors();
  const viewport = useWindowDimensions();
  const auth = useAuth();
  const userId = auth.user?.id;
  const home = usePassengerHome(userId, () => {
    usePassengerBookingDraft.getState().reset();
    useLocationStore.getState().resetLocations();
    void auth.expireSession();
  });
  const draft = usePassengerBookingDraft();
  const [flowError, setFlowError] = useState('');

  const origin = draft.origin ?? home.pickup;
  const destination = draft.destination;
  const paymentPreference = auth.profile?.default_payment_method === 'cash'
    ? 'Efectivo'
    : auth.profile?.default_payment_method === 'card'
      ? 'Tarjeta (no integrada)'
      : 'Sin preferencia guardada';
  const route = useRoadRoute(`${userId ?? 'signed-out'}:passenger-booking`, origin, destination);
  // There is no category/availability feed yet, so do not request a fare for a vehicle the backend
  // cannot confirm. The server-quote hook remains gated for a future real category selection.
  const fare = useFareQuote(userId ?? '', origin, destination, false);
  const routeIsCurrent = route.status === 'ready'
    && canAdvancePassengerBooking('route', {
      origin,
      destination,
      route: route.route,
      selectedOption: null,
      quoteRequired: fare.required,
      quote: fare.quote,
    });
  const pointsArePrecise = hasPreciseTripPoints(origin, destination);
  const originComplete = !!origin && isPuertoRicoPoint(origin) && !!origin.address.trim();
  const destinationComplete = !!destination && isPuertoRicoPoint(destination) && !!destination.address.trim();

  const noRideCategories = useMemo(() => (
    <View style={{ gap: 8, paddingVertical: 6 }}>
      <Text style={{ color: colors.foreground, fontFamily: 'Jakarta-Bold', fontSize: 15 }}>
        No hay categorías con disponibilidad confirmada.
      </Text>
      <Text style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 12, lineHeight: 18 }}>
        El servidor todavía no ofrece una consulta fiable de vehículos disponibles para esta ruta. No mostraremos
        categorías, plazas ni tiempos de recogida sin esa verificación.
      </Text>
    </View>
  ), [colors.foreground, colors.mutedForeground]);

  const planInformation = (
    <View style={{ gap: 9 }}>
      <AppButton
        label={Platform.OS !== 'web' && (home.locationServicesDisabled || (home.locationPermissionDenied && !home.locationPermissionCanAskAgain))
          ? 'Abrir ajustes de ubicación'
          : 'Usar mi GPS como origen'}
        variant="secondary"
        onPress={() => {
          if (Platform.OS !== 'web' && (home.locationServicesDisabled || (home.locationPermissionDenied && !home.locationPermissionCanAskAgain))) {
            void Linking.openSettings().catch(() => void home.retryLocation());
          } else {
            void home.retryLocation();
          }
        }}
      />
      <Text accessibilityLiveRegion="polite" style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 12, lineHeight: 18 }}>
        {home.locationMessage}
      </Text>
      <View style={{ backgroundColor: colors.secondary, borderRadius: 14, padding: 12, gap: 3 }}>
        <Text style={{ color: colors.foreground, fontFamily: 'Jakarta-SemiBold', fontSize: 13 }}>Viajar ahora</Text>
        <Text style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 11, lineHeight: 16 }}>
          La programación para más tarde no está implementada.
        </Text>
      </View>
      <Text style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 11, lineHeight: 16 }}>
        Este flujo solicita un viaje para tu cuenta. No permite reservar para otra persona ni agregar paradas.
      </Text>
    </View>
  );

  const routeSummary = (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.foreground, fontFamily: 'Jakarta-SemiBold', fontSize: 12 }} numberOfLines={2}>
        {origin?.address ?? 'Origen pendiente'}
      </Text>
      <Feather name="arrow-down" size={16} color={colors.primary} />
      <Text style={{ color: colors.foreground, fontFamily: 'Jakarta-SemiBold', fontSize: 12 }} numberOfLines={2}>
        {destination?.address ?? 'Destino pendiente'}
      </Text>
      <RoadRouteCard state={route} retry={route.retry} />
      <AppButton
        label={draft.adjustingPickupOnMap ? 'Toca el mapa para fijar el punto' : 'Ajustar recogida en el mapa'}
        variant={draft.adjustingPickupOnMap ? 'primary' : 'secondary'}
        testID="passenger-map-pickup-toggle"
        onPress={() => {
          draft.setAdjustingPickupOnMap(!draft.adjustingPickupOnMap);
          setFlowError('');
        }}
      />
      {draft.adjustingPickupOnMap ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 11, lineHeight: 16 }}>
          Toca una ubicación dentro de Puerto Rico. Cambiar el punto vuelve a calcular la ruta y cualquier cotización.
        </Text>
      ) : (
        <Text style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 11, lineHeight: 16 }}>
          No hay un catálogo verificado de puntos seguros. Comprueba el punto de recogida antes de continuar.
        </Text>
      )}
    </View>
  );

  const paymentSummary = (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.foreground, fontFamily: 'Jakarta-SemiBold', fontSize: 14 }}>
        Preferencia del perfil: {paymentPreference}
      </Text>
      <Text style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 12, lineHeight: 18 }}>
        No hay selección de pago por viaje. El efectivo se coordina fuera de la app; una tarjeta guardada no se procesa.
        No se inicia ningún cobro ni se marca como pagado.
      </Text>
    </View>
  );

  const bookingInput = {
    origin,
    destination,
    route: route.route,
    selectedOption: null,
    quoteRequired: fare.required,
    quote: fare.quote,
  };
  const canConfirm = !home.loading && !home.actionLoading && !home.activeTrip && canConfirmPassengerBooking(bookingInput);
  const canNext = draft.stage === 'plan'
    ? pointsArePrecise
    : draft.stage === 'route'
      ? routeIsCurrent
      : draft.stage === 'rides';

  useEffect(() => {
    if (!userId) router.replace('/(auth)/sign-in');
  }, [userId]);

  useEffect(() => {
    if (home.activeTrip || home.completion) router.replace('/(root)/(tabs)/home');
  }, [home.activeTrip, home.completion]);

  function back() {
    setFlowError('');
    home.clearError();
    if (draft.adjustingPickupOnMap) {
      draft.setAdjustingPickupOnMap(false);
      return;
    }
    if (draft.stage === 'payment') draft.setStage('rides');
    else if (draft.stage === 'rides') draft.setStage('route');
    else if (draft.stage === 'route') draft.setStage('plan');
    else if (draft.stage === 'plan') draft.setStage('home');
    else router.back();
  }

  function continueFlow() {
    setFlowError('');
    if (draft.stage === 'home') {
      draft.setStage('plan');
      return;
    }
    if (draft.stage === 'plan') {
      if (!pointsArePrecise) {
        setFlowError('Elige origen y destino precisos en Puerto Rico antes de continuar.');
        return;
      }
      draft.setStage('route');
      return;
    }
    if (draft.stage === 'route') {
      if (!routeIsCurrent) {
        setFlowError('Espera una ruta válida y reciente antes de ver las opciones.');
        return;
      }
      draft.setStage('rides');
      return;
    }
    if (draft.stage === 'rides') draft.setStage('payment');
  }

  async function confirm() {
    if (!canConfirm || !origin || !destination || !route.route) {
      setFlowError(fare.required && !fare.quote
        ? 'La cotización aprobada del servidor no está disponible o venció.'
        : 'No se puede confirmar: falta una opción de viaje realmente disponible.');
      return;
    }
    const result = await home.selectDestination(destination, route.route, fare.quote);
    if (result?.errorCode === 'quote_expired') fare.invalidate();
    if (result?.data) {
      draft.setStage('home');
      router.replace('/(root)/(tabs)/home');
    } else if (result?.error) {
      setFlowError(result.error);
    }
  }

  function onMapPress(point: { latitude: number; longitude: number }) {
    if (!draft.adjustingPickupOnMap) return;
    if (!isPuertoRicoPoint(point)) {
      setFlowError('El punto de recogida debe estar dentro de Puerto Rico.');
      return;
    }
    const selected: LocationValue = {
      ...point,
      address: `Punto del mapa · ${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`,
    };
    home.choosePickup(selected);
    home.clearError();
    draft.setAdjustingPickupOnMap(false);
    setFlowError('');
  }

  const map = (
    <View style={{ flex: 1 }}>
      <LiveRideMap
        passengerLocation={null}
        driverLocation={null}
        pickupLocation={origin && isPuertoRicoPoint(origin) ? origin : null}
        route={route.route}
        routePoints={origin && destination ? { origin, destination } : null}
        cameraBottomPadding={Math.round(viewport.height * 0.39) + 24}
        onMapPress={draft.adjustingPickupOnMap ? onMapPress : undefined}
      />
    </View>
  );

  const originField = (
    <GoogleTextInput
      placeholder="Buscar origen en Puerto Rico"
      initialLocation={origin?.address}
      handlePress={(value) => {
        home.choosePickup(value);
        home.clearError();
        setFlowError('');
      }}
      onSelectionCleared={() => {
        home.choosePickup(null);
        home.clearError();
        setFlowError('');
      }}
    />
  );
  const destinationField = (
    <GoogleTextInput
      placeholder="¿A dónde vas?"
      initialLocation={destination?.address}
      handlePress={(value) => {
        draft.setDestination(value);
        home.clearError();
        setFlowError('');
      }}
      onSelectionCleared={() => {
        draft.setDestination(null);
        home.clearError();
        setFlowError('');
      }}
    />
  );

  const fareSummary = (
    <Text accessibilityLiveRegion="polite" style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 12, lineHeight: 18 }}>
      {fare.required
        ? 'La cotización obligatoria se solicitará cuando exista una categoría verificable.'
        : 'No hay tarifa comercial habilitada para mostrar. No se inventa un precio ni se inicia un cobro.'}
    </Text>
  );
  const pageInformation = draft.stage === 'plan' ? planInformation : null;

  return (
    <PassengerBookingExperience
      stage={draft.stage}
      map={map}
      originField={originField}
      destinationField={destinationField}
      routeSummary={routeSummary}
      rideAvailability={noRideCategories}
      fareSummary={fareSummary}
      paymentSummary={paymentSummary}
      pageInformation={pageInformation}
      originComplete={originComplete}
      destinationComplete={destinationComplete}
      routeComplete={routeIsCurrent}
      canStart
      canNext={canNext}
      canConfirm={canConfirm}
      loading={home.actionLoading}
      error={flowError || home.error}
      onBack={back}
      onStart={continueFlow}
      onNext={continueFlow}
      onConfirm={() => void confirm()}
      onSignOut={() => {
        usePassengerBookingDraft.getState().reset();
        useLocationStore.getState().resetLocations();
        void auth.signOut();
      }}
    />
  );
}
