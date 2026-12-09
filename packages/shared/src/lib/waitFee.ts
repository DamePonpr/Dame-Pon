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
