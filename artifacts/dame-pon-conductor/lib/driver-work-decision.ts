export type DriverAfterTripChoice = 'return' | 'stay';
export interface DriverAcceptanceIntent { actorId: string; tripId: string; configured: boolean; afterTrip: DriverAfterTripChoice | null }
export interface DriverAcceptanceResult<T> { data: T | null; error: string | null }

/** Synchronous lock also covers double presses before a React state update. */
export function createDriverAcceptanceCoordinator<T>() {
  let busy = false;
  return {
    isBusy: () => busy,
    async run(intent: DriverAcceptanceIntent, currentActor: () => string | undefined,
      legacy: (tripId: string, actorId: string) => Promise<DriverAcceptanceResult<T>>,
      configured: (tripId: string, choice: DriverAfterTripChoice) => Promise<DriverAcceptanceResult<T>>,
    ): Promise<DriverAcceptanceResult<T> | null> {
      if (busy || !intent.actorId || !intent.tripId || currentActor() !== intent.actorId) return null;
      if (intent.configured && intent.afterTrip !== 'return' && intent.afterTrip !== 'stay') {
        return { data: null, error: 'Elige qué hacer al finalizar antes de aceptar.' };
      }
      busy = true;
      try {
        const result = intent.configured ? await configured(intent.tripId, intent.afterTrip!) : await legacy(intent.tripId, intent.actorId);
        return currentActor() === intent.actorId ? result : null;
      } finally { busy = false; }
    },
  };
}
