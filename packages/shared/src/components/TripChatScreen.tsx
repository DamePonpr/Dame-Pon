import { Feather } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useColors } from '../hooks/useColors';
import { useTripChat } from '../hooks/useTripChat';
import type { UserRole } from '../lib/roles';
import { TRIP_CHAT_MAX_LENGTH, type TripMessage } from '../lib/tripChat';

const QUICK_REPLIES: Record<UserRole, string[]> = {
  pasajero: ['Ya voy saliendo', 'Estoy en el punto de recogida', '¿Dónde estás?'],
  conductor: ['Llegué', '¡Entendido!', 'Estoy en camino', 'Estoy atrapado en el tránsito'],
};

const STATUS_LABEL: Record<string, string> = {
  accepted: 'Conductor en camino',
  arrived: 'El conductor llegó',
  in_progress: 'Viaje en curso',
};

function formatTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('es-PR', { hour: 'numeric', minute: '2-digit' });
}

export default function TripChatScreen({ userId, role }: { userId: string | null | undefined; role: UserRole }) {
  const colors = useColors();
  const chat = useTripChat(userId, role);
  const [draft, setDraft] = useState('');
  const listRef = useRef<FlatList<TripMessage>>(null);
  const otherParty = role === 'conductor' ? 'tu pasajero' : 'tu conductor';

  useEffect(() => {
    if (chat.messages.length) requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
  }, [chat.messages.length]);

  const submit = async (text: string) => {
    if (chat.isSending) return;
    const ok = await chat.send(text);
    if (ok && text === draft) setDraft('');
  };

  if (chat.isLoading) {
    return (
      <SafeAreaView style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator color={colors.primary} />
      </SafeAreaView>
    );
  }

  if (!chat.trip?.driver_id) {
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
        <Text style={[styles.heading, { color: colors.foreground }]}>Mensajes</Text>
        <View style={styles.empty}>
          <View style={[styles.iconCircle, { backgroundColor: colors.secondary }]}>
            <Feather name="message-circle" size={48} color={colors.primary} />
          </View>
          <Text style={[styles.title, { color: colors.foreground }]}>Aún no tienes mensajes</Text>
          <Text style={[styles.description, { color: colors.mutedForeground }]}>
            {chat.trip
              ? 'Cuando un conductor acepte tu viaje podrás escribirle desde aquí.'
              : `El chat con ${otherParty} se abre aquí durante un viaje activo.`}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  const trip = chat.trip;

  return (
    <SafeAreaView edges={['top']} style={[styles.screen, styles.chatScreen, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={8}>
        <View style={[styles.header, { borderColor: colors.border }]}>
          <View style={[styles.avatar, { backgroundColor: colors.secondary }]}>
            <Feather name="user" size={22} color={colors.primary} />
          </View>
          <View style={styles.flex}>
            <Text style={[styles.headerTitle, { color: colors.foreground }]}>
              Chat con {otherParty}
            </Text>
            <Text numberOfLines={1} style={[styles.headerSub, { color: colors.mutedForeground }]}>
              {STATUS_LABEL[trip.status] ?? 'Viaje terminado'} · {trip.dropoff_address}
            </Text>
          </View>
        </View>

        <FlatList
          ref={listRef}
          data={chat.messages}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <Text style={[styles.description, { color: colors.mutedForeground }]}>
              Escríbele a {otherParty}. Por tu seguridad, no compartas datos personales ni pagos por aquí.
            </Text>
          }
          renderItem={({ item }) => {
            const mine = item.sender_id === userId;
            return (
              <View style={[styles.bubbleRow, mine ? styles.mineRow : styles.theirRow]}>
                <View style={[styles.bubble, { backgroundColor: mine ? colors.primary : colors.card, borderColor: colors.border }, !mine && styles.theirBubble]}>
                  <Text style={[styles.bubbleText, { color: mine ? colors.primaryForeground : colors.foreground }]}>{item.body}</Text>
                  <Text style={[styles.time, { color: mine ? colors.primaryForeground : colors.mutedForeground }]}>{formatTime(item.created_at)}</Text>
                </View>
              </View>
            );
          }}
        />

        {chat.error ? <Text style={[styles.error, { color: colors.destructive }]}>{chat.error}</Text> : null}

        {chat.canSend ? (
          <>
            <View style={styles.quickRow}>
              {QUICK_REPLIES[role].map(reply => (
                <Pressable key={reply} accessibilityRole="button" disabled={chat.isSending} onPress={() => void submit(reply)}
                  style={[styles.chip, { backgroundColor: colors.secondary }]}>
                  <Text style={[styles.chipText, { color: colors.primary }]}>{reply}</Text>
                </Pressable>
              ))}
            </View>
            <View style={[styles.composer, { borderColor: colors.border, backgroundColor: colors.card }]}>
              <TextInput
                testID="trip-chat-input"
                value={draft}
                onChangeText={setDraft}
                placeholder="Escribe un mensaje"
                placeholderTextColor={colors.mutedForeground}
                maxLength={TRIP_CHAT_MAX_LENGTH}
                multiline
                style={[styles.input, { color: colors.foreground }]}
              />
              <Pressable testID="trip-chat-send" accessibilityRole="button" accessibilityLabel="Enviar mensaje"
                disabled={chat.isSending || !draft.trim()} onPress={() => void submit(draft)}
                style={[styles.send, { backgroundColor: colors.primary, opacity: chat.isSending || !draft.trim() ? 0.5 : 1 }]}>
                {chat.isSending
                  ? <ActivityIndicator color={colors.primaryForeground} />
                  : <Feather name="send" size={20} color={colors.primaryForeground} />}
              </Pressable>
            </View>
          </>
        ) : (
          <Text style={[styles.closed, { color: colors.mutedForeground }]}>Este chat se cerró porque el viaje terminó.</Text>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  screen: { flex: 1, padding: 20 },
  chatScreen: { paddingBottom: 12, paddingHorizontal: 16 },
  heading: { fontFamily: 'Jakarta-Bold', fontSize: 26, marginBottom: 18 },
  empty: { alignItems: 'center', flex: 1, justifyContent: 'center', minHeight: 360 },
  iconCircle: { alignItems: 'center', borderRadius: 48, height: 96, justifyContent: 'center', width: 96 },
  title: { fontFamily: 'Jakarta-Bold', fontSize: 24, marginTop: 18, textAlign: 'center' },
  description: { fontFamily: 'Jakarta', fontSize: 15, lineHeight: 22, marginTop: 10, paddingHorizontal: 28, textAlign: 'center' },
  header: { alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', gap: 12, paddingBottom: 12 },
  avatar: { alignItems: 'center', borderRadius: 22, height: 44, justifyContent: 'center', width: 44 },
  headerTitle: { fontFamily: 'Jakarta-Bold', fontSize: 18 },
  headerSub: { fontFamily: 'Jakarta', fontSize: 13, marginTop: 2 },
  list: { flexGrow: 1, gap: 8, paddingVertical: 14 },
  bubbleRow: { flexDirection: 'row' },
  mineRow: { justifyContent: 'flex-end' },
  theirRow: { justifyContent: 'flex-start' },
  bubble: { borderRadius: 18, maxWidth: '80%', paddingHorizontal: 14, paddingVertical: 9 },
  theirBubble: { borderWidth: StyleSheet.hairlineWidth },
  bubbleText: { fontFamily: 'Jakarta', fontSize: 15, lineHeight: 21 },
  time: { fontFamily: 'Jakarta', fontSize: 11, marginTop: 3, opacity: 0.8, textAlign: 'right' },
  error: { fontFamily: 'Jakarta', fontSize: 13, marginBottom: 6, textAlign: 'center' },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  chip: { borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7 },
  chipText: { fontFamily: 'Jakarta-Bold', fontSize: 13 },
  composer: { alignItems: 'flex-end', borderRadius: 24, borderWidth: 1, flexDirection: 'row', gap: 8, padding: 6, paddingLeft: 14 },
  input: { flex: 1, fontFamily: 'Jakarta', fontSize: 15, maxHeight: 110, paddingVertical: 8 },
  send: { alignItems: 'center', borderRadius: 20, height: 40, justifyContent: 'center', width: 40 },
  closed: { fontFamily: 'Jakarta', fontSize: 14, paddingVertical: 12, textAlign: 'center' },
});
