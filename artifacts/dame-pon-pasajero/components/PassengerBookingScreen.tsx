import { Feather } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { AppButton } from '@workspace/dame-pon-shared/components/AppButton';
import GoogleTextInput from '@workspace/dame-pon-shared/components/GoogleTextInput';
import { LiveRideMap } from '@workspace/dame-pon-shared/components/LiveRideMap';
import { RoadRouteCard } from '@workspace/dame-pon-shared/components/RoadRouteCard';
import { useFareQuote } from '@workspace/dame-pon-shared/hooks/useFareQuote';
import { useRideAvailability } from '@workspace/dame-pon-shared/hooks/useRideAvailability';
import { useRoadRoute } from '@workspace/dame-pon-shared/hooks/useRoadRoute';
import { quotesRequired } from '@workspace/dame-pon-shared/lib/quoteClient';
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
  const routeIsCurrent = route.status === 'ready'
    && canAdvancePassengerBooking('route', {
      origin,
      destination,
      route: route.route,
      selectedOption: null,
      quoteRequired: false,
      quote: null,
    });
  const availability = useRideAvailability(
    userId ?? '',
    origin,
    destination,
    routeIsCurrent,
  );
  const availableOptions = availability.categories.map((option) => ({
    ...option,
    enabled: !quotesRequired() || option.vehicleType === 'sedan',
  }));
  const selectedOption = availableOptions.find((option) => option.id === draft.selectedOptionId) ?? null;
  const fare = useFareQuote(
    userId ?? '',
    origin,
    destination,
    routeIsCurrent && selectedOption?.vehicleType === 'sedan',
  );
  const pointsArePrecise = hasPreciseTripPoints(origin, destination);
  const originComplete = !!origin && isPuertoRicoPoint(origin) && !!origin.address.trim();
  const destinationComplete = !!destination && isPuertoRicoPoint(destination) && !!destination.address.trim();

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
      <Text style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 11, lineHeight: 16 }}>
        La duración mostrada corresponde al recorrido por carretera; no es el tiempo de llegada de un conductor.
      </Text>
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
    selectedOption,
    quoteRequired: fare.required,
    quote: fare.quote,
  };
  const canConfirm = !home.loading && !home.actionLoading && !home.activeTrip
    && availability.isCurrent && canConfirmPassengerBooking(bookingInput);
  const canNext = draft.stage === 'plan'
    ? pointsArePrecise
    : draft.stage === 'route'
      ? routeIsCurrent
      : draft.stage === 'rides'
        ? canAdvancePassengerBooking('rides', bookingInput)
        : false;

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
    const result = await home.selectDestination(destination, route.route, fare.quote, selectedOption);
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

  const rideAvailability = (
    <View style={{ gap: 10 }}>
      {availability.loading ? <ActivityIndicator color={colors.primary} /> : null}
      <Text accessibilityLiveRegion="polite" style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 12, lineHeight: 18 }}>
        {availability.message}
      </Text>
      {availableOptions.map((option) => {
        const selected = draft.selectedOptionId === option.id;
        const quoteSupported = !fare.required || option.vehicleType === 'sedan';
        return (
          <Pressable
            key={option.id}
            accessibilityRole="radio"
            accessibilityLabel={`${vehicleLabel(option.vehicleType)}, ${option.minimumSeatCapacity} a ${option.maximumSeatCapacity} plazas, ${option.availableVehicleCount} disponibles`}
            accessibilityState={{ selected, disabled: !option.enabled || !quoteSupported }}
            testID={`passenger-ride-option-${option.vehicleType}`}
            disabled={!option.enabled || !quoteSupported || availability.loading}
            onPress={() => {
              draft.selectOption(option.id);
              setFlowError('');
            }}
            style={({ pressed }) => ({
              borderRadius: 16,
              borderWidth: 1,
              borderColor: selected ? colors.primary : colors.border,
              backgroundColor: selected ? colors.secondary : colors.card,
              opacity: !quoteSupported ? 0.55 : pressed ? 0.8 : 1,
              padding: 13,
              gap: 4,
            })}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <Text style={{ color: colors.foreground, fontFamily: 'Jakarta-SemiBold', fontSize: 14 }}>
                {vehicleLabel(option.vehicleType)}
              </Text>
              <Text style={{ color: selected ? colors.primary : colors.mutedForeground, fontFamily: 'Jakarta-SemiBold', fontSize: 11 }}>
                {selected ? 'Seleccionado' : `${option.availableVehicleCount} disponible${option.availableVehicleCount === 1 ? '' : 's'}`}
              </Text>
            </View>
            <Text style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 11, lineHeight: 16 }}>
              Capacidades observadas: {option.minimumSeatCapacity === option.maximumSeatCapacity
                ? `${option.minimumSeatCapacity} plazas`
                : `${option.minimumSeatCapacity}–${option.maximumSeatCapacity} plazas`}. La unidad exacta se confirma al asignarse.
            </Text>
            {!quoteSupported ? (
              <Text style={{ color: colors.destructive, fontFamily: 'Jakarta-Medium', fontSize: 11 }}>
                Cotización aprobada no disponible para esta categoría.
              </Text>
            ) : null}
          </Pressable>
        );
      })}
      {availability.status === 'error' || availability.status === 'stale' ? (
        <AppButton label="Actualizar disponibilidad" variant="secondary" onPress={availability.retry} />
      ) : null}
    </View>
  );

  const fareSummary = (
    <View style={{ gap: 5 }}>
      {fare.required && fare.quote ? (
        <>
          <Text style={{ color: colors.foreground, fontFamily: 'Jakarta-Bold', fontSize: 18 }}>
            ${(fare.quote.totalCents / 100).toFixed(2)} USD
          </Text>
          <Text style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 11, lineHeight: 16 }}>
            Cotización del servidor · vence {new Date(fare.quote.expiresAt).toLocaleTimeString('es-PR')}. No se inicia ningún cobro.
          </Text>
        </>
      ) : (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 12, lineHeight: 18 }}>
          {fare.required
            ? selectedOption?.vehicleType !== 'sedan' && selectedOption
              ? 'No hay cotización aprobada para esta categoría. No se puede confirmar.'
              : fare.loading
                ? 'Consultando cotización aprobada del servidor…'
                : fare.message
            : 'No hay tarifa comercial habilitada para mostrar. No se inventa un precio ni se inicia un cobro.'}
        </Text>
      )}
    </View>
  );
  const pageInformation = draft.stage === 'plan' ? planInformation : null;

  return (
    <PassengerBookingExperience
      stage={draft.stage}
      map={map}
      originField={originField}
      destinationField={destinationField}
      routeSummary={routeSummary}
      rideAvailability={rideAvailability}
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
