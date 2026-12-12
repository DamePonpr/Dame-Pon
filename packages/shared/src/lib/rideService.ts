import { quotesRequired,quoteApi } from './quoteClient';
import { quoteMatches,type FareQuote } from './quotePolicy';
import { supabase } from '../lib/supabase';
import type { UserRole } from '../lib/roles';
import type { Municipality } from '../lib/municipality';
import {
  averageReceivedRating,
  findUnratedCompletedTrip,
  ratingSummaryForUser,
} from '../lib/ratingLogic';

export type TripStatus = 'requested' | 'offered' | 'accepted' | 'arrived' | 'in_progress' | 'completed' | 'cancelled';
export type DriverStatus = 'pendiente' | 'aprobado' | 'suspendido';
export type VehicleType = 'sedan' | 'suv' | 'van' | 'wagon' | 'wheelchair_accessible';
export type DriverServiceCoverageMode = 'municipality' | 'neighbors' | 'island';

export interface RideCategoryAvailability {
  vehicleType: VehicleType;
  minimumSeatCapacity: number;
  maximumSeatCapacity: number;
  availableVehicleCount: number;
}

export interface RideAvailability {
  status: 'available' | 'unavailable' | 'dispatch_disabled' | 'geography_unavailable' | 'municipality_unverified';
  categories: RideCategoryAvailability[];
  checkedAt: string | null;
  /**
   * 'legacy' when the category-dispatch backend (docs/phase-dispatch-drafts) is
   * not installed: the trip is created with the classic request and offered to
   * the online drivers of the municipality, without a per-category count.
   */
  mode?: 'dispatch' | 'legacy';
}

/** PostgREST answers PGRST202 when an RPC is not deployed in the database. */
export function isMissingRpcError(error: { code?: string | null; message?: string | null } | null | undefined) {
  return !!error && (error.code === 'PGRST202' || /could not find the function/i.test(error.message ?? ''));
}

function legacyRideAvailability(): RideAvailability {
  return {
    status: 'available',
    mode: 'legacy',
    checkedAt: new Date().toISOString(),
    categories: [{ vehicleType: 'sedan', minimumSeatCapacity: 1, maximumSeatCapacity: 4, availableVehicleCount: 1 }],
  };
}

export interface DriverServiceCoverage {
  coverageMode: DriverServiceCoverageMode | null;
  activeMunicipality: string | null;
  enforcementEnabled: boolean;
  geographyReady: boolean;
  neighborsReady: boolean;
  canChange: boolean;
}

export const PASSENGER_ACTIVE_TRIP_STATUSES = [
  'requested',
  'offered',
  'accepted',
  'arrived',
  'in_progress',
] as const satisfies readonly TripStatus[];

export const DRIVER_ACTIVE_TRIP_STATUSES = [
  'accepted',
  'arrived',
  'in_progress',
] as const satisfies readonly TripStatus[];

export function isActiveTripStatus(
  status: string | null | undefined,
): status is Exclude<TripStatus, 'completed' | 'cancelled'> {
  return (PASSENGER_ACTIVE_TRIP_STATUSES as readonly string[]).includes(status ?? '');
}

export interface Trip {
  id: string;
  status: TripStatus;
  /** Wayride dispatch: when the offer to this driver runs out (drivers only). */
  offer_expires_at?: string | null;
  passenger_id: string;
  driver_id: string | null;
  pickup_address: string;
  pickup_lat: number | null;
  pickup_lng: number | null;
  dropoff_address: string;
  dropoff_lat: number | null;
  dropoff_lng: number | null;
  fare_estimate?: number | null;
  fare_final?: number | null;
  distance_km?: number | null;
  requested_at: string;
  accepted_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  municipio_origen: string | null;
  municipio_destino: string | null;
  arrived_at?: string | null;
  /** Waiting at pickup, fixed by the server when the trip starts. */
  wait_seconds?: number | null;
  wait_fee_cents?: number | null;
  /** $ charged for a late cancellation or no-show (collected on the next trip). */
  cancellation_fee_cents?: number | null;
  cancellation_fee_reason?: 'late_cancel' | 'no_show' | null;
  /** Earlier cancellation fees added to this trip's fixed price. */
  pending_fees_cents?: number | null;
  /** How the passenger pays: cash to the driver, or "fiado" (Pa'Hora credit). */
  payment_method?: 'cash' | 'credit' | null;
  /** Someone else rides ("Para otra persona"). */
  rider_name?: string | null;
  rider_phone?: string | null;
  scheduled_ride_id?: string | null;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  cancel_reason?: string | null;
  payment_status?: string | null;
  passenger_pin?: string | null;
  requested_vehicle_type?: VehicleType | null;
}

export interface TripHistoryItem {
  trip: Trip;
  sentRating: number | null;
  receivedRating: number | null;
}

export interface Driver {
  id: string;
  status: DriverStatus;
  is_online: boolean;
  current_lat: number | null;
  current_lng: number | null;
  updated_at: string;
  municipio_base: string | null;
  municipio_activo: string | null;
  municipios_activos: string[];
}

export interface DriverLocation {
  latitude: number;
  longitude: number;
}

export interface Vehicle {
  id: string;
  driver_id: string;
  make: string;
  model: string;
  year: number;
  color: string;
  plate: string;
}

export interface VehicleDraft {
  make: string;
  model: string;
  year: string;
  color: string;
  licensePlate: string;
}

export interface DriverSetup {
  driver: Driver | null;
  vehicle: Vehicle | null;
}

export interface TripParticipantDetails {
  trip_id: string;
  passenger_id: string;
  passenger_name: string | null;
  passenger_avatar_url: string | null;
  driver_id: string | null;
  driver_name: string | null;
  driver_avatar_url: string | null;
  vehicle_make: string | null;
  vehicle_model: string | null;
  vehicle_color: string | null;
  vehicle_plate: string | null;
}

interface ServiceResult<T> {
  data: T | null;
  error: string | null;
  errorCode?: 'quote_expired' | 'request_committed_read_failed' | 'request_uncertain' | 'request_conflict'
    | 'credit_not_approved' | 'credit_limit_exceeded' | 'credit_requires_fixed_fare' | (string & {});
}

interface SupabaseErrorLike {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
  status?: number;
}

export function isLikelySessionError(message: string) {
  const normalized = message.toLowerCase();
  return normalized.includes('pgrst301')
    || normalized.includes('invalid jwt')
    || normalized.includes('jwt expired')
    || normalized.includes('código: 42501')
      && normalized.includes('permission denied');
}

type RideAction =
  | 'load-driver'
  | 'save-driver'
  | 'save-vehicle'
  | 'availability'
  | 'request-trip'
  | 'load-passenger-trip'
  | 'load-history'
  | 'load-open-trips'
  | 'load-driver-location'
  | 'update-driver-location'
  | 'load-rating'
  | 'accept-trip'
  | 'cancel-trip'
  | 'update-trip'
  | 'rate-trip'
  | 'load-municipalities'
  | 'set-driver-base'
  | 'set-driver-active'
  | 'load-participant-details'
  | 'load-ride-availability'
  | 'load-driver-coverage'
  | 'set-driver-coverage';

