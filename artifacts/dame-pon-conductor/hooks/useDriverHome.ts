import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDriverPresence } from '../context/DriverPresenceContext';
import {
  acceptTrip,
  cancelTrip,
  declineTripOffer,
  getDriverActiveTrip,
  getDriverSetup,
  getMunicipalities,
  getOpenTrips,
  getReceivedRatingAverage,
  getTripParticipantDetails,
  isLikelySessionError,
  markDriverArrived,
  saveDriverSetup,
  setDriverActiveMunicipality,
  getDriverServiceCoverage,
  setDriverServiceCoverage,
  subscribeToOpenTrips,
  subscribeToTrips,
  updateTripStatus,
  type DriverLocation,
  type DriverServiceCoverage,
  type DriverServiceCoverageMode,
  type DriverSetup,
  type Trip,
  type TripParticipantDetails,
  type VehicleDraft,
} from '@workspace/dame-pon-shared/lib/rideService';
import {
  isTripInActiveMunicipality,
  municipalityAfterDecision,
  orderMunicipalitiesForDriver,
  sortTripsForDriver,
  type Municipality,
  type MunicipalityDecision,
} from '@workspace/dame-pon-shared/lib/municipality';

import { getDriverWorkContext, setDriverWorkCoverage, acceptTripWithPreferences, type DriverWorkContext, type DriverWorkCoverage, type DriverAfterTripChoice } from '@workspace/dame-pon-shared/lib/driverWorkPreferences';

import { createDriverAcceptanceCoordinator } from '../lib/driver-work-decision';

const emptyVehicle: VehicleDraft = { make: '', model: '', year: '', color: '', licensePlate: '' };

