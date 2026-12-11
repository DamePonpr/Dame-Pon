// Client planning policy. The quote server and database remain authoritative.
import { isPuertoRicoPoint, routeMatches, type RoadRoute } from './roadRouting';
import { quoteMatches, type FareQuote, type QuotePoint } from './quotePolicy';

export const SUPPORTED_PASSENGER_CATEGORIES = [
  { id: 'sedan', name: 'Pa’Hora', vehicleType: 'sedan', seats: 4, detail: 'Viajes cómodos para hasta 4' },
  { id: 'xl', name: 'Pa’Hora XL', vehicleType: 'suv', seats: 6, detail: 'Más asientos: grupos de hasta 6 con equipaje' },
] as const;
export type PassengerCategoryId = typeof SUPPORTED_PASSENGER_CATEGORIES[number]['id'];
export const categoryVehicleType = (id: string): 'sedan' | 'suv' => id === 'xl' ? 'suv' : 'sedan';
export const SUPPORTED_PASSENGER_PAYMENT_METHODS = [
  { id: 'cash', name: 'Efectivo', detail: 'Le pagas al conductor al llegar.' },
  { id: 'credit', name: 'Fiar el viaje', detail: 'Pa’Hora te fía el viaje y le paga al conductor. Lo saldas después.' },
] as const;
/** Fiar el viaje: apagado por decisión del dueño. Cambiar a true para volver a ofrecerlo. */
export const CREDIT_PAYMENT_ENABLED = false as boolean;
export const OFFERED_PASSENGER_PAYMENT_METHODS = SUPPORTED_PASSENGER_PAYMENT_METHODS.filter(m => m.id !== 'credit' || CREDIT_PAYMENT_ENABLED);
export type PassengerPaymentMethod = typeof SUPPORTED_PASSENGER_PAYMENT_METHODS[number]['id'];
/** Shown as "Próximamente" until each account is open and connected. */
export const UPCOMING_PASSENGER_PAYMENT_METHODS = [
  'Tarjeta (Visa / Mastercard)', 'Apple Pay', 'Google Pay', 'ATH Móvil', 'PayPal', 'Cash App', 'Zelle',
  'Tarjeta del plan médico', 'Cuenta de banco (EE. UU. y PR)', 'Tarjeta Pa’Hora',
] as const;
export interface PassengerTripPlan {
  userId: string | undefined;
  origin: QuotePoint | null;
  destination: QuotePoint | null;
  route: RoadRoute | null;
  categoryId: string | null | undefined;
  paymentMethod: string | null | undefined;
  quotesRequired: boolean;
  quote: FareQuote | null;
  quoteValidUntil?: number | null;
}
export type PassengerTripPlanError = 'session_required' | 'invalid_origin' | 'invalid_destination' | 'same_point'
  | 'route_required' | 'route_mismatch' | 'route_invalid' | 'route_expired' | 'category_unavailable'
  | 'payment_unavailable' | 'quote_required' | 'quote_mismatch' | 'quote_invalid' | 'quote_expired';
export type PassengerTripPlanValidation = { ready: true; error?: undefined; errorCode?: undefined }
  | { ready: false; error: string; errorCode: PassengerTripPlanError };
export function validatePassengerTripPlan(plan: PassengerTripPlan, now = Date.now()): PassengerTripPlanValidation {
  const fail = (errorCode: PassengerTripPlanError, error: string): PassengerTripPlanValidation => ({ ready: false, errorCode, error });
  const { origin, destination, route } = plan;
  if (!plan.userId) return fail('session_required', 'Inicia sesión antes de solicitar.');
  if (!isPuertoRicoPoint(origin) || typeof origin.address !== 'string' || !origin.address.trim()) return fail('invalid_origin', 'Selecciona un origen válido en Puerto Rico.');
  if (!isPuertoRicoPoint(destination) || typeof destination.address !== 'string' || !destination.address.trim()) return fail('invalid_destination', 'Selecciona un destino válido en Puerto Rico.');
  if (origin.latitude === destination.latitude && origin.longitude === destination.longitude) return fail('same_point', 'El origen y destino deben ser diferentes.');
  if (!route) return fail('route_required', 'Calcula la ruta por carretera antes de confirmar.');
  if (!routeMatches(route, origin, destination)) return fail('route_mismatch', 'Las ubicaciones cambiaron. Recalcula la ruta.');
  if (!Number.isFinite(route.calculatedAt) || route.calculatedAt > now + 10_000
    || !Number.isFinite(route.distanceMeters) || route.distanceMeters <= 0 || route.distanceMeters > 700_000
    || !Number.isFinite(route.durationSeconds) || route.durationSeconds <= 0 || route.durationSeconds > 86_400
    || !Array.isArray(route.coordinates) || route.coordinates.length < 2 || route.coordinates.length > 30_000
    || route.coordinates.some(point => !Array.isArray(point) || point.length !== 2
      || !isPuertoRicoPoint({ longitude: point[0], latitude: point[1] }))) return fail('route_invalid', 'La ruta recibida no es válida. Reintenta.');
  if (now - route.calculatedAt >= 5 * 60_000) return fail('route_expired', 'La ruta venció. Recalcula antes de confirmar.');
  const category = SUPPORTED_PASSENGER_CATEGORIES.find(value => value.id === plan.categoryId);
  if (!category) return fail('category_unavailable', 'Selecciona una categoría admitida.');
  if (!OFFERED_PASSENGER_PAYMENT_METHODS.some(value => value.id === plan.paymentMethod)) return fail('payment_unavailable', 'Escoge una forma de pago disponible.');
  if (plan.quotesRequired) {
    const quote = plan.quote;
    if (!quote) return fail('quote_required', 'Necesitas una cotización vigente del servidor para confirmar.');
    if (!isPuertoRicoPoint(quote.origin) || !isPuertoRicoPoint(quote.destination)) return fail('quote_invalid', 'La cotización recibida no es válida.');
    if (!quoteMatches(quote, origin, destination) || quote.vehicleType !== category.vehicleType) return fail('quote_mismatch', 'Las ubicaciones o la categoría cambiaron. Solicita otra cotización.');
    const issued = Date.parse(quote.serverTime), expires = Date.parse(quote.expiresAt);
    if (!quote.id || !quote.ruleVersionId || quote.currency !== 'USD' || quote.policyVersion !== 'fixed-route-v1'
      || !Number.isSafeInteger(quote.totalCents) || quote.totalCents < 0 || quote.totalCents > 99_999_999
      || !Number.isSafeInteger(quote.distanceMm) || quote.distanceMm < 1 || quote.distanceMm > 700_000_000
      || !Number.isSafeInteger(quote.durationMs) || quote.durationMs < 1 || quote.durationMs > 86_400_000
      || !Number.isFinite(issued) || !Number.isFinite(expires) || expires <= issued) return fail('quote_invalid', 'La cotización recibida no es válida.');
    const deadline = plan.quoteValidUntil ?? expires;
    if (!Number.isFinite(deadline) || now >= deadline) return fail('quote_expired', 'La cotización venció. Solicita una nueva.');
  }
  return { ready: true };
}

// Operation identity only; this value is never a credential or an authorization token.
export function createPassengerRequestId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, character => {
    const value = Math.floor(Math.random() * 16);
    return (character === 'x' ? value : (value & 3) | 8).toString(16);
  });
}
