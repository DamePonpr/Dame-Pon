import { isPuertoRicoPoint, routeMatches, type RoadPoint, type RoadRoute } from './roadRouting';
import { quoteMatches, type FareQuote, type QuotePoint } from './quotePolicy';
import type { VehicleType } from './rideService';

export type PassengerBookingStage = 'home' | 'plan' | 'route' | 'rides' | 'payment';

export interface PassengerRideOption {
  id: string;
  vehicleType: VehicleType;
  minimumSeatCapacity: number;
  maximumSeatCapacity: number;
  availableVehicleCount: number;
  checkedAt: string;
  enabled: boolean;
  availabilityVerified: boolean;
}

export function hasCurrentRideAvailability(
  option: PassengerRideOption | null,
  now = Date.now(),
): option is PassengerRideOption {
  const checkedAt = option ? Date.parse(option.checkedAt) : NaN;
  return !!option
    && option.enabled
    && option.availabilityVerified
    && Number.isSafeInteger(option.minimumSeatCapacity)
    && Number.isSafeInteger(option.maximumSeatCapacity)
    && Number.isSafeInteger(option.availableVehicleCount)
    && option.minimumSeatCapacity > 0
    && option.maximumSeatCapacity >= option.minimumSeatCapacity
    && option.availableVehicleCount > 0
    && Number.isFinite(checkedAt)
    && checkedAt <= now
    && now - checkedAt < 30_000;
}

export function hasPreciseTripPoints(
  origin: (RoadPoint & { address?: string }) | null,
  destination: (RoadPoint & { address?: string }) | null,
) {
  return !!origin?.address?.trim() && !!destination?.address?.trim()
    && isPuertoRicoPoint(origin) && isPuertoRicoPoint(destination);
}

export function hasCurrentRoadRoute(
  route: RoadRoute | null,
  origin: RoadPoint | null,
  destination: RoadPoint | null,
  now = Date.now(),
) {
  return !!route && routeMatches(route, origin, destination)
    && Number.isFinite(route.calculatedAt)
    && now >= route.calculatedAt
    && now - route.calculatedAt < 5 * 60_000;
}

export function hasCurrentServerQuote(
  quote: FareQuote | null,
  origin: QuotePoint | null,
  destination: QuotePoint | null,
  now = Date.now(),
) {
  const expiresAt = quote ? Date.parse(quote.expiresAt) : NaN;
  return !!quote && Number.isFinite(expiresAt) && expiresAt > now
    && quoteMatches(quote, origin, destination);
}

export function canConfirmPassengerBooking(input: {
  origin: QuotePoint | null;
  destination: QuotePoint | null;
  route: RoadRoute | null;
  selectedOption: PassengerRideOption | null;
  quoteRequired: boolean;
  quote: FareQuote | null;
  now?: number;
}) {
  const now = input.now ?? Date.now();
  return hasPreciseTripPoints(input.origin, input.destination)
    && hasCurrentRoadRoute(input.route, input.origin, input.destination, now)
    && hasCurrentRideAvailability(input.selectedOption, now)
    && (!input.quoteRequired || hasCurrentServerQuote(input.quote, input.origin, input.destination, now));
}

export function canAdvancePassengerBooking(
  stage: PassengerBookingStage,
  input: {
    origin: QuotePoint | null;
    destination: QuotePoint | null;
    route: RoadRoute | null;
    selectedOption: PassengerRideOption | null;
    quoteRequired: boolean;
    quote: FareQuote | null;
    now?: number;
  },
) {
  if (stage === 'plan') return hasPreciseTripPoints(input.origin, input.destination);
  if (stage === 'route') {
    return hasCurrentRoadRoute(input.route, input.origin, input.destination, input.now);
  }
  if (stage === 'rides') return canConfirmPassengerBooking(input);
  return false;
}

export function createPassengerRequestGate() {
  let pending = false;
  let committed = false;
  let uncertain = false;

  return {
    tryStart() {
      if (pending || committed || uncertain) return false;
      pending = true;
      return true;
    },
    finish(result: 'committed' | 'retryable' | 'uncertain') {
      pending = false;
      committed = result === 'committed';
      uncertain = result === 'uncertain';
    },
    reset() {
      pending = false;
      committed = false;
      uncertain = false;
    },
    getState() {
      return { pending, committed, uncertain };
    },
  };
}
