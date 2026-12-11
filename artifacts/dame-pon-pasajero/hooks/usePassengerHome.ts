import { useCallback, useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { useAssignedDriverPresence } from './useAssignedDriverPresence';
import type { LocationValue } from '@workspace/dame-pon-shared/types/type';
import { isPuertoRicoPoint, routeMatches, type RoadRoute } from '@workspace/dame-pon-shared/lib/roadRouting';
import type { FareQuote } from '@workspace/dame-pon-shared/lib/quotePolicy';
import {
  createPassengerRequestGate,
  hasCurrentRideAvailability,
  hasCurrentServerQuote,
  type PassengerRideOption,
} from '@workspace/dame-pon-shared/lib/passengerBooking';
import { validatePassengerTripPlan } from '@workspace/dame-pon-shared/lib/passengerTripPlan';
import { quotesRequired } from '@workspace/dame-pon-shared/lib/quoteClient';
import type { PassengerRequestSnapshot } from '../lib/passenger-trip-draft';
import {
  cancelTrip,
  wasRequestExpired,
  getAvailableRideCategories,
  getPassengerActiveTrip,
  getTripHistory,
  isLikelySessionError,
  isActiveTripStatus,
  rateTrip,
  requestTrip,
  subscribeToTrips,
  type Trip,
  type TripHistoryItem,
  type TripParticipantDetails,
  getTripParticipantDetails,
} from '@workspace/dame-pon-shared/lib/rideService';

interface CompletionState {
  trip: Trip;
  score: number;
  participantDetails: TripParticipantDetails | null;
}

export function usePassengerHome(userId: string | undefined, onSessionExpired: () => void) {
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [history, setHistory] = useState<TripHistoryItem[]>([]);
  const [activeTrip, setActiveTrip] = useState<Trip | null>(null);
  const [participantDetails, setParticipantDetails] = useState<TripParticipantDetails | null>(null);
  const [pickup, setPickup] = useState<LocationValue | null>(null);
  const [locationMessage, setLocationMessage] = useState('');
  const [locationPermissionDenied, setLocationPermissionDenied] = useState(false);
  const [locationPermissionCanAskAgain, setLocationPermissionCanAskAgain] = useState(true);
  const [locationServicesDisabled, setLocationServicesDisabled] = useState(false);
  const pickupGeneration=useRef(0);
  const presence = useAssignedDriverPresence(userId, activeTrip?.passenger_id === userId ? activeTrip : null);
  const driverLocation = presence.location;
  const [error, setError] = useState('');
  const [completion, setCompletion] = useState<CompletionState | null>(null);
  const submissionGate = useRef(createPassengerRequestGate());
  const requestKey = useRef<{ fingerprint: string; key: string } | null>(null);
  const requesting = useRef(false);
  const [tripLoadReady, setTripLoadReady] = useState(false);
  const [notice, setNotice] = useState('');
  const actor = useRef({ id: userId, epoch: 0 });
  const owner = useRef(userId);
  const activeTripRef = useRef<Trip | null>(null);
  const readyRef = useRef(false);
  const mutation = useRef<object | null>(null);
  const dataVersion = useRef(0);
  const refreshInFlight = useRef<object | null>(null);
  if (actor.current.id !== userId) {
    actor.current = { id: userId, epoch: actor.current.epoch + 1 };
    activeTripRef.current = null;
    readyRef.current = false;
    mutation.current = null;
    refreshInFlight.current = null;
    ++dataVersion.current;
    ++pickupGeneration.current;
  }
  const scoped = owner.current === userId;
  const currentActor = (token: typeof actor.current) => actor.current === token;

  // The parent passes a new callback each render; a ref keeps handleError
  // (and everything that depends on it) stable so data loads don't loop.
  const sessionExpiredRef = useRef(onSessionExpired);
  sessionExpiredRef.current = onSessionExpired;
  const handleError = useCallback((message: string) => {
    if (isLikelySessionError(message)) {
      sessionExpiredRef.current();
      return;
    }
    setError(message);
  }, []);

  const loadPickup = useCallback(async () => {
    const token = actor.current;
    if (!userId || token.id !== userId) return;
    const version=++pickupGeneration.current;
    const gpsCurrent = () => actor.current === token && version === pickupGeneration.current;
    let timer:ReturnType<typeof setTimeout>|undefined;
    try {
    setLocationMessage('Leyendo GPS para el origen… También puedes elegirlo manualmente.');
    const permission = await Location.requestForegroundPermissionsAsync();
    if(!gpsCurrent()) return;
    if (permission.status !== 'granted') {
      setLocationPermissionDenied(true);
      setLocationPermissionCanAskAgain(permission.canAskAgain);
      setLocationMessage('Permiso de ubicación denegado. Puedes buscar y seleccionar un origen manual.');
      return;
    }
    setLocationPermissionDenied(false);
    setLocationPermissionCanAskAgain(true);
    const enabled = await Location.hasServicesEnabledAsync();
    if (!gpsCurrent()) return;
    setLocationServicesDisabled(!enabled);
    if(!enabled) {
      setLocationMessage('GPS desactivado. Elige un origen manual o activa la ubicación.');
      return;
    }
    // A fresh fix the phone already has (under 30 s old, ≤100 m) answers instantly;
    // otherwise wait up to 20 s for a new one (cold GPS fixes indoors can take >10 s).
    const recent=await Location.getLastKnownPositionAsync({maxAge:25_000,requiredAccuracy:100}).catch(()=>null);
    if(!gpsCurrent()) return;
    const current=recent ?? await Promise.race([
      Location.getCurrentPositionAsync({accuracy:Location.Accuracy.Balanced}),
      new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('slow')),20_000);}),
    ]);
    if(!gpsCurrent()) return;
    setLocationServicesDisabled(false);
    if(!isPuertoRicoPoint(current.coords) || Date.now()-current.timestamp>30_000
      || current.timestamp>Date.now()+10_000 || !Number.isFinite(current.coords.accuracy)
      || current.coords.accuracy===null || current.coords.accuracy<0 || current.coords.accuracy>100) {
      setLocationMessage('No hay GPS preciso y reciente en Puerto Rico. Selecciona un origen manual.');
      return;
    }
    setPickup({
      latitude: current.coords.latitude,
      longitude: current.coords.longitude,
      address:'Ubicación GPS seleccionada',
    });
    setLocationMessage('Origen GPS. Confirma que corresponde al punto donde esperas.');
    clearTimeout(timer);
    try {
      // Existing Expo/OS reverse geocoder: optional label, never inferred route.
      const places=await Promise.race([
        Location.reverseGeocodeAsync({latitude:current.coords.latitude,longitude:current.coords.longitude}),
        new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('label timeout')),3_000);}),
      ]);
      if(!gpsCurrent()) return;
      const place=places[0];
      const address=[place?.name,place?.street,place?.city,place?.region].filter(Boolean).join(', ');
      if(address) setPickup({latitude:current.coords.latitude,longitude:current.coords.longitude,address});
    } catch { /* Keep the real GPS point if reverse geocoding is unavailable. */ }
    } catch(error) {
      if(gpsCurrent()) setLocationMessage(error instanceof Error && error.message==='slow'
        ? 'El GPS tarda demasiado. Selecciona un origen manual o reintenta.'
        : 'No pudimos leer el GPS. Puedes seleccionar un origen manual.');
    } finally {clearTimeout(timer);}
  }, [userId]);
  const choosePickup=useCallback((value:LocationValue|null)=>{
    if (actor.current.id !== userId) return;
    ++pickupGeneration.current;
    setPickup(value);
    setLocationMessage(value ? 'Origen elegido. Confirma la dirección antes de solicitar.' : 'Selecciona una sugerencia para confirmar el origen.');
  },[userId]);

  const refresh = useCallback(async () => {
    const token = actor.current;
    if (!userId || token.id !== userId || refreshInFlight.current) return;
    const readToken = {}, version = dataVersion.current;
    refreshInFlight.current = readToken;
    const current = () => currentActor(token) && version === dataVersion.current;
    try {
      const [tripResult, historyResult] = await Promise.all([
        getPassengerActiveTrip(userId), getTripHistory(userId, 'pasajero'),
      ]);
      if (!current()) return;
      if (tripResult.error) {
        readyRef.current = false; setTripLoadReady(false); handleError(tripResult.error);
      } else {
        const trip = tripResult.data && isActiveTripStatus(tripResult.data.status) ? tripResult.data : null;
        const previous = activeTripRef.current;
        if (previous && !trip && !previous.driver_id) {
          // The request ended without a driver: tell the passenger if it expired.
          if (await wasRequestExpired(previous.id).catch(() => false) && current()) {
            setNotice('Ningún conductor aceptó tu solicitud en 5 minutos, así que se canceló sola. No se te cobró nada. Puedes pedir otra vez.');
          }
        }
        if (trip) setNotice('');
        activeTripRef.current = trip; setActiveTrip(trip);
        readyRef.current = true; setTripLoadReady(true);
        if (trip?.driver_id) {
          const details = await getTripParticipantDetails(trip.id);
          if (!current()) return;
          setParticipantDetails(details.data);
        } else setParticipantDetails(null);
      }
      if (!current()) return;
      if (historyResult.error) handleError(historyResult.error);
      else setHistory(historyResult.data ?? []);
    } catch {
      if (current()) { readyRef.current = false; setTripLoadReady(false); setError('No pudimos comprobar tu viaje activo. Reintenta la conexión.'); }
    } finally {
      if (refreshInFlight.current === readToken) refreshInFlight.current = null;
      if (currentActor(token)) setLoading(false);
    }
  }, [handleError, userId]);

  useEffect(() => {
    if (actor.current.id !== userId) actor.current = { id: userId, epoch: actor.current.epoch + 1 };
    const token = actor.current;
    owner.current = userId;
    ++dataVersion.current;
    activeTripRef.current = null; readyRef.current = false;
    mutation.current = null; refreshInFlight.current = null;
    setActiveTrip(null); setParticipantDetails(null); setHistory([]); setCompletion(null);
    setPickup(null); setLocationMessage(''); setError(''); setActionLoading(false);
    setLocationPermissionDenied(false); setLocationPermissionCanAskAgain(true); setLocationServicesDisabled(false);
    setTripLoadReady(false); setLoading(!!userId);
    if (!userId) return;
    void loadPickup(); void refresh();
    const unsubscribe = subscribeToTrips(userId, 'pasajero', () => void refresh());
    return () => {
      ++pickupGeneration.current;
      if (currentActor(token)) actor.current = { id: undefined, epoch: token.epoch + 1 };
      unsubscribe();
    };
  // Only an account transition resets a passenger's session state.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const selectDestination = useCallback(async (
    destination: LocationValue,
    route: RoadRoute | null,
    quote: FareQuote | null | undefined,
    selectedOption: PassengerRideOption | null,
  ) => {
    if (!userId) return;
    if(activeTrip || requesting.current) return;
    if (!pickup || !isPuertoRicoPoint(pickup) || !isPuertoRicoPoint(destination)
      || !routeMatches(route,pickup,destination) || !route || Date.now()-route.calculatedAt>=5*60_000) {
      setError('Confirma origen, destino y una ruta reciente antes de solicitar el viaje.');
      return;
    }
    if (!hasCurrentRideAvailability(selectedOption)) {
      setError('La disponibilidad de esta categoría venció o cambió. Actualízala antes de confirmar.');
      return;
    }
    if (quotesRequired() && !hasCurrentServerQuote(quote ?? null, pickup, destination)) {
      setError('La cotización obligatoria no coincide o venció. Solicita otra antes de confirmar.');
      return;
    }
    if (quotesRequired() && quote?.vehicleType !== selectedOption.vehicleType) {
      setError('La cotización no corresponde a la categoría seleccionada.');
      return;
    }
    const fingerprint = JSON.stringify([
      pickup.address, pickup.latitude, pickup.longitude,
      destination.address, destination.latitude, destination.longitude,
      selectedOption.vehicleType,
    ]);
    if (requestKey.current?.fingerprint !== fingerprint) {
      const cryptoApi = globalThis.crypto as Crypto & { randomUUID?: () => string };
      const key = cryptoApi?.randomUUID?.()
        ?? `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
      requestKey.current = { fingerprint, key };
    }
    if (!submissionGate.current.tryStart()) {
      setError('Esta solicitud ya se está enviando o su resultado aún se verifica. Revisa Viajes antes de volver a intentarlo.');
      return;
    }
    requesting.current=true;
    setActionLoading(true);
    setError('');
    try {
      const result = await requestTrip(
        userId,
        destination.address,
        { address: pickup.address, latitude: pickup.latitude, longitude: pickup.longitude },
        { latitude: destination.latitude, longitude: destination.longitude },
        quote,
        {
          vehicleType: selectedOption.vehicleType,
          idempotencyKey: requestKey.current.key,
        },
      );
      if (result.error) {
        const active = await getPassengerActiveTrip(userId);
        if (active.data && isActiveTripStatus(active.data.status)) {
          submissionGate.current.finish('committed');
          setActiveTrip(active.data);
          setError('');
          return { ...result, data: active.data };
        }
        if (result.errorCode === 'request_committed_read_failed') {
          submissionGate.current.finish('uncertain');
          setError(result.error);
          return result;
        }
        submissionGate.current.finish('retryable');
        handleError(result.error);
        return result;
      }
      if (!result.data) {
        submissionGate.current.finish('uncertain');
        setError('No se pudo verificar el resultado. Revisa Viajes; no vuelvas a enviar la solicitud todavía.');
        return result;
      }
      submissionGate.current.finish('committed');
      setActiveTrip(result.data);
      return result;
    } catch (requestError) {
      let activeTripResult: Awaited<ReturnType<typeof getPassengerActiveTrip>> | null = null;
      try { activeTripResult = await getPassengerActiveTrip(userId); } catch { /* Keep uncertain lock. */ }
      if (activeTripResult?.data && isActiveTripStatus(activeTripResult.data.status)) {
        submissionGate.current.finish('committed');
        setActiveTrip(activeTripResult.data);
        return { data: activeTripResult.data, error: null };
      }
      submissionGate.current.finish('uncertain');
      setError('No se pudo confirmar si la solicitud se guardó. Revisa Viajes antes de volver a intentarlo.');
      return { data: null, error: requestError instanceof Error ? requestError.message : 'Resultado de solicitud incierto.' };
    } finally {
      requesting.current=false;
      setActionLoading(false);
    }
  }, [activeTrip,handleError, pickup, userId]);

  const confirmTrip = useCallback(async (snapshot: PassengerRequestSnapshot, recovering = false) => {
    const token = actor.current;
    if (!userId || token.id !== userId || snapshot.userId !== userId || mutation.current) return;
    if (!readyRef.current) { setError('Comprueba tu viaje activo antes de confirmar.'); return; }
    if (activeTripRef.current) return { data: activeTripRef.current, error: null };
    if (!recovering) {
      const validity = validatePassengerTripPlan({ ...snapshot, quotesRequired: quotesRequired() });
      if (!validity.ready) { setError(validity.error ?? 'Revisa los datos del viaje.'); return { data: null, error: validity.error ?? 'Revisa los datos del viaje.' }; }
    }
    const lock = {};
    mutation.current = lock; ++dataVersion.current;
    setActionLoading(true); setError('');
    try {
      let legacyDispatch = false;
      if (!recovering) {
        const availability = await getAvailableRideCategories(snapshot.origin, snapshot.destination);
        legacyDispatch = availability.data?.mode === 'legacy';
        if (!currentActor(token)) return;
        const checkedAt = availability.data?.checkedAt ? Date.parse(availability.data.checkedAt) : NaN;
        const categoryAvailable = availability.data?.categories.some(item =>
          item.vehicleType === snapshot.categoryId && item.availableVehicleCount > 0) ?? false;
        if (availability.error || availability.data?.status !== 'available' || !categoryAvailable
          || !Number.isFinite(checkedAt) || checkedAt > Date.now() || Date.now() - checkedAt >= 30_000) {
          const message = availability.error || 'No hay disponibilidad vigente para la categoría seleccionada.';
          setError(message);
          return { data: null, error: message };
        }
      }
      const result = await requestTrip(userId, snapshot.destination.address,
        snapshot.origin, snapshot.destination, snapshot.quote, {
          requestId: snapshot.requestId,
          // Classic request when category dispatch is not installed.
          vehicleType: snapshot.categoryId === 'sedan' && !legacyDispatch ? 'sedan' : undefined,
          idempotencyKey: snapshot.requestId,
          route: snapshot.route ? { distanceMeters: snapshot.route.distanceMeters, durationSeconds: snapshot.route.durationSeconds } : null,
          paymentMethod: snapshot.paymentMethod === 'credit' ? 'credit' : 'cash',
        });
      if (!currentActor(token)) return;
      ++dataVersion.current;
      if (result.error) {
        const recovered = await getPassengerActiveTrip(userId);
        if (!currentActor(token)) return;
        if (recovered.data && isActiveTripStatus(recovered.data.status)) {
          activeTripRef.current = recovered.data;
          setActiveTrip(recovered.data);
          setError('');
          return { data: recovered.data, error: null };
        }
        if (result.errorCode !== 'request_uncertain' && result.errorCode !== 'request_committed_read_failed') {
          handleError(result.error);
        }
        return result;
      }
      activeTripRef.current = result.data; setActiveTrip(result.data);
      return result;
    } catch {
      if (!currentActor(token)) return;
      const result = { data: null, errorCode: 'request_uncertain' as const,
        error: 'La respuesta quedó pendiente. Comprueba la misma solicitud antes de intentar otra.' };
      setError(result.error); return result;
    } finally {
      if (mutation.current === lock) mutation.current = null;
      if (currentActor(token)) { ++dataVersion.current; setActionLoading(false); }
    }
  }, [handleError, userId]);

  const cancel = useCallback(async () => {
    const token = actor.current, trip = activeTripRef.current;
    if (!userId || token.id !== userId || !trip || mutation.current) return;
    const lock = {}; mutation.current = lock; ++dataVersion.current;
    setActionLoading(true); setError('');
    try {
      const result = await cancelTrip(trip.id, userId);
      if (!currentActor(token)) return;
      ++dataVersion.current;
      if (result.error) { handleError(result.error); return; }
      activeTripRef.current = null; setActiveTrip(null); setParticipantDetails(null);
      submissionGate.current.reset();
      requestKey.current = null;
    } catch { if (currentActor(token)) setError('No pudimos comprobar la cancelación. Reintenta la conexión.'); }
    finally {
      if (mutation.current === lock) mutation.current = null;
      if (currentActor(token)) { ++dataVersion.current; setActionLoading(false); void refresh(); }
    }
  }, [handleError, refresh, userId]);

  const rate = useCallback(async (score: number) => {
    const token = actor.current, trip = activeTripRef.current;
    if (!userId || token.id !== userId || !trip || mutation.current) return;
    const lock = {}; mutation.current = lock; ++dataVersion.current;
    setActionLoading(true); setError('');
    try {
      const result = await rateTrip(trip, userId, score);
      if (!currentActor(token)) return;
      if (result.error) { handleError(result.error); return; }
      const details = await getTripParticipantDetails(trip.id);
      if (!currentActor(token)) return;
      ++dataVersion.current;
      setCompletion({ trip, score, participantDetails: details.data ?? participantDetails });
      activeTripRef.current = null; setActiveTrip(null); setParticipantDetails(null);
    } catch { if (currentActor(token)) setError('No pudimos comprobar la calificación. Reintenta la conexión.'); }
    finally {
      if (mutation.current === lock) mutation.current = null;
      if (currentActor(token)) { ++dataVersion.current; setActionLoading(false); void refresh(); }
    }
  }, [handleError, participantDetails, refresh, userId]);

  return {
    loading: scoped ? loading : true,
    actionLoading: scoped && actionLoading,
    history: scoped ? history : [],
    activeTrip: scoped ? activeTrip : null,
    participantDetails: scoped ? participantDetails : null,
    pickup: scoped ? pickup : null,
    choosePickup,
    locationMessage: scoped ? locationMessage : '',
    locationPermissionDenied: scoped ? locationPermissionDenied : false,
    locationPermissionCanAskAgain: scoped ? locationPermissionCanAskAgain : true,
    locationServicesDisabled: scoped ? locationServicesDisabled : false,
    retryLocation:loadPickup,
    driverLocation,
    driverPresence: presence,
    error: scoped ? error : '',
    notice: scoped ? notice : '',
    clearNotice: () => setNotice(''),
    completion: scoped ? completion : null,
    clearError: () => setError(''),
    submissionUncertain: submissionGate.current.getState().uncertain,
    selectDestination,
    confirmTrip,
    tripLoadReady: scoped && tripLoadReady,
    cancel,
    rate,
    clearCompletion: () => setCompletion(null),
    retry: refresh,
  };
}