const DRIVER_COLUMNS = 'id,status,is_online,current_lat,current_lng,updated_at,municipio_base,municipio_activo,municipios_activos';
const VEHICLE_COLUMNS = 'id,driver_id,make,model,year,color,plate';
const TRIP_COLUMNS = 'id,status,passenger_id,driver_id,pickup_address,pickup_lat,pickup_lng,dropoff_address,dropoff_lat,dropoff_lng,fare_estimate,fare_final,distance_km,requested_at,accepted_at,started_at,completed_at,municipio,allow_cross_municipio,municipio_origen,municipio_destino,arrived_at,wait_seconds,wait_fee_cents,cancellation_fee_cents,cancellation_fee_reason,pending_fees_cents,payment_method,cancelled_at,cancelled_by,cancel_reason,payment_status,rider_name,rider_phone,scheduled_ride_id';
const PASSENGER_TRIP_COLUMNS = `${TRIP_COLUMNS},passenger_pin,requested_vehicle_type`;
const OPEN_TRIP_COLUMNS = `${TRIP_COLUMNS},requested_vehicle_type,offer_expires_at`;

// Realtime delivers changes immediately; polling is only a safety net.
const TRIP_RECONCILIATION_INTERVAL_MS = 4_000; // Wayride: snapshot every 4 s
const actionFallbacks: Record<RideAction, string> = {
  'load-driver': 'No pudimos cargar tu información de conductor.',
  'save-driver': 'No pudimos preparar tu perfil de conductor.',
  'save-vehicle': 'No pudimos guardar los datos del vehículo.',
  availability: 'No pudimos actualizar tu disponibilidad.',
  'request-trip': 'No pudimos solicitar el viaje.',
  'load-passenger-trip': 'No pudimos cargar tu viaje activo.',
  'load-history': 'No pudimos cargar tu historial de viajes.',
  'load-open-trips': 'No pudimos cargar las solicitudes disponibles.',
  'load-driver-location': 'No pudimos cargar la ubicación del conductor.',
  'update-driver-location': 'No pudimos compartir tu ubicación con el pasajero.',
  'load-rating': 'No pudimos comprobar si este viaje ya fue calificado.',
  'accept-trip': 'No pudimos aceptar este viaje.',
  'cancel-trip': 'No pudimos cancelar este viaje.',
  'update-trip': 'No pudimos actualizar el estado del viaje.',
  'rate-trip': 'No pudimos guardar tu calificación.',
  'load-municipalities': 'No pudimos cargar la lista de municipios.',
  'set-driver-base': 'No pudimos guardar tu municipio base.',
  'set-driver-active': 'No pudimos cambiar tu municipio activo.',
  'load-participant-details': 'No pudimos cargar los datos visibles de los participantes.',
  'load-ride-availability': 'No pudimos comprobar las categorías disponibles para esta ruta.',
  'load-driver-coverage': 'No pudimos cargar tu configuración de cobertura.',
  'set-driver-coverage': 'No pudimos guardar tu ámbito de servicio.',
};

function logServiceError(action: RideAction, error: SupabaseErrorLike) {
  console.error(`[Dame Pon] ${action}:`, {
    code: error.code,
    message: error.message,
    details: error.details,
    hint: error.hint,
    status: error.status,
  });
}

function toUserMessage(error: SupabaseErrorLike, action: RideAction) {
  const code = error.code?.toUpperCase() ?? '';
  const message = error.message?.toLowerCase() ?? '';
  const details = error.details?.toLowerCase() ?? '';
  const combined = `${message} ${details}`;

  if (
    error.status === 401
    || combined.includes('invalid api key')
    || combined.includes('invalid jwt')
    || combined.includes('jwt expired')
  ) {
    return 'La conexión con Supabase necesita una clave pública válida. Actualiza la configuración del proyecto e inténtalo de nuevo.';
  }

  if (
    code === '42501'
    || code === 'PGRST301'
    || combined.includes('row-level security')
    || combined.includes('permission denied')
    || combined.includes('not authorized')
  ) {
    return 'Supabase bloqueó esta acción por permisos. Revisa las políticas RLS para el usuario autenticado.';
  }

  if (
    code === '42703'
    || code === '42P01'
    || code === 'PGRST204'
    || combined.includes('schema cache')
    || combined.includes('column') && combined.includes('does not exist')
    || combined.includes('relation') && combined.includes('does not exist')
  ) {
    return 'El esquema de Supabase no coincide con el esperado. Revisa drivers.is_online, vehicles.plate y las direcciones de trips.';
  }

  if (code === '23505' || combined.includes('duplicate key')) {
    if (action === 'save-vehicle') {
      return 'Ya existe un vehículo con esos datos. Revisa la matrícula e inténtalo de nuevo.';
    }
    return 'Este registro ya existe y no se puede duplicar.';
  }

  if (code === '23503' || combined.includes('foreign key')) {
    return 'Falta un registro relacionado en Supabase. Cierra sesión, vuelve a entrar e inténtalo de nuevo.';
  }

  return actionFallbacks[action];
}

function supabaseDiagnostic(error: SupabaseErrorLike) {
  const lines = [
    `Código: ${error.code ?? 'no informado'}`,
    `Mensaje: ${error.message ?? 'no informado'}`,
  ];
  if (error.details) lines.push(`Detalles: ${error.details}`);
  if (error.status) lines.push(`HTTP: ${error.status}`);
  return lines.join('\n');
}

function serviceError<T>(action: RideAction, error: SupabaseErrorLike): ServiceResult<T> {
  logServiceError(action, error);
  return {
    data: null,
    error: `${toUserMessage(error, action)}\n\nDiagnóstico real de Supabase:\n${supabaseDiagnostic(error)}`,
  };
}

const VEHICLE_TYPES: readonly VehicleType[] = [
  'sedan', 'suv', 'van', 'wagon', 'wheelchair_accessible',
];
const COVERAGE_MODES: readonly DriverServiceCoverageMode[] = [
  'municipality', 'neighbors', 'island',
];

export async function getAvailableRideCategories(
  pickup: { latitude: number; longitude: number },
  destination: { latitude: number; longitude: number },
): Promise<ServiceResult<RideAvailability>> {
  const result = await supabase.rpc('get_available_ride_categories', {
    p_pickup_lat: pickup.latitude,
    p_pickup_lng: pickup.longitude,
    p_dropoff_lat: destination.latitude,
    p_dropoff_lng: destination.longitude,
  });
  if (result.error) {
    if (isMissingRpcError(result.error)) return { data: legacyRideAvailability(), error: null };
    return serviceError('load-ride-availability', result.error);
  }

  const rows = Array.isArray(result.data) ? result.data : [];
  const statuses = new Set<RideAvailability['status']>([
    'available', 'unavailable', 'dispatch_disabled', 'geography_unavailable', 'municipality_unverified',
  ]);
  const status = rows[0]?.availability_status;
  if (!statuses.has(status)) {
    return { data: null, error: 'La respuesta de disponibilidad no tiene un estado reconocido.' };
  }
  const categories = rows.flatMap((row): RideCategoryAvailability[] => {
    if (row.availability_status !== 'available'
      || !VEHICLE_TYPES.includes(row.vehicle_type as VehicleType)
      || !Number.isSafeInteger(Number(row.minimum_seat_capacity))
      || !Number.isSafeInteger(Number(row.maximum_seat_capacity))
      || !Number.isSafeInteger(Number(row.available_vehicle_count))
      || Number(row.minimum_seat_capacity) < 1
      || Number(row.maximum_seat_capacity) < Number(row.minimum_seat_capacity)
      || Number(row.available_vehicle_count) < 1) return [];
    return [{
      vehicleType: row.vehicle_type as VehicleType,
      minimumSeatCapacity: Number(row.minimum_seat_capacity),
      maximumSeatCapacity: Number(row.maximum_seat_capacity),
      availableVehicleCount: Number(row.available_vehicle_count),
    }];
  });
  return {
    data: {
      status: status === 'available' && categories.length === 0 ? 'unavailable' : status,
      mode: 'dispatch',
      categories,
      checkedAt: typeof rows[0]?.checked_at === 'string' ? rows[0].checked_at : null,
    },
    error: null,
  };
}

