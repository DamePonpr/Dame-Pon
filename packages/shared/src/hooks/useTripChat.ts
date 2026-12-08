import { useCallback, useEffect, useRef, useState } from 'react';

import type { UserRole } from '../lib/roles';
import {
  getDriverActiveTrip,
  getPassengerActiveTrip,
  subscribeToTripMessages,
  subscribeToTrips,
  type Trip,
} from '../lib/rideService';
import {
  isTripChatOpen,
  listTripMessages,
  mergeTripMessages,
  sendTripMessage,
  type TripMessage,
} from '../lib/tripChat';

export interface TripChatState {
  trip: Trip | null;
  messages: TripMessage[];
  isLoading: boolean;
  isSending: boolean;
  canSend: boolean;
  error: string | null;
  send: (body: string) => Promise<boolean>;
  refresh: () => void;
}

export function useTripChat(userId: string | null | undefined, role: UserRole): TripChatState {
  const [trip, setTrip] = useState<Trip | null>(null);
  const [messages, setMessages] = useState<TripMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tripIdRef = useRef<string | null>(null);

  const loadTrip = useCallback(async () => {
    if (!userId) {
      setTrip(null);
      setIsLoading(false);
      return;
    }
    const result = role === 'conductor'
      ? await getDriverActiveTrip(userId)
      : await getPassengerActiveTrip(userId);
    if (result.error) setError(result.error);
    setTrip(result.data);
    setIsLoading(false);
  }, [role, userId]);

  const loadMessages = useCallback(async (tripId: string) => {
    const result = await listTripMessages(tripId);
    if (tripIdRef.current !== tripId) return;
    if (result.error) {
      setError(result.error);
      return;
    }
    setMessages(current => mergeTripMessages(current, result.data ?? []));
  }, []);

  useEffect(() => {
    void loadTrip();
    if (!userId) return undefined;
    return subscribeToTrips(userId, role, () => void loadTrip());
  }, [loadTrip, role, userId]);

  const chatTripId = trip?.driver_id ? trip.id : null;

  useEffect(() => {
    tripIdRef.current = chatTripId;
    setMessages([]);
    if (!chatTripId) return undefined;
    void loadMessages(chatTripId);
    return subscribeToTripMessages(chatTripId, () => void loadMessages(chatTripId));
  }, [chatTripId, loadMessages]);

  const canSend = isTripChatOpen(trip?.status, trip?.driver_id);

  const send = useCallback(async (body: string) => {
    if (!trip || !userId || !canSend) return false;
    setIsSending(true);
    setError(null);
    const result = await sendTripMessage(trip.id, userId, body);
    setIsSending(false);
    if (result.error || !result.data) {
      setError(result.error);
      return false;
    }
    const sent = result.data;
    setMessages(current => mergeTripMessages(current, [sent]));
    return true;
  }, [canSend, trip, userId]);

  const refresh = useCallback(() => {
    void loadTrip();
    if (chatTripId) void loadMessages(chatTripId);
  }, [chatTripId, loadMessages, loadTrip]);

  return { trip, messages, isLoading, isSending, canSend, error, send, refresh };
}
