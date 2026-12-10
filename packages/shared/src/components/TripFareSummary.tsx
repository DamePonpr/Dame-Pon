import { Text } from 'react-native';
import { useColors } from '../hooks/useColors';

const usd = (value: number) => new Intl.NumberFormat('es-PR', { style: 'currency', currency: 'USD' }).format(value);

export function TripFareSummary({ trip }: {
  trip: { fare_estimate?: number | null; fare_final?: number | null; wait_fee_cents?: number | null; pending_fees_cents?: number | null };
}) {
  const colors = useColors();
  const final = trip.fare_final, estimate = trip.fare_estimate;
  const wait = typeof trip.wait_fee_cents === 'number' && trip.wait_fee_cents > 0 ? trip.wait_fee_cents / 100 : 0;
  // fare_final already includes the waiting charge; before completion add it to the fixed price.
  const amount = typeof final === 'number' ? final : typeof estimate === 'number' ? estimate + wait : null;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return null;
  return <Text style={{ color: colors.foreground, fontSize: 15, fontFamily: 'Jakarta-SemiBold', paddingVertical: 8 }}>
    Tarifa del viaje: {usd(amount)}
    <Text style={{ color: colors.mutedForeground, fontSize: 12, fontFamily: 'Jakarta' }}>
      {wait > 0 ? `\nIncluye ${usd(wait)} por tiempo de espera.` : ''}
      {(trip.pending_fees_cents ?? 0) > 0 ? `\nIncluye ${usd((trip.pending_fees_cents ?? 0) / 100)} de un cargo por cancelación anterior.` : ''}
      {'\n'}Precio fijo · se paga en efectivo.
    </Text>
  </Text>;
}