const DISPATCH_OFF_COVERAGE: DriverServiceCoverage = { coverageMode: null, activeMunicipality: null, enforcementEnabled: false,
  geographyReady: false, neighborsReady: false, canChange: false };
let driverCoverageRpcMissing = false;

export async function getDriverServiceCoverage(): Promise<ServiceResult<DriverServiceCoverage>> {
  if (driverCoverageRpcMissing) return { data: DISPATCH_OFF_COVERAGE, error: null };
  const result = await supabase.rpc('get_driver_service_coverage');
  if (result.error) {
    // Category dispatch not installed: coverage stays off and cannot be changed.
    if (isMissingRpcError(result.error)) {
      driverCoverageRpcMissing = true;
      return { data: DISPATCH_OFF_COVERAGE, error: null };
    }
    return serviceError('load-driver-coverage', result.error);
  }
  const row = Array.isArray(result.data) ? result.data[0] : null;
  if (!row || (row.coverage_mode !== null && !COVERAGE_MODES.includes(row.coverage_mode))) {
    return { data: null, error: 'No pudimos validar tu configuración de cobertura.' };
  }
  return {
    data: {
      coverageMode: row.coverage_mode as DriverServiceCoverageMode | null,
      activeMunicipality: typeof row.active_municipality === 'string' ? row.active_municipality : null,
      enforcementEnabled: row.enforcement_enabled === true,
      geographyReady: row.geography_ready === true,
      neighborsReady: row.neighbors_ready === true,
      canChange: row.can_change === true,
    },
    error: null,
  };
}

export async function setDriverServiceCoverage(
  mode: DriverServiceCoverageMode,
): Promise<ServiceResult<DriverServiceCoverageMode>> {
  const result = await supabase.rpc('set_driver_service_coverage', { p_mode: mode });
  if (result.error) return serviceError('set-driver-coverage', result.error);
  if (!COVERAGE_MODES.includes(result.data as DriverServiceCoverageMode)) {
    return { data: null, error: 'El servidor devolvió un ámbito no reconocido.' };
  }
  return { data: result.data as DriverServiceCoverageMode, error: null };
}

export async function getDriverSetup(userId: string): Promise<ServiceResult<DriverSetup>> {
  const driverResult = await supabase
    .from('drivers')
    .select(DRIVER_COLUMNS)
    .eq('id', userId)
    .maybeSingle();

  if (driverResult.error) {
    return serviceError('load-driver', driverResult.error);
  }

  const vehicleResult = await supabase
    .from('vehicles')
    .select(VEHICLE_COLUMNS)
    .eq('driver_id', userId)
    .maybeSingle();

  if (vehicleResult.error) {
    return serviceError('load-driver', vehicleResult.error);
  }

  return {
    data: {
      driver: driverResult.data as Driver | null,
      vehicle: vehicleResult.data as Vehicle | null,
    },
    error: null,
  };
}

export async function getReceivedRatingAverage(userId: string): Promise<ServiceResult<number>> {
  const result = await supabase
    .from('ratings')
    .select('trip_id,rated_by,rated_user,score')
    .eq('rated_user', userId);

  if (result.error) {
    return serviceError('load-rating', result.error);
  }

  const ratings = (result.data ?? []) as Array<{
    trip_id: string;
    rated_by: string;
    rated_user: string;
    score: number;
  }>;
  return { data: averageReceivedRating(ratings, userId), error: null };
}

let municipalitiesCache: { at: number; data: Municipality[] } | null = null;

export async function getMunicipalities(): Promise<ServiceResult<Municipality[]>> {
  // The 78-municipality catalog rarely changes; driver home refreshes often.
  if (municipalitiesCache && Date.now() - municipalitiesCache.at < 10 * 60_000) {
    return { data: municipalitiesCache.data, error: null };
  }
  const result = await supabase
    .from('municipios')
    .select('id,nombre,centro_lat,centro_lng')
    .order('nombre', { ascending: true });

  if (result.error) {
    return serviceError('load-municipalities', result.error);
  }
  const data = (result.data as Municipality[]) ?? [];
  if (data.length) municipalitiesCache = { at: Date.now(), data };
  return { data, error: null };
}

export async function saveDriverSetup(
  userId: string,
  draft: VehicleDraft,
  baseMunicipality: string,
): Promise<ServiceResult<DriverSetup>> {
  const existingDriver = await supabase
    .from('drivers')
    .select(DRIVER_COLUMNS)
    .eq('id', userId)
    .maybeSingle();

  if (existingDriver.error) {
    return serviceError('save-driver', existingDriver.error);
  }

  let driverResult: { data: Driver | null; error: SupabaseErrorLike | null } = {
    data: existingDriver.data as Driver | null,
    error: existingDriver.error,
  };
  if (!existingDriver.data) {
    const municipality = await supabase
      .from('municipios')
      .select('nombre')
      .eq('nombre', baseMunicipality.trim())
      .maybeSingle();
    if (municipality.error) return serviceError('save-driver', municipality.error);
    if (!municipality.data) {
      return {
        data: null,
        error: 'No pudimos preparar tu perfil de conductor.\n\nSelecciona un municipio válido del catálogo.',
      };
    }
    const insertedDriver = await supabase
      .from('drivers')
      .insert({
        id: userId,
        license_number: draft.licensePlate.trim().toUpperCase() || null,
        municipio_base: municipality.data.nombre,
        approval_status: 'pending_documents',
        status: 'pendiente',
        is_online: false,
      })
      .select(DRIVER_COLUMNS)
      .single();
    driverResult = {
      data: insertedDriver.data as Driver | null,
      error: insertedDriver.error,
    };
  }

  if (driverResult.data && !driverResult.data.municipio_base) {
    const baseResult = await supabase
      .rpc('set_driver_base_municipio', { p_municipio: baseMunicipality })
      .maybeSingle();
    if (baseResult.error) return serviceError('set-driver-base', baseResult.error);
    if (baseResult.data) {
      driverResult = {
        ...driverResult,
        data: baseResult.data as Driver,
      };
    }
  }

  if (driverResult.error || !driverResult.data) {
    return serviceError(
      'save-driver',
      driverResult.error ?? { message: 'No se pudo crear el perfil de conductor.' },
    );
  }

  const vehiclePayload = {
    driver_id: userId,
    make: draft.make.trim(),
    model: draft.model.trim(),
    year: Number(draft.year),
    color: draft.color.trim(),
    plate: draft.licensePlate.trim().toUpperCase(),
  };

  const existingVehicle = await supabase
    .from('vehicles')
    .select('id')
    .eq('driver_id', userId)
    .maybeSingle();

  if (existingVehicle.error) {
    return serviceError('save-vehicle', existingVehicle.error);
  }

  const vehicleResult = existingVehicle.data?.id
    ? await supabase
        .from('vehicles')
        .update(vehiclePayload)
        .eq('id', existingVehicle.data.id)
        .select(VEHICLE_COLUMNS)
        .single()
    : await supabase
        .from('vehicles')
        .insert(vehiclePayload)
        .select(VEHICLE_COLUMNS)
        .single();

  if (vehicleResult.error) {
    return serviceError('save-vehicle', vehicleResult.error);
  }

  return {
    data: {
       driver: driverResult.data as Driver,
      vehicle: vehicleResult.data as Vehicle,
    },
    error: null,
  };
}

