import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useColors } from '../hooks/useColors';
import { formatUsd } from '../lib/fareEstimate';
import { formatClock, WAIT_FREE_SECONDS, WAIT_PER_MIN_CENTS, waitElapsedSeconds, waitFeeCents } from '../lib/waitFee';

/** Live waiting timer shown once the driver marks "Llegué" (trip status 'arrived'). */
export function WaitTimer({ arrivedAt, audience }: { arrivedAt: string | null | undefined; audience: 'passenger' | 'driver' }) {
  const colors = useColors();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!arrivedAt) return null;
  const elapsed = waitElapsedSeconds(arrivedAt, now);
  const fee = waitFeeCents(elapsed);
  const freeLeft = WAIT_FREE_SECONDS - elapsed;
  const rate = `${formatUsd(WAIT_PER_MIN_CENTS)} por minuto`;
  const title = audience === 'passenger' ? 'Tu conductor llegó' : 'Esperando al pasajero';
  const detail = freeLeft > 0
    ? `Espera gratis: quedan ${formatClock(freeLeft)}. Después se cobra ${rate}.`
    : `Cobro de espera: ${formatUsd(fee)} (${rate}). Se suma al precio del viaje.`;
  return (
    <View testID="wait-timer" style={[styles.box, { borderColor: freeLeft > 0 ? colors.border : colors.primary }]}>
      <Text style={[styles.title, { color: colors.foreground }]}>{title} · {formatClock(elapsed)}</Text>
      <Text style={[styles.detail, { color: freeLeft > 0 ? colors.mutedForeground : colors.primary }]}>{detail}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 4, marginTop: 8 },
  title: { fontSize: 15, fontWeight: '700' },
  detail: { fontSize: 13, lineHeight: 18 },
});
