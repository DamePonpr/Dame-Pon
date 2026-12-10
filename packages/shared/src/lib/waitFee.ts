// Waiting time at pickup, approved by the owner: 1:50 free, then $1.00 per
// minute (prorated per second), at most 20 billable minutes. The server
// (finalize_trip_fare) is the authority; these values only drive the timer UI.
export const WAIT_FREE_SECONDS = 110;
export const WAIT_PER_MIN_CENTS = 100;
export const WAIT_MAX_BILLABLE_SECONDS = 1200;

export function waitElapsedSeconds(arrivedAt: string | null | undefined, now = Date.now()) {
  const start = arrivedAt ? Date.parse(arrivedAt) : NaN;
  return Number.isFinite(start) ? Math.max(0, Math.floor((now - start) / 1000)) : 0;
}

export function waitFeeCents(seconds: number) {
  const billable = Math.min(Math.max(Math.floor(seconds) - WAIT_FREE_SECONDS, 0), WAIT_MAX_BILLABLE_SECONDS);
  return Math.round(billable * WAIT_PER_MIN_CENTS / 60);
}

export function formatClock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Cancellation / no-show fee (server: cancel_trip). Display only.
export const CANCEL_FEE_CENTS = 500;
export const CANCEL_GRACE_SECONDS = 120;
export const NO_SHOW_WAIT_SECONDS = 300;

/** Fee the passenger would pay if they cancelled now (0 when free). */
export function passengerCancelFeeCents(
  trip: { status: string; accepted_at?: string | null } | null | undefined,
  now = Date.now(),
) {
  if (!trip) return 0;
  if (trip.status === 'arrived') return CANCEL_FEE_CENTS;
  if (trip.status === 'accepted' && trip.accepted_at) {
    const accepted = Date.parse(trip.accepted_at);
    if (Number.isFinite(accepted) && now - accepted > CANCEL_GRACE_SECONDS * 1000) return CANCEL_FEE_CENTS;
  }
  return 0;
}

/** Seconds the driver still has to wait before reporting a no-show (0 = can report). */
export function noShowSecondsLeft(arrivedAt: string | null | undefined, now = Date.now()) {
  if (!arrivedAt) return NO_SHOW_WAIT_SECONDS;
  return Math.max(0, NO_SHOW_WAIT_SECONDS - waitElapsedSeconds(arrivedAt, now));
}