export async function setDriverActiveMunicipality(
  municipality: string,
): Promise<ServiceResult<Driver>> {
  const result = await supabase
    .rpc('set_driver_active_municipio', { p_municipio: municipality })
    .maybeSingle();

  if (result.error) {
    return serviceError('set-driver-active', result.error);
  }
  if (!result.data) {
    return { data: null, error: 'No encontramos tu perfil de conductor.' };
  }
  return { data: result.data as Driver, error: null };
}

export async function setDriverBaseMunicipality(
  municipality: string,
): Promise<ServiceResult<Driver>> {
  const result = await supabase
    .rpc('set_driver_base_municipio', { p_municipio: municipality })
    .maybeSingle();

  if (result.error) {
    return serviceError('set-driver-base', result.error);
  }
  if (!result.data) {
    return { data: null, error: 'El municipio base ya fue establecido o no encontramos tu perfil de conductor.' };
  }
  return { data: result.data as Driver, error: null };
}

export async function setDriverAvailability(
  userId: string,
  isAvailable: boolean,
): Promise<ServiceResult<boolean>> {
  const result = await supabase
    .from('drivers')
    .update({ is_online: isAvailable })
    .eq('id', userId)
    .select('id')
    .maybeSingle();

  if (result.error) {
    return serviceError('availability', result.error);
  }

  if (!result.data) {
    return {
      data: null,
      error: 'No encontramos tu perfil de conductor. Guarda primero los datos de tu vehículo.',
    };
  }

  return { data: true, error: null };
}

export async function getDriverLocation(driverId: string): Promise<ServiceResult<DriverLocation>> {
  const result = await supabase
    .from('drivers')
    .select('current_lat,current_lng')
    .eq('id', driverId)
    .maybeSingle();

  if (result.error) {
    return serviceError('load-driver-location', result.error);
  }

  const latitude = result.data?.current_lat;
  const longitude = result.data?.current_lng;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return { data: null, error: null };
  }

  return {
    data: { latitude: Number(latitude), longitude: Number(longitude) },
    error: null,
  };
}

export async function getTripParticipantDetails(
  tripId: string,
): Promise<ServiceResult<TripParticipantDetails>> {
  const result = await supabase
    .rpc('get_trip_participant_details', { p_trip_id: tripId })
    .maybeSingle();

  if (result.error) {
    return serviceError('load-participant-details', result.error);
  }

  return {
    data: (result.data as TripParticipantDetails | null) ?? null,
    error: null,
  };
}

export async function updateDriverLocation(
  driverId: string,
  location: DriverLocation,
): Promise<ServiceResult<boolean>> {
  if (!Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)) {
    return { data: null, error: 'No pudimos obtener coordenadas válidas para compartir.' };
  }

  const result = await supabase
    .from('drivers')
    .update({
      current_lat: location.latitude,
      current_lng: location.longitude,
      updated_at: new Date().toISOString(),
    })
    .eq('id', driverId);

  if (result.error) {
    return serviceError('update-driver-location', result.error);
  }
  return { data: true, error: null };
}

// The UI retains this UUID until the outcome is known. PostgreSQL's existing
// primary key is the final arbiter across double taps, retries and processes.
export interface PassengerRequestOptions {
  requestId?: string;
  vehicleType?: VehicleType;
  idempotencyKey?: string;
  /** Road route shown to the passenger; the server checks it and fixes the fare. */
  route?: { distanceMeters: number; durationSeconds: number } | null;
  /** 'credit' = fiar el viaje; the server checks the passenger's approved limit. */
  paymentMethod?: 'cash' | 'credit';
  /** Pa'Hora (sedan) or Pa'Hora XL (suv); the server locks the fare with that rule. */
  requestedVehicleType?: 'sedan' | 'suv';
  riderName?: string | null;
  riderPhone?: string | null;
}
const CREDIT_ERRORS: Record<string, string> = {
  credit_not_approved: 'Tu cuenta no tiene crédito aprobado para fiar viajes. Escoge Efectivo.',
  credit_limit_exceeded: 'Este viaje pasa de tu crédito disponible. Escoge Efectivo o abona a tu cuenta.',
  credit_requires_fixed_fare: 'Para fiar el viaje hace falta el precio fijo. Vuelve a calcular la ruta o escoge Efectivo.',
};
const creditError = (error: { message?: string | null } | null | undefined): ServiceResult<Trip> | null => {
  const code = Object.keys(CREDIT_ERRORS).find(key => (error?.message ?? '').includes(key));
  return code ? { data: null, errorCode: code, error: CREDIT_ERRORS[code] } : null;
};

export interface PassengerCredit {
  active: boolean;
  limitCents: number;
  owedCents: number;
  reservedCents: number;
  availableCents: number;
}
/** The signed-in passenger's "Fiar el viaje" position. Null data = not set up. */
export async function getMyCredit(): Promise<ServiceResult<PassengerCredit>> {
  const result = await supabase.rpc('get_my_credit');
  if (result.error) {
    if (isMissingRpcError(result.error)) return { data: null, error: null };
    return { data: null, error: 'No pudimos cargar tu crédito.' };
  }
  const raw = (result.data ?? {}) as Record<string, unknown>;
  const n = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0;
  return { data: { active: raw.active === true, limitCents: n(raw.limit_cents), owedCents: n(raw.owed_cents),
    reservedCents: n(raw.reserved_cents), availableCents: n(raw.available_cents) }, error: null };
}
const passengerRequests = new Map<string, { fingerprint: string; pending: Promise<ServiceResult<Trip>> | null }>();
const uncertainTrip = (): ServiceResult<Trip> => ({ data: null, errorCode: 'request_uncertain',
  error: 'La respuesta quedó pendiente. Comprueba la misma solicitud antes de intentar otra.' });
const conflictingTrip = (): ServiceResult<Trip> => ({ data: null, errorCode: 'request_conflict',
  error: 'Esta solicitud ya tiene otros datos. Comprueba el viaje original antes de continuar.' });

