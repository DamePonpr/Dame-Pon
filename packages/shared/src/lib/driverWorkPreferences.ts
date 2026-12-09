import { supabase } from './supabase';
import type { Trip } from './rideService';

export type DriverWorkCoverage = 'active' | 'neighbors' | 'islandwide';
export type DriverAfterTripChoice = 'return' | 'stay';
export interface DriverWorkContext {
  enabled: boolean;
  workDate: string | null;
  initialMunicipality: string | null;
  activeMunicipality: string | null;
  coverage: DriverWorkCoverage;
  neighborsReady: boolean;
  activeTripPreference: { tripId: string; afterTrip: DriverAfterTripChoice } | null;
}
export interface DriverWorkResult<T> { data: T | null; error: string | null; available: boolean }

const unavailable = (error: { code?: string } | null) => error?.code === 'PGRST202' || error?.code === '42883';
const message = (error: { message?: string } | null) => error?.message || 'No pudimos comprobar las preferencias de trabajo. Reintenta la conexión.';
const isCoverage = (value: unknown): value is DriverWorkCoverage => ['active', 'neighbors', 'islandwide'].includes(String(value));
const isChoice = (value: unknown): value is DriverAfterTripChoice => value === 'return' || value === 'stay';
const nullableTown = (value: unknown): value is string | null => value === null || (typeof value === 'string' && value.trim().length > 0);

export function parseDriverWorkContext(value: unknown): DriverWorkContext {
  const row = (Array.isArray(value) ? value[0] : value) as DriverWorkContext | null;
  if (!row || typeof row.enabled !== 'boolean') throw new Error('Respuesta de cobertura inválida.');
  if (!row.enabled) return { enabled: false, workDate: null, initialMunicipality: null,
    activeMunicipality: null, coverage: 'islandwide', neighborsReady: false, activeTripPreference: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.workDate ?? '') || !nullableTown(row.initialMunicipality)
    || !nullableTown(row.activeMunicipality) || !isCoverage(row.coverage) || typeof row.neighborsReady !== 'boolean'
    || (row.activeTripPreference !== null && (!row.activeTripPreference || typeof row.activeTripPreference.tripId !== 'string'
      || !row.activeTripPreference.tripId || !isChoice(row.activeTripPreference.afterTrip)))) {
    throw new Error('Respuesta de cobertura inválida.');
  }
  return row;
}

// Once the server says the RPC is not installed, stop asking until the app restarts.
let workContextRpcMissing = false;

export async function getDriverWorkContext(): Promise<DriverWorkResult<DriverWorkContext>> {
  if (workContextRpcMissing) return { data: null, error: null, available: false };
  try {
    const result = await supabase.rpc('get_driver_work_context');
    if (result.error && unavailable(result.error)) workContextRpcMissing = true;
    if (result.error) return { data: null, error: unavailable(result.error) ? null : message(result.error), available: !unavailable(result.error) };
    return { data: parseDriverWorkContext(result.data), error: null, available: true };
  } catch (error) {
    return { data: null, error: error instanceof Error ? error.message : message(null), available: true };
  }
}

export async function setDriverWorkCoverage(coverage: DriverWorkCoverage): Promise<DriverWorkResult<DriverWorkContext>> {
  if (!isCoverage(coverage)) return { data: null, error: 'Selecciona una cobertura admitida.', available: true };
  try {
    const result = await supabase.rpc('set_driver_work_coverage', { p_coverage: coverage });
    if (result.error) return { data: null, error: message(result.error), available: !unavailable(result.error) };
    return { data: parseDriverWorkContext(result.data), error: null, available: true };
  } catch (error) {
    return { data: null, error: error instanceof Error ? error.message : message(null), available: true };
  }
}

export async function acceptTripWithPreferences(tripId: string, afterTrip: DriverAfterTripChoice, driverId: string): Promise<DriverWorkResult<Trip>> {
  if (!tripId || !isChoice(afterTrip)) return { data: null, error: 'Elige regresar o quedarte antes de aceptar.', available: true };
  try {
    const result = await supabase.rpc('accept_trip_with_preferences', { p_trip_id: tripId, p_after_trip: afterTrip }).maybeSingle();
    if (result.error) return { data: null, error: message(result.error), available: !unavailable(result.error) };
    const trip = result.data as Trip | null;
    if (!trip || trip.id !== tripId || trip.driver_id !== driverId || !['accepted', 'arrived', 'in_progress'].includes(trip.status)) {
      return { data: null, error: 'El servidor no confirmó una asignación válida de este viaje.', available: true };
    }
    return { data: trip, error: null, available: true };
  } catch (error) {
    return { data: null, error: error instanceof Error ? error.message : message(null), available: true };
  }
}