export function useDriverHome(userId: string | undefined, onSessionExpired: () => void) {
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [setup, setSetup] = useState<DriverSetup | null>(null);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [municipalities, setMunicipalities] = useState<Municipality[]>([]);
  const [serviceCoverage, setServiceCoverage] = useState<DriverServiceCoverage | null>(null);
  const [serviceCoverageError, setServiceCoverageError] = useState('');
  const [activeTrip, setActiveTrip] = useState<Trip | null>(null);
  const [participantDetails, setParticipantDetails] = useState<TripParticipantDetails | null>(null);
  const presence = useDriverPresence();
  const driverLocation: DriverLocation | null = presence.snapshot.location;
  const [ratingAverage, setRatingAverage] = useState<number | null>(null);
  const isOnline = presence.online;
  const [error, setError] = useState('');
  const [vehicle, setVehicle] = useState<VehicleDraft>(emptyVehicle);
  const [completion, setCompletion] = useState<Trip | null>(null);
  const [pendingCompletion, setPendingCompletion] = useState<Trip | null>(null);
  const [decision, setDecision] = useState<{ base: string; destination: string } | null>(null);
  const [workContext, setWorkContext] = useState<DriverWorkContext | null>(null);
  const [workContextError, setWorkContextError] = useState('');
  const [workContextReady, setWorkContextReady] = useState(false);
  const [workAvailable, setWorkAvailable] = useState(false);
  const [pendingAcceptance, setPendingAcceptance] = useState<{trip: Trip; afterTrip: DriverAfterTripChoice | null} | null>(null);
  const [stateActor, setStateActor] = useState(userId);
  const actor = useRef({ id: userId, generation: 0 });
  const dataVersion = useRef(0);
  const mutation = useRef<symbol | null>(null);
  const refreshInFlight = useRef<symbol | null>(null);
  const activeTripRef = useRef<Trip | null>(null);
  const acceptance = useRef(createDriverAcceptanceCoordinator<Trip>());
  if (actor.current.id !== userId) {
    actor.current = { id: userId, generation: actor.current.generation + 1 };
    ++dataVersion.current;
    mutation.current = null;
    refreshInFlight.current = null;
    activeTripRef.current = null;
    acceptance.current = createDriverAcceptanceCoordinator<Trip>();
  }
  const applyActiveTrip = useCallback((trip: Trip | null) => {
    activeTripRef.current = trip;
    setActiveTrip(trip);
  }, []);
  // The parent passes a new callback on every render; keep it in a ref so
  // handleError/refresh stay stable (otherwise refresh re-ran in a loop).
  const sessionExpiredRef = useRef(onSessionExpired);
  sessionExpiredRef.current = onSessionExpired;
  const handleError = useCallback((message: string) => {
    if (isLikelySessionError(message)) sessionExpiredRef.current();
    else setError(message);
  }, []);

  // A refresh asked for while another is running (e.g. the driver just went
  // online) must not be dropped: it runs again, with fresh state, afterwards.
  const refreshQueued = useRef(false);
  const latestRefresh = useRef<() => Promise<void>>(async () => {});
  const refresh = useCallback(async () => {
    if (!userId || actor.current.id !== userId) return;
    if (refreshInFlight.current || mutation.current) { refreshQueued.current = true; return; }
    const token = actor.current, version = dataVersion.current, flight = Symbol('refresh');
    const current = () => actor.current === token && dataVersion.current === version;
    refreshInFlight.current = flight;
    try {
      const [setupResult, tripResult, openResult, municipalityResult, ratingResult, workResult, coverageResult] = await Promise.all([
        getDriverSetup(userId), getDriverActiveTrip(userId),
        isOnline ? getOpenTrips() : Promise.resolve({ data: [], error: null }),
        getMunicipalities(), getReceivedRatingAverage(userId), getDriverWorkContext(), getDriverServiceCoverage(),
      ]);
      if (!current()) return;
      for (const result of [setupResult, tripResult, openResult, municipalityResult, ratingResult]) {
        if (result.error) handleError(result.error);
      }
      setServiceCoverage(coverageResult.data);
      setServiceCoverageError(coverageResult.error ?? '');
      setWorkContext(workResult.data);
      setWorkAvailable(workResult.available);
      setWorkContextError(workResult.error ?? '');
      setWorkContextReady(!workResult.error && !tripResult.error && !setupResult.error);
      setSetup(setupResult.data);
      const trip = tripResult.data?.status === 'completed' ? null : tripResult.data;
      applyActiveTrip(trip);
      if (trip) setPendingAcceptance(previous => previous?.trip.id === trip.id ? null : previous);
      setTrips(sortTripsForDriver(openResult.data ?? [],
        setupResult.data?.driver?.municipio_activo ?? setupResult.data?.driver?.municipio_base,
        setupResult.data?.driver ? { latitude: setupResult.data.driver.current_lat, longitude: setupResult.data.driver.current_lng }
          : { latitude: null, longitude: null }));
      setMunicipalities(municipalityResult.data ?? []);
      setRatingAverage(ratingResult.data);
      if (trip) {
        const participantResult = await getTripParticipantDetails(trip.id);
        if (!current()) return;
        if (participantResult.error) handleError(participantResult.error);
        setParticipantDetails(participantResult.data);
      } else setParticipantDetails(null);
    } catch (failure) {
      if (current()) { setWorkContextReady(false); setWorkContextError('No pudimos comprobar tu cobertura. Reintenta la conexión.'); handleError(failure instanceof Error ? failure.message : 'No pudimos cargar las solicitudes.'); }
    } finally {
      if (refreshInFlight.current === flight) refreshInFlight.current = null;
      if (current()) setLoading(false);
      if (refreshQueued.current && !refreshInFlight.current && !mutation.current) {
        refreshQueued.current = false;
        void latestRefresh.current();
      }
    }
  }, [applyActiveTrip, handleError, userId, isOnline]);
  latestRefresh.current = refresh;

  // Every mutation shares a synchronous lock and invalidates reads at both ends.
  const mutate = useCallback(async <T,>(operation: (current: () => boolean) => Promise<T>): Promise<T | undefined> => {
    if (!userId || actor.current.id !== userId || mutation.current) return;
    const token = actor.current, lock = Symbol('mutation');
    const current = () => actor.current === token;
    mutation.current = lock;
    ++dataVersion.current;
    setActionLoading(true);
    setError('');
    try { return await operation(current); }
    catch (failure) { if (current()) handleError(failure instanceof Error ? failure.message : 'No pudimos completar la acción.'); }
    finally {
      if (current() && mutation.current === lock) {
        ++dataVersion.current;
        mutation.current = null;
        // A read started before/during this write cannot block reconciliation.
        refreshInFlight.current = null;
        setActionLoading(false);
        // Latest refresh: after "Disponible" the old closure still thinks we are offline.
        void latestRefresh.current();
      }
    }
  }, [handleError, refresh, userId]);

  const orderedMunicipalities = useMemo(() => orderMunicipalitiesForDriver(
    municipalities,
    setup?.driver?.municipio_base,
    trips,
    driverLocation
      ? { latitude: driverLocation.latitude, longitude: driverLocation.longitude }
      : { latitude: null, longitude: null },
  ), [driverLocation, municipalities, setup?.driver?.municipio_base, trips]);

  useEffect(() => {
    setStateActor(userId);
    setLoading(true); setActionLoading(false); setSetup(null); setTrips([]); applyActiveTrip(null);
    setParticipantDetails(null); setCompletion(null); setPendingCompletion(null); setDecision(null);
    setWorkContext(null); setWorkContextError(''); setWorkContextReady(false); setWorkAvailable(false);
    setPendingAcceptance(null); setError(''); setVehicle(emptyVehicle);
    if (!userId) { setLoading(false); return; }
    void refresh();
    const unsubscribeTrips = subscribeToTrips(userId, 'conductor', () => void refresh());
    const unsubscribeOpen = subscribeToOpenTrips(() => void refresh());
    return () => { unsubscribeTrips(); unsubscribeOpen(); };
  // Account reset is independent of online/poll changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);
  useEffect(() => { void refresh(); }, [refresh]);
  // Keep GPS flowing (foreground service) while a trip is underway, so the
  // driver can navigate with Waze / Google Maps without going offline.
  const tripLive = !!activeTrip && ['accepted', 'arrived', 'in_progress'].includes(activeTrip.status);
  const setTripActive = presence.setTripActive;
  useEffect(() => { setTripActive?.(tripLive); }, [setTripActive, tripLive]);

  const toggleOnline = useCallback((value: boolean) => mutate(async current => {
    await presence.toggle(value);
    if (!current()) return;
  }), [mutate, presence.toggle]);

  const accept = useCallback(async (trip: Trip) => {
    if (!userId || mutation.current || activeTripRef.current) return;
    if (!presence.online) { setError('Necesitas GPS conectado y una ubicación reciente para aceptar un viaje.'); return; }
    // Wayride dispatch: the offer lasts 25 s, so accept right away. Where to work
    // after the trip is asked when it ends (zona), not before accepting.
    await mutate(async current => {
      const result = await acceptance.current.run({actorId: userId, tripId: trip.id, configured: false, afterTrip: null},
        () => actor.current.id, acceptTrip, (id, choice) => acceptTripWithPreferences(id, choice, userId));
      if (!current() || !result) return;
      if (result.error) { handleError(result.error); return; }
      applyActiveTrip(result.data);
    });
  }, [applyActiveTrip, handleError, mutate, userId, presence.online]);
  const decline = useCallback(async (trip: Trip) => {
    if (!userId) return;
    setTrips(list => list.filter(item => item.id !== trip.id));
    const result = await declineTripOffer(trip.id);
    if (result.error) setError(result.error);
    void refresh();
  }, [refresh, userId]);
  const confirmAcceptance = useCallback(async () => {
    if (!userId || !pendingAcceptance?.afterTrip || !workContext?.enabled || !workContextReady || workContextError || !presence.online || activeTripRef.current) return;
    const intent = pendingAcceptance;
    await mutate(async current => {
      const result = await acceptance.current.run({actorId: userId, tripId: intent.trip.id, configured: true, afterTrip: intent.afterTrip},
        () => actor.current.id, acceptTrip, (id, choice) => acceptTripWithPreferences(id, choice, userId));
      if (!current() || !result) return;
      if (result.error) { handleError(result.error); return; }
      applyActiveTrip(result.data);
      setWorkContext(context => context ? {...context, activeTripPreference: {tripId: intent.trip.id, afterTrip: intent.afterTrip!}} : context);
      setPendingAcceptance(null);
    });
  }, [applyActiveTrip, handleError, mutate, pendingAcceptance, presence.online, userId, workContext, workContextReady, workContextError]);
  const changeCoverage = useCallback(async (coverage: DriverWorkCoverage) => {
    if (!workContext?.enabled || !workContextReady || workContextError || activeTripRef.current) return;
    await mutate(async current => {
      const result = await setDriverWorkCoverage(coverage);
      if (!current()) return;
      if (result.error) { handleError(result.error); return; }
      setWorkContext(result.data);
      setPendingAcceptance(null);
    });
  }, [handleError, mutate, workContext, workContextReady, workContextError]);

  const updateStatus = useCallback(async (status: 'in_progress' | 'completed', passengerPin?: string): Promise<boolean> => {
    const trip = activeTripRef.current;
    if (!userId || !trip) return false;
    const success = await mutate(async current => {
      const result = await updateTripStatus(trip.id, userId, status, passengerPin);
      if (!current()) return false;
      if (result.error) { handleError(result.error); return false; }
      if (status === 'completed' && result.data) {
        const configured = workContext?.activeTripPreference?.tripId === trip.id;
        const base = setup?.driver?.municipio_base, destination = result.data.municipio_destino;
        if (!configured && base && destination && base !== destination) {
          setDecision({base, destination}); setPendingCompletion(result.data);
        } else setCompletion(result.data);
        applyActiveTrip(null);
      } else applyActiveTrip(result.data);
      return true;
    });
    return success === true;
  }, [applyActiveTrip, handleError, mutate, setup?.driver?.municipio_base, userId, workContext]);

  const markArrived = useCallback(async (): Promise<boolean> => {
    const trip = activeTripRef.current;
    if (!userId || !trip || trip.status !== 'accepted') return false;
    const success = await mutate(async current => {
      const result = await markDriverArrived(trip.id, userId);
      if (!current()) return false;
      if (result.error) { handleError(result.error); return false; }
      applyActiveTrip(result.data);
      return true;
    });
    return success === true;
  }, [applyActiveTrip, handleError, mutate, userId]);

  const cancel = useCallback(async (reason?: string) => {
    const trip = activeTripRef.current;
    if (!userId || !trip) return;
    await mutate(async current => {
      const result = await cancelTrip(trip.id, userId, reason);
      if (!current()) return;
      if (result.error) { handleError(result.error); return; }
      applyActiveTrip(null);
    });
  }, [applyActiveTrip, handleError, mutate, userId]);
  const saveVehicle = useCallback(async () => {
    if (!userId || !setup?.driver?.municipio_base) { setError('Primero selecciona tu municipio base.'); return; }
    await mutate(async current => {
      const result = await saveDriverSetup(userId, vehicle, setup.driver!.municipio_base!);
      if (!current()) return;
      if (result.error) { handleError(result.error); return; }
      setSetup(result.data); setVehicle(emptyVehicle);
    });
  }, [handleError, mutate, setup?.driver, userId, vehicle]);
  const chooseMunicipality = useCallback(async (value: MunicipalityDecision) => {
    if (!decision) return;
    await mutate(async current => {
      const result = await setDriverActiveMunicipality(municipalityAfterDecision(value, decision.base, decision.destination));
      if (!current()) return;
      if (result.error) { handleError(result.error); return; }
      setDecision(null); setCompletion(pendingCompletion); setPendingCompletion(null);
    });
  }, [decision, handleError, mutate, pendingCompletion]);
  const changeActiveMunicipality = useCallback((municipality: string) => mutate(async current => {
    const result = await setDriverActiveMunicipality(municipality);
    if (!current()) return;
    if (result.error) handleError(result.error);
  }), [handleError, mutate]);
  const scoped = stateActor === userId;

  const changeServiceCoverage = useCallback(async (mode: DriverServiceCoverageMode) => {
    if (!serviceCoverage?.canChange || activeTripRef.current) {
      setServiceCoverageError('La cobertura espera la activación segura del servicio y límites oficiales completos.');
      return;
    }
    await mutate(async current => {
      const result = await setDriverServiceCoverage(mode);
      if (!current()) return;
      if (result.error) {
        setServiceCoverageError(result.error);
        return;
      }
      setServiceCoverage((value) => value ? { ...value, coverageMode: result.data } : value);
      setServiceCoverageError('');
    });
  }, [mutate, serviceCoverage?.canChange]);

  return {
    loading,
    actionLoading,
    setup: scoped ? setup : null,
    trips: scoped && isOnline ? trips : [],
    municipalities,
    serviceCoverage: scoped ? serviceCoverage : null,
    serviceCoverageError: scoped ? serviceCoverageError : '',
    activeTrip: scoped ? activeTrip : null,
    participantDetails: scoped ? participantDetails : null,
    orderedMunicipalities,
    driverLocation,
    ratingAverage: scoped ? ratingAverage : null,
    isOnline,
    tracking: presence.snapshot,
    error: scoped ? error : '',
    vehicle: scoped ? vehicle : emptyVehicle,
    completion: scoped ? completion : null,
    decision: scoped ? decision : null,
    workContext: scoped ? workContext : null,
    workContextError,
    workContextReady: scoped && workContextReady,
    workAvailable: scoped && workAvailable,
    pendingAcceptance: scoped ? pendingAcceptance : null,
    changeCoverage,
    confirmAcceptance,
    chooseAfterTrip: (afterTrip: DriverAfterTripChoice) => { if (!mutation.current) setPendingAcceptance(previous => previous ? {...previous, afterTrip} : null); },
    dismissAcceptance: () => { if (!mutation.current) setPendingAcceptance(null); },
    setVehicle,
    toggleOnline,
    accept,
    decline,
    updateStatus,
    markArrived,
    cancel,
    saveVehicle,
    chooseMunicipality,
    changeActiveMunicipality,
    changeServiceCoverage,
    clearCompletion: () => setCompletion(null),
    retry: refresh,
    isTripInActiveMunicipality,
  };
}