export async function requestTrip(
  passengerId: string,
  dropoffAddress: string,
  pickup: { address: string; latitude: number; longitude: number },
  destination?: { latitude: number; longitude: number },
  quote?: FareQuote | null,
  options?: PassengerRequestOptions,
): Promise<ServiceResult<Trip>> {
  if (!passengerId || !pickup || !Number.isFinite(pickup.latitude) || !Number.isFinite(pickup.longitude)) {
    return { data: null, error: 'Necesitamos una ubicación válida antes de solicitar el viaje.' };
  }
  if (options?.requestId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(options.requestId)) {
    return { data: null, error: 'La identificación de esta solicitud no es válida.' };
  }
  if (options?.vehicleType && (!destination || !VEHICLE_TYPES.includes(options.vehicleType)
    || !options.idempotencyKey || options.idempotencyKey.length < 20 || options.idempotencyKey.length > 128)) {
    return { data: null, error: 'La categoría o la clave de confirmación no es válida.' };
  }
  const required = quotesRequired();
  if (required && (!destination || !quote || !quoteMatches(quote, pickup, { ...destination, address: dropoffAddress.trim() }))) {
    return { data: null, error: 'Cotización no disponible. Confirma una cotización válida del servidor.' };
  }
  const expected = { passenger_id: passengerId, pickup_address: pickup.address.trim(),
    pickup_lat: pickup.latitude, pickup_lng: pickup.longitude, dropoff_address: dropoffAddress.trim(),
    dropoff_lat: destination?.latitude ?? null, dropoff_lng: destination?.longitude ?? null };
  const matches = (trip: Trip) => trip.passenger_id === passengerId
    && trip.pickup_address === expected.pickup_address && trip.dropoff_address === expected.dropoff_address
    && trip.pickup_lat === expected.pickup_lat && trip.pickup_lng === expected.pickup_lng
    && trip.dropoff_lat === expected.dropoff_lat && trip.dropoff_lng === expected.dropoff_lng;
  const operationId = required ? quote!.id : options?.idempotencyKey ?? options?.requestId;
  const key = operationId ? `${passengerId}:${required ? 'quote' : options?.vehicleType ? 'availability' : 'legacy'}:${operationId}` : null;
  const fingerprint = JSON.stringify(expected);
  const previous = key ? passengerRequests.get(key) : null;
  if (previous && previous.fingerprint !== fingerprint) return conflictingTrip();
  if (previous?.pending) return previous.pending;

  const perform = async (): Promise<ServiceResult<Trip>> => {
    const read = async (id: string) => supabase.from('passenger_trips').select(PASSENGER_TRIP_COLUMNS)
      .eq('id', id).eq('passenger_id', passengerId).maybeSingle();
    const recover = async (id: string): Promise<ServiceResult<Trip> | null> => {
      const result = await read(id);
      if (result.error) return uncertainTrip();
      if (!result.data) return null;
      return matches(result.data as Trip) ? { data: result.data as Trip, error: null } : conflictingTrip();
    };
    try {
      if (required) {
        // Local expiry is deliberately not checked here: the original quote ID
        // can recover a committed confirmation even after its local deadline.
        const confirmation = await quoteApi('/quotes/confirm', { quoteId: quote!.id, idempotencyKey: quote!.id });
        if (typeof confirmation?.tripId !== 'string') return uncertainTrip();
        return await recover(confirmation.tripId) ?? uncertainTrip();
      }
      if (options?.vehicleType && options.paymentMethod !== 'credit') {
        const dispatchResult = await supabase.rpc('request_trip_with_availability', {
          p_request_key: options.idempotencyKey,
          p_pickup_address: pickup.address.trim(),
          p_pickup_lat: pickup.latitude,
          p_pickup_lng: pickup.longitude,
          p_dropoff_address: dropoffAddress.trim(),
          p_dropoff_lat: destination!.latitude,
          p_dropoff_lng: destination!.longitude,
          p_vehicle_type: options.vehicleType,
        });
        // A missing RPC proves nothing was written: use the classic request below.
        if (!isMissingRpcError(dispatchResult.error)) {
          if (dispatchResult.error) {
            if (dispatchResult.status >= 500 || String(dispatchResult.error.code ?? '').startsWith('08')) return uncertainTrip();
            return serviceError('request-trip', dispatchResult.error);
          }
          const tripId = typeof dispatchResult.data === 'string' ? dispatchResult.data : null;
          if (!tripId) return uncertainTrip();
          const stored = await recover(tripId);
          if (stored) return stored;
          return { data: null, errorCode: 'request_committed_read_failed',
            error: 'La confirmación se guardó, pero no pudimos leer el viaje. Revisa Viajes antes de volver a intentar.' };
        }
      }
      if (options?.requestId) {
        const recovered = await recover(options.requestId);
        if (recovered) return recovered;
      }
      const routeFields = options?.route && Number.isFinite(options.route.distanceMeters) && Number.isFinite(options.route.durationSeconds)
        ? { route_distance_m: Math.round(options.route.distanceMeters), route_duration_s: Math.round(options.route.durationSeconds) }
        : {};
      const row = { ...(options?.requestId ? { id: options.requestId } : {}), ...expected, passenger_pin: generatePassengerPin(),
        ...(options?.paymentMethod === 'credit' ? { payment_method: 'credit' } : {}),
        ...(options?.requestedVehicleType === 'suv' ? { requested_vehicle_type: 'suv' } : {}),
        ...(options?.riderName?.trim() ? { rider_name: options.riderName.trim(), rider_phone: options.riderPhone?.trim() || null } : {}) };
      let result = await supabase.from('trips').insert({ ...row, ...routeFields }).select(TRIP_COLUMNS).single();
      // Fixed-fare columns not deployed yet (PGRST204): nothing was written; send the classic row.
      if (result.error?.code === 'PGRST204' && Object.keys(routeFields).length && options?.paymentMethod !== 'credit') {
        result = await supabase.from('trips').insert(row).select(TRIP_COLUMNS).single();
      }
      if (result.error) {
        const credit = creditError(result.error);
        if (credit) return credit;
        const code = result.error.code;
        // Permission/schema/constraint errors are final. Never retry an INSERT
        // without its id to work around an ACL or RLS refusal.
        if (code && code !== '23505' && !String(code).startsWith('08') && result.status < 500) {
          return serviceError('request-trip', result.error);
        }
        if (options?.requestId) return await recover(options.requestId) ?? uncertainTrip();
        return uncertainTrip();
      }
      if (!result.data?.id) return uncertainTrip();
      return await recover(result.data.id) ?? uncertainTrip();
    } catch (error) {
      if (required && error && typeof error === 'object' && 'code' in error && error.code === 'quote_expired') {
        return { data: null, errorCode: 'quote_expired', error: 'La cotización venció. Solicita otra.' };
      }
      // Transport exceptions cannot prove the write did not commit.
      if (!required && options?.requestId && !options.vehicleType) {
        try { return await recover(options.requestId) ?? uncertainTrip(); } catch { /* Keep the original intent. */ }
      }
      return uncertainTrip();
    }
  };
  if (!key) return perform(); // Compatibility for earlier non-planner callers.
  const record = previous ?? { fingerprint, pending: null };
  // Defer execution until the synchronous lock is published to other callers.
  const pending = Promise.resolve().then(perform);
  record.pending = pending;
  passengerRequests.set(key, record);
  try { return await pending; }
  finally {
    if (record.pending === pending) record.pending = null;
    // Bound memory without evicting live confirmations.
    if (passengerRequests.size > 1024) for (const [oldKey, old] of passengerRequests) {
      if (!old.pending && oldKey !== key) { passengerRequests.delete(oldKey); break; }
    }
  }

}

export async function getPassengerActiveTrip(passengerId: string): Promise<ServiceResult<Trip>> {
  const activeResult = await supabase
    .from('passenger_trips')
    .select(PASSENGER_TRIP_COLUMNS)
    .eq('passenger_id', passengerId)
    .in('status', PASSENGER_ACTIVE_TRIP_STATUSES)
    .order('requested_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (activeResult.error) {
    return serviceError('load-passenger-trip', activeResult.error);
  }
  if (activeResult.data && isActiveTripStatus(activeResult.data.status)) {
    return { data: activeResult.data as Trip, error: null };
  }
  return { data: null, error: null };
}

