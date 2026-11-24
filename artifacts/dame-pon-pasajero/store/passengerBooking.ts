import { create } from 'zustand';
import type { PassengerBookingStage } from '@workspace/dame-pon-shared/lib/passengerBooking';
import type { LocationValue } from '@workspace/dame-pon-shared/types/type';

interface PassengerBookingDraft {
  stage: PassengerBookingStage;
  origin: LocationValue | null;
  destination: LocationValue | null;
  selectedOptionId: string | null;
  adjustingPickupOnMap: boolean;
  setStage: (stage: PassengerBookingStage) => void;
  setOrigin: (origin: LocationValue | null) => void;
  setDestination: (destination: LocationValue | null) => void;
  selectOption: (optionId: string | null) => void;
  setAdjustingPickupOnMap: (adjusting: boolean) => void;
  reset: () => void;
}

const initialDraft = {
  stage: 'home' as const,
  origin: null,
  destination: null,
  selectedOptionId: null,
  adjustingPickupOnMap: false,
};

export const usePassengerBookingDraft = create<PassengerBookingDraft>((set) => ({
  ...initialDraft,
  setStage: (stage) => set({ stage }),
  setOrigin: (origin) => set({ origin, selectedOptionId: null }),
  setDestination: (destination) => set({ destination, selectedOptionId: null }),
  selectOption: (selectedOptionId) => set({ selectedOptionId }),
  setAdjustingPickupOnMap: (adjustingPickupOnMap) => set({ adjustingPickupOnMap }),
  reset: () => set(initialDraft),
}));
