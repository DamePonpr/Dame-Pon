import { supabase } from './supabase';

export const TRIP_CHAT_MAX_LENGTH = 500;
export const TRIP_CHAT_OPEN_STATUSES = ['accepted', 'arrived', 'in_progress'] as const;

export interface TripMessage {
  id: string;
  trip_id: string;
  sender_id: string;
  body: string;
  created_at: string;
}

export interface TripChatResult<T> {
  data: T | null;
  error: string | null;
}

const MESSAGE_COLUMNS = 'id,trip_id,sender_id,body,created_at';

export function normalizeMessageBody(body: string): string {
  return body.trim();
}

export function messageBodyError(body: string): string | null {
  const normalized = normalizeMessageBody(body);
  if (!normalized) return 'Escribe un mensaje.';
  if (normalized.length > TRIP_CHAT_MAX_LENGTH) {
    return `El mensaje no puede pasar de ${TRIP_CHAT_MAX_LENGTH} caracteres.`;
  }
  return null;
}

export function isTripChatOpen(status: string | null | undefined, driverId: string | null | undefined): boolean {
  return Boolean(driverId) && (TRIP_CHAT_OPEN_STATUSES as readonly string[]).includes(status ?? '');
}

/** Keeps messages unique by id and in chronological order. */
export function mergeTripMessages(current: TripMessage[], incoming: TripMessage[]): TripMessage[] {
  const byId = new Map<string, TripMessage>();
  for (const message of [...current, ...incoming]) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) =>
    a.created_at === b.created_at ? a.id.localeCompare(b.id) : a.created_at.localeCompare(b.created_at));
}

function chatError(error: { code?: string; message?: string } | null, fallback: string): string {
  if (!error) return fallback;
  if (error.code === '42501' || /row-level security/i.test(error.message ?? '')) {
    return 'El chat solo está disponible mientras el viaje está activo.';
  }
  if (/trip_messages_body_length/.test(error.message ?? '')) {
    return `El mensaje debe tener entre 1 y ${TRIP_CHAT_MAX_LENGTH} caracteres.`;
  }
  return fallback;
}

export async function listTripMessages(tripId: string): Promise<TripChatResult<TripMessage[]>> {
  const result = await supabase
    .from('trip_messages')
    .select(MESSAGE_COLUMNS)
    .eq('trip_id', tripId)
    .order('created_at', { ascending: true })
    .limit(300);
  if (result.error) return { data: null, error: chatError(result.error, 'No pudimos cargar los mensajes.') };
  return { data: (result.data ?? []) as TripMessage[], error: null };
}

export async function sendTripMessage(
  tripId: string,
  senderId: string,
  body: string,
): Promise<TripChatResult<TripMessage>> {
  const invalid = messageBodyError(body);
  if (invalid) return { data: null, error: invalid };
  const result = await supabase
    .from('trip_messages')
    .insert({ trip_id: tripId, sender_id: senderId, body: normalizeMessageBody(body) })
    .select(MESSAGE_COLUMNS)
    .single();
  if (result.error) return { data: null, error: chatError(result.error, 'No pudimos enviar el mensaje. Inténtalo otra vez.') };
  return { data: result.data as TripMessage, error: null };
}