export async function getDriverActiveTrip(driverId: string): Promise<ServiceResult<Trip>> {
  const activeResult = await supabase
    .from('trips')
    .select(TRIP_COLUMNS)
    .eq('driver_id', driverId)
    .in('status', DRIVER_ACTIVE_TRIP_STATUSES)
    .order('requested_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (activeResult.error) {
    return serviceError('load-open-trips', activeResult.error);
  }
  if (activeResult.data && isActiveTripStatus(activeResult.data.status)) {
    return { data: activeResult.data as Trip, error: null };
  }
  return { data: null, error: null };
}

export interface TripParty {
  driver_name: string | null; driver_avatar_url: string | null; driver_rating: number | null; driver_trips: number | null;
  driver_phone: string | null; vehicle_make: string | null; vehicle_model: string | null; vehicle_year: number | null;
  vehicle_color: string | null; vehicle_plate: string | null; vehicle_seats: number | null;
  passenger_name: string | null; passenger_rating: number | null; passenger_phone: string | null;
  rider_name: string | null; rider_phone: string | null;
}
/** The other party of a trip: driver card for the passenger, passenger card for the driver. */
export async function getTripParty(tripId: string): Promise<ServiceResult<TripParty>> {
  const result = await supabase.rpc('get_trip_party', { p_trip_id: tripId }).maybeSingle();
  if (result.error) return isMissingRpcError(result.error) ? { data: null, error: null } : serviceError('load-participant-details', result.error);
  const row = result.data as TripParty | null;
  return { data: row ? { ...row, driver_rating: row.driver_rating == null ? null : Number(row.driver_rating),
    passenger_rating: row.passenger_rating == null ? null : Number(row.passenger_rating), driver_trips: row.driver_trips == null ? null : Number(row.driver_trips) } : null, error: null };
}

export interface NearbyCar { latitude: number; longitude: number; minutesAway: number }
/** Free drivers near a point (rounded positions, no identities). */
export async function getNearbyDrivers(point: { latitude: number; longitude: number }): Promise<NearbyCar[]> {
  const result = await supabase.rpc('nearby_drivers', { p_lat: point.latitude, p_lng: point.longitude });
  if (result.error || !Array.isArray(result.data)) return [];
  return result.data.flatMap((row: any) => Number.isFinite(Number(row.latitude)) && Number.isFinite(Number(row.longitude))
    ? [{ latitude: Number(row.latitude), longitude: Number(row.longitude), minutesAway: Math.max(1, Number(row.minutes_away) || 1) }] : []);
}

export interface ScheduledRide {
  id: string; status: 'scheduled' | 'dispatched' | 'cancelled' | 'failed'; scheduled_for: string;
  pickup_address: string; dropoff_address: string; fare_estimate: number | null; requested_vehicle_type: string;
  rider_name: string | null; failure_reason: string | null; trip_id: string | null;
}
const SCHEDULE_ERRORS: Record<string, string> = {
  schedule_window: 'Reserva con al menos 20 minutos y hasta 30 días de anticipación.',
  too_many_reservations: 'Tienes 5 reservas activas. Cancela una para reservar otra.',
  outside_puerto_rico: 'La recogida y el destino tienen que estar en Puerto Rico.',
  invalid_rider_phone: 'Revisa el teléfono de la persona que va a viajar.',
  invalid_rider: 'Escribe el nombre de la persona que va a viajar.',
  reservation_not_cancellable: 'Esa reserva ya no se puede cancelar.',
};
const scheduleError = (message?: string | null) => Object.entries(SCHEDULE_ERRORS).find(([code]) => (message ?? '').includes(code))?.[1]
  ?? 'No pudimos guardar la reserva. Revisa tu conexión e inténtalo otra vez.';
export async function scheduleRide(input: {
  pickup: { latitude: number; longitude: number; address: string }; destination: { latitude: number; longitude: number; address: string };
  route: { distanceMeters: number; durationSeconds: number }; scheduledFor: Date; vehicleType: 'sedan' | 'suv';
  riderName?: string | null; riderPhone?: string | null;
}): Promise<ServiceResult<ScheduledRide>> {
  const result = await supabase.rpc('schedule_ride', {
    p_pickup_address: input.pickup.address, p_pickup_lat: input.pickup.latitude, p_pickup_lng: input.pickup.longitude,
    p_dropoff_address: input.destination.address, p_dropoff_lat: input.destination.latitude, p_dropoff_lng: input.destination.longitude,
    p_route_distance_m: Math.round(input.route.distanceMeters), p_route_duration_s: Math.round(input.route.durationSeconds),
    p_scheduled_for: input.scheduledFor.toISOString(), p_vehicle_type: input.vehicleType,
    p_rider_name: input.riderName?.trim() || null, p_rider_phone: input.riderPhone?.trim() || null,
  }).maybeSingle();
  if (result.error) return { data: null, error: scheduleError(result.error.message) };
  return { data: result.data as ScheduledRide, error: null };
}
export async function getMyScheduledRides(): Promise<ScheduledRide[]> {
  const result = await supabase.from('scheduled_rides')
    .select('id,status,scheduled_for,pickup_address,dropoff_address,fare_estimate,requested_vehicle_type,rider_name,failure_reason,trip_id')
    .in('status', ['scheduled']).order('scheduled_for', { ascending: true }).limit(10);
  return result.error || !Array.isArray(result.data) ? [] : result.data as ScheduledRide[];
}
export async function cancelScheduledRide(id: string): Promise<{ error: string | null }> {
  const result = await supabase.rpc('cancel_scheduled_ride', { p_id: id });
  return { error: result.error ? scheduleError(result.error.message) : null };
}

export interface SavedPlace { id: string; kind: 'home' | 'work' | 'favorite'; label: string; address: string; latitude: number; longitude: number }
export async function getSavedPlaces(): Promise<SavedPlace[]> {
  const result = await supabase.from('saved_places').select('id,kind,label,address,latitude,longitude').order('created_at');
  return result.error || !Array.isArray(result.data) ? [] : result.data as SavedPlace[];
}
export async function savePlace(userId: string, place: Omit<SavedPlace, 'id'>): Promise<{ error: string | null }> {
  if (place.kind !== 'favorite') await supabase.from('saved_places').delete().eq('user_id', userId).eq('kind', place.kind);
  const result = await supabase.from('saved_places').insert({ user_id: userId, ...place });
  return { error: result.error ? 'No pudimos guardar esta ubicación.' : null };
}
export async function deleteSavedPlace(id: string): Promise<{ error: string | null }> {
  const result = await supabase.from('saved_places').delete().eq('id', id);
  return { error: result.error ? 'No pudimos borrar esta ubicación.' : null };
}

export interface DriverEarnings { todayCents: number; todayTrips: number; weekCents: number; weekTrips: number }
/** "$X hoy" and this week's total for the signed-in driver (their share). */
export async function getDriverEarnings(): Promise<DriverEarnings | null> {
  const result = await supabase.rpc('driver_earnings_summary');
  if (result.error || !result.data) return null;
  const raw = result.data as Record<string, unknown>;
  const n = (v: unknown) => Number.isFinite(Number(v)) ? Number(v) : 0;
  return { todayCents: n(raw.today_cents), todayTrips: n(raw.today_trips), weekCents: n(raw.week_cents), weekTrips: n(raw.week_trips) };
}

