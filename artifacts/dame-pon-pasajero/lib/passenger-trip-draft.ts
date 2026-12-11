import { createPassengerRequestId } from '@workspace/dame-pon-shared/lib/passengerTripPlan';
import type { RoadRoute } from '@workspace/dame-pon-shared/lib/roadRouting';
import type { FareQuote } from '@workspace/dame-pon-shared/lib/quotePolicy';
import type { LocationValue } from '@workspace/dame-pon-shared/types/type';

export interface PassengerRequestSnapshot {
  userId: string;
  origin: LocationValue;
  destination: LocationValue;
  route: RoadRoute;
  categoryId: string;
  paymentMethod: string;
  quote: FareQuote | null;
  quoteValidUntil?: number | null;
  requestId: string;
  /** "Para otra persona": who rides. */
  rider?: { name: string; phone: string } | null;
}
export interface PassengerTripDraft {
  actorId: string | null;
  stage: 'home' | 'plan' | 'review' | 'confirm';
  origin: LocationValue | null;
  destination: LocationValue | null;
  originQuery: string;
  destinationQuery: string;
  categoryId: string;
  paymentMethod: string;
  requestId: string;
  submitting: boolean;
  uncertain: boolean;
  pending: PassengerRequestSnapshot | null;
}
export type PassengerTripDraftEvent =
  | { type: 'stage'; stage: PassengerTripDraft['stage'] }
  | { type: 'edit'; field: 'origin' | 'destination'; text: string }
  | { type: 'select'; field: 'origin' | 'destination'; point: LocationValue | null }
  | { type: 'gps'; point: LocationValue }
  | { type: 'swap' }
  | { type: 'category'; id: string }
  | { type: 'payment'; id: string }
  | { type: 'submitting'; snapshot: PassengerRequestSnapshot }
  | { type: 'uncertain' | 'settled' | 'reset' };
export function createPassengerTripDraft(actorId: string | null): PassengerTripDraft {
  return { actorId, stage: 'home', origin: null, destination: null, originQuery: '', destinationQuery: '',
    categoryId: 'sedan', paymentMethod: 'cash', requestId: createPassengerRequestId(), submitting: false, uncertain: false, pending: null };
}
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const pointCopy = (point: LocationValue | null) => point ? { ...point } : null;
export function reducePassengerTripDraft(draft: PassengerTripDraft, event: PassengerTripDraftEvent): PassengerTripDraft {
  // The controller dispatches reset only after authoritative successful creation.
  if (event.type === 'reset') return createPassengerTripDraft(draft.actorId);
  if (event.type === 'stage') return { ...draft, stage: draft.uncertain && event.stage === 'plan' ? 'review' : event.stage };
  if (event.type === 'uncertain') return draft.pending ? { ...draft, submitting: false, uncertain: true } : draft;
  if (event.type === 'settled') return { ...draft, submitting: false, uncertain: false, pending: null };
  if (event.type === 'submitting') {
    if (draft.submitting || event.snapshot.userId !== draft.actorId || event.snapshot.requestId !== draft.requestId) return draft;
    // Recovery always retains the original request, including its quote identity.
    return { ...draft, submitting: true, pending: draft.uncertain ? draft.pending : copy(event.snapshot) };
  }
  if (draft.submitting || draft.uncertain) return draft;
  if (event.type === 'gps') {
    if (draft.origin || draft.originQuery) return draft;
    return { ...draft, origin: pointCopy(event.point), originQuery: event.point.address, requestId: createPassengerRequestId() };
  }
  if (event.type === 'edit') return { ...draft, [event.field]: null,
    [`${event.field}Query`]: event.text, requestId: createPassengerRequestId(), pending: null };
  if (event.type === 'select') return { ...draft, [event.field]: pointCopy(event.point),
    [`${event.field}Query`]: event.point?.address ?? '', requestId: createPassengerRequestId(), pending: null };
  if (event.type === 'swap') return { ...draft, origin: pointCopy(draft.destination), destination: pointCopy(draft.origin),
    originQuery: draft.destinationQuery, destinationQuery: draft.originQuery, requestId: createPassengerRequestId(), pending: null };
  if (event.type === 'category') return event.id === draft.categoryId ? draft : { ...draft, categoryId: event.id, requestId: createPassengerRequestId() };
  if (event.type === 'payment') return event.id === draft.paymentMethod ? draft : { ...draft, paymentMethod: event.id, requestId: createPassengerRequestId() };
  return draft;
}
