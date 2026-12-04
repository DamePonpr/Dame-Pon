import { create } from 'zustand';
import { createPassengerTripDraft, reducePassengerTripDraft, type PassengerTripDraft, type PassengerTripDraftEvent } from '../lib/passenger-trip-draft';

interface PassengerTripPlanStore {
  draft: PassengerTripDraft;
  activate: (actorId: string | null) => void;
  dispatch: (actorId: string, event: PassengerTripDraftEvent) => void;
}
// Precise addresses remain in memory only. Switching accounts clears the draft.
export const usePassengerTripPlan = create<PassengerTripPlanStore>(set => ({
  draft: createPassengerTripDraft(null),
  activate: actorId => set(state => state.draft.actorId === actorId ? state : { draft: createPassengerTripDraft(actorId) }),
  dispatch: (actorId, event) => set(state => state.draft.actorId !== actorId ? state : { draft: reducePassengerTripDraft(state.draft, event) }),
}));