/** Did this passenger request end because no driver took it in time? */
export async function wasRequestExpired(tripId: string): Promise<boolean> {
  const result = await supabase.from('passenger_trips').select('status,cancelled_by,cancel_reason').eq('id', tripId).maybeSingle();
  const row = result.data as { status?: string; cancelled_by?: string | null; cancel_reason?: string | null } | null;
  return !result.error && row?.status === 'cancelled' && row.cancelled_by === 'system' && row.cancel_reason === 'no_driver';
}

export async function getTripHistory(
  userId: string,
  role: UserRole,
): Promise<ServiceResult<TripHistoryItem[]>> {
  const participantColumn = role === 'conductor' ? 'driver_id' : 'passenger_id';
  const tripsResult = await supabase
    .from(role === 'pasajero' ? 'passenger_trips' : 'trips')
    .select(role === 'pasajero' ? PASSENGER_TRIP_COLUMNS : TRIP_COLUMNS)
    .eq(participantColumn, userId)
    .eq('status', 'completed' satisfies TripStatus)
    .order('completed_at', { ascending: false });

  if (tripsResult.error) {
    return serviceError('load-history', tripsResult.error);
  }

  const trips = (tripsResult.data as unknown as Trip[] | null) ?? [];
  if (!trips.length) return { data: [], error: null };

  const ratingsResult = await supabase
    .from('ratings')
    .select('trip_id,rated_by,rated_user,score')
    .in('trip_id', trips.map((trip) => trip.id))
    .or(`rated_by.eq.${userId},rated_user.eq.${userId}`);

  if (ratingsResult.error) {
    return serviceError('load-history', ratingsResult.error);
  }

  const ratings = (ratingsResult.data ?? []) as Array<{
    trip_id: string;
    rated_by: string;
    rated_user: string;
    score: number;
  }>;

  return {
    data: trips.map((trip) => {
      const { sentRating, receivedRating } = ratingSummaryForUser(ratings, userId, trip.id);
      return {
        trip,
        sentRating,
        receivedRating,
      };
    }),
    error: null,
  };
}

async function getUnratedCompletedTrip(
  userId: string,
  participantColumn: 'passenger_id' | 'driver_id',
): Promise<ServiceResult<Trip>> {
  const tripsResult = await supabase
    .from(participantColumn === 'passenger_id' ? 'passenger_trips' : 'trips')
    .select(TRIP_COLUMNS)
    .eq(participantColumn, userId)
    .eq('status', 'completed' satisfies TripStatus)
    .order('completed_at', { ascending: false })
    .limit(10);

  if (tripsResult.error) {
    return serviceError('load-rating', tripsResult.error);
  }

  const completedTrips = (tripsResult.data as Trip[] | null) ?? [];
  if (!completedTrips.length) return { data: null, error: null };

  const ratingsResult = await supabase
    .from('ratings')
    .select('trip_id,rated_by,rated_user,score')
    .in('trip_id', completedTrips.map((trip) => trip.id));

  if (ratingsResult.error) {
    return serviceError('load-rating', ratingsResult.error);
  }

  const ratings = (ratingsResult.data ?? []) as Array<{
    trip_id: string;
    rated_by: string;
    rated_user: string;
    score: number;
  }>;
  return {
    data: findUnratedCompletedTrip(completedTrips, ratings, userId) as Trip | null,
    error: null,
  };
}

// Remember a server without trips.requested_vehicle_type so every poll does not 400 first.
let openTripCategoryMissing = false;

export async function getOpenTrips(): Promise<ServiceResult<Trip[]>> {
  const result = openTripCategoryMissing
    ? { data: null, error: { code: '42703', message: 'requested_vehicle_type' } }
    : await supabase
      .from('trips')
      .select(OPEN_TRIP_COLUMNS)
      .in('status', ['requested', 'offered'] satisfies TripStatus[])
      .order('requested_at', { ascending: false });

  if (result.error && (
    result.error.code === '42703'
    || result.error.code === 'PGRST204'
    || result.error.message?.toLowerCase().includes('requested_vehicle_type')
  )) {
    openTripCategoryMissing = true;
    const legacyResult = await supabase
      .from('trips')
      .select(TRIP_COLUMNS)
      .in('status', ['requested', 'offered'] satisfies TripStatus[])
      .order('requested_at', { ascending: false });
    if (legacyResult.error) return serviceError('load-open-trips', legacyResult.error);
    return { data: (legacyResult.data as Trip[]) ?? [], error: null };
  }
  if (result.error) {
    return serviceError('load-open-trips', result.error);
  }

  return { data: (result.data as Trip[]) ?? [], error: null };
}

export async function acceptTrip(tripId: string, driverId: string): Promise<ServiceResult<Trip>> {
  const result = await supabase
    .rpc('accept_trip', { p_trip_id: tripId })
    .maybeSingle();

  if (result.error) {
    if ((result.error.message ?? '').includes('offer_expired')) {
      return { data: null, error: 'Se acabó el tiempo para aceptar esta oferta. Te llegará la próxima.' };
    }
    if ((result.error.message ?? '').includes('offer_unavailable')) {
      return { data: null, error: 'Esta oferta ya no está disponible.' };
    }
    if ((result.error.message ?? '').includes('request_expired')) {
      return { data: null, error: 'Esta solicitud ya venció: nadie la aceptó a tiempo. El pasajero puede pedir otra vez.' };
    }
    return serviceError('accept-trip', result.error);
  }

  if (!result.data) {
    return {
      data: null,
      error: 'Este viaje ya fue aceptado por otro conductor o ya no está disponible.',
    };
  }

  const trip = result.data as Trip;
  if (trip.driver_id !== driverId) {
    return { data: null, error: 'Supabase devolvió una asignación de viaje inválida.' };
  }
  return { data: trip, error: null };
}

/** Wayride dispatch: pass the offer to the next nearest driver. */
export async function declineTripOffer(tripId: string): Promise<ServiceResult<true>> {
  const result = await supabase.rpc('decline_trip_offer', { p_trip_id: tripId });
  if (result.error) {
    if ((result.error.message ?? '').includes('offer_unavailable')) return { data: true, error: null };
    return serviceError('accept-trip', result.error);
  }
  return { data: true, error: null };
}

export interface DriverZoneSettings {
  mode: 'municipio' | 'limitrofes' | 'isla';
  km: number;
  anchor: { latitude: number; longitude: number; label: string } | null;
  outOfZoneAlerts: boolean;
  returning: boolean;
}

/** Saves the driver's zone so dispatch only offers trips that match it. */
export async function saveDriverZone(zone: DriverZoneSettings): Promise<ServiceResult<true>> {
  const result = await supabase.rpc('set_driver_zone', {
    p_mode: zone.mode,
    p_km: zone.km,
    p_lat: zone.anchor?.latitude ?? null,
    p_lng: zone.anchor?.longitude ?? null,
    p_label: zone.anchor?.label ?? null,
    p_alerts: zone.outOfZoneAlerts,
    p_returning: zone.returning,
  });
  if (result.error) return { data: null, error: 'No pudimos guardar tu zona. Intenta otra vez.' };
  return { data: true, error: null };
}

export async function updateTripStatus(
  tripId: string,
  driverId: string,
  status: Extract<TripStatus, 'in_progress' | 'completed'>,
  passengerPin?: string,
): Promise<ServiceResult<Trip>> {
  if (status === 'in_progress' && !/^\d{4}$/.test(passengerPin ?? '')) {
    return { data: null, error: 'Escribe el PIN de cuatro dígitos que muestra el pasajero.' };
  }

  const result = await supabase
    .rpc(status === 'in_progress' ? 'start_trip' : 'complete_trip', {
      p_trip_id: tripId,
      ...(status === 'in_progress' ? { p_passenger_pin: passengerPin } : {}),
    })
    .maybeSingle();

  if (result.error) {
    return serviceError('update-trip', result.error);
  }
  if (!result.data) {
    return { data: null, error: 'Este viaje ya no está disponible para actualizarse.' };
  }
  if ((result.data as Trip).driver_id !== driverId) {
    return { data: null, error: 'Supabase devolvió una asignación de viaje inválida.' };
  }
  return { data: result.data as Trip, error: null };
}

/** Driver taps "Llegué": starts the waiting clock (1:50 free, then $1.00/min). */
export async function markDriverArrived(tripId: string, driverId: string): Promise<ServiceResult<Trip>> {
  const result = await supabase.rpc('driver_arrived', { p_trip_id: tripId }).maybeSingle();
  if (result.error) {
    const message = result.error.message ?? '';
    if (message.includes('driver_not_at_pickup')) {
      return { data: null, error: 'Todavía no estás en el punto de recogida (a menos de 300 m). Acércate y vuelve a tocar "Llegué".' };
    }
    if (message.includes('driver_location_stale')) {
      return { data: null, error: 'No tenemos tu ubicación reciente. Mantén el GPS activo unos segundos y vuelve a tocar "Llegué".' };
    }
    if (result.error.code === 'PGRST202') {
      return { data: null, error: 'Esta función todavía no está activa en el servidor. Puedes iniciar el viaje con el PIN.' };
    }
    return serviceError('update-trip', result.error);
  }
  if (!result.data || (result.data as Trip).driver_id !== driverId) {
    return { data: null, error: 'Este viaje ya no está disponible para actualizarse.' };
  }
  return { data: result.data as Trip, error: null };
}

export async function cancelTrip(
  tripId: string,
  participantId: string,
  reason?: string,
): Promise<ServiceResult<Trip>> {
  const result = await supabase
    .rpc('cancel_trip', { p_trip_id: tripId, p_reason: reason?.trim() || null })
    .maybeSingle();

  if (result.error) {
    if ((result.error.message ?? '').includes('no_show_too_early')) {
      return { data: null, error: 'Espera 5 minutos después de marcar "Llegué" para reportar que el pasajero no se presentó.' };
    }
    return serviceError('cancel-trip', result.error);
  }
  if (!result.data) {
    return { data: null, error: 'Este viaje ya no puede cancelarse.' };
  }
  const trip = result.data as Trip;
  if (trip.passenger_id !== participantId && trip.driver_id !== participantId) {
    return { data: null, error: 'Supabase devolvió participantes inválidos.' };
  }
  return { data: trip, error: null };
}

export async function rateTrip(
  trip: Trip,
  userId: string,
  score: number,
): Promise<ServiceResult<boolean>> {
  const ratedUser = trip.passenger_id === userId ? trip.driver_id : trip.passenger_id;
  if (!ratedUser || trip.status !== 'completed') {
    return { data: null, error: 'Solo puedes calificar a la otra persona cuando el viaje haya terminado.' };
  }

  const result = await supabase.from('ratings').insert({
    trip_id: trip.id,
    rated_by: userId,
    rated_user: ratedUser,
    score,
  });

  if (result.error) {
    return serviceError('rate-trip', result.error);
  }
  return { data: true, error: null };
}

export function subscribeToTrips(
  userId: string,
  role: UserRole,
  onChange: () => void,
) {
  const column = role === 'conductor' ? 'driver_id' : 'passenger_id';
  return subscribeToRealtimeTable(
    `trips:${role}:${userId}`,
    { event: '*', schema: 'public', table: 'trips', filter: `${column}=eq.${userId}` },
    onChange,
  );
}

export function subscribeToOpenTrips(onChange: () => void) {
  return subscribeToRealtimeTable(
    'trips:open',
    { event: '*', schema: 'public', table: 'trips' },
    onChange,
  );
}

export function subscribeToDriverLocation(driverId: string, onChange: () => void) {
  return subscribeToRealtimeTable(
    `driver-location:${driverId}`,
    { event: 'UPDATE', schema: 'public', table: 'drivers', filter: `id=eq.${driverId}` },
    onChange,
    10_000,
  );
}

export function subscribeToTripMessages(tripId: string, onChange: () => void) {
  return subscribeToRealtimeTable(
    `trip-messages:${tripId}`,
    { event: 'INSERT', schema: 'public', table: 'trip_messages', filter: `trip_id=eq.${tripId}` },
    onChange,
    10_000,
  );
}

type RealtimeTableConfig = {
  event: '*' | 'INSERT' | 'UPDATE' | 'DELETE';
  schema: 'public';
  table: string;
  filter?: string;
};

// supabase.channel(name) returns the already-subscribed channel when the name
// is reused, and adding listeners to it throws. Several screens (home and chat)
// watch the same table, so every subscription gets its own channel name.
let realtimeSubscriptionSequence = 0;

function subscribeToRealtimeTable(
  baseChannelName: string,
  config: RealtimeTableConfig,
  onChange: () => void,
  reconciliationIntervalMs = TRIP_RECONCILIATION_INTERVAL_MS,
) {
  realtimeSubscriptionSequence += 1;
  const channelName = `${baseChannelName}#${realtimeSubscriptionSequence}`;
  let active = true;
  let channel: ReturnType<typeof supabase.channel> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryAttempt = 0;

  const notify = () => {
    if (!active) return;
    try {
      onChange();
    } catch (error) {
      console.error(`[Dame Pon] Realtime callback failed for ${channelName}:`, error);
    }
  };

  const reconnect = async () => {
    const previousChannel = channel;
    channel = null;
    if (previousChannel) await supabase.removeChannel(previousChannel);
    if (active) subscribe();
  };

  const scheduleReconnect = () => {
    if (!active || retryTimer) return;
    const delay = Math.min(1_000 * 2 ** retryAttempt, 15_000);
    retryAttempt += 1;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void reconnect();
    }, delay);
  };

  const subscribe = () => {
    if (!active) return;
    try {
      channel = supabase
        .channel(channelName)
        .on('postgres_changes', config, notify)
        .subscribe((status) => {
        if (!active) return;
        if (status === 'SUBSCRIBED') {
          retryAttempt = 0;
          notify();
        } else if (
          status === 'CHANNEL_ERROR'
          || status === 'TIMED_OUT'
          || status === 'CLOSED'
        ) {
          notify();
          scheduleReconnect();
        }
      });
    } catch (error) {
      // Never crash the screen over a live-update channel; polling still runs.
      console.error(`[Dame Pon] Realtime subscription failed for ${channelName}:`, error);
      channel = null;
      scheduleReconnect();
    }
  };

  subscribe();
  const reconciliationTimer = setInterval(notify, reconciliationIntervalMs);

  return () => {
    active = false;
    clearInterval(reconciliationTimer);
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    const currentChannel = channel;
    channel = null;
    if (currentChannel) void supabase.removeChannel(currentChannel);
  };
}

export function tripDestination(trip: Trip) {
  return trip.dropoff_address || 'Destino sin especificar';
}

function generatePassengerPin() {
  return String(Math.floor(Math.random() * 10_000)).padStart(4, '0');
}
