import { StyleSheet, Text, View } from 'react-native';

import { useColors } from '../hooks/useColors';
import { useFareEstimate } from '../hooks/useFareEstimate';
import { useRoadRoute } from '../hooks/useRoadRoute';
import { formatUsd } from '../lib/fareEstimate';
import { tripRoutePoints } from '../lib/roadRouting';
import type { VehicleType } from '../lib/rideService';

type Audience = 'passenger' | 'driver';

export function FareEstimateCard({ distanceMeters, durationSeconds, vehicleType = 'sedan', audience, compact = false }: {
  distanceMeters: number | null | undefined;
  durationSeconds: number | null | undefined;
  vehicleType?: VehicleType | null;
  audience: Audience;
  compact?: boolean;
}) {
  const colors = useColors();
  const { estimate, loading, error } = useFareEstimate(distanceMeters, durationSeconds, vehicleType);
  if (loading && !estimate) {
    return <Text style={[styles.note, { color: colors.mutedForeground }]}>Calculando precio…</Text>;
  }
  if (!estimate) {
    return error ? <Text style={[styles.note, { color: colors.mutedForeground }]}>{error}</Text> : null;
  }

  if (compact) {
    return (
      <Text testID="fare-estimate-compact" style={[styles.compact, { color: colors.foreground }]}>
        {formatUsd(estimate.totalCents)}
        {audience === 'driver' ? <Text style={{ color: colors.primary }}>  ·  Tú recibes {formatUsd(estimate.driverCents)}</Text> : null}
      </Text>
    );
  }

  const row = (label: string, cents: number) => (
    <View style={styles.row} key={label}>
      <Text style={[styles.label, { color: colors.mutedForeground }]}>{label}</Text>
      <Text style={[styles.value, { color: colors.foreground }]}>{formatUsd(cents)}</Text>
    </View>
  );

  return (
    <View testID="fare-estimate-card" style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}>
      <View style={styles.row}>
        <Text style={[styles.title, { color: colors.foreground }]}>
          {audience === 'driver' ? 'Cobrar en efectivo' : 'Precio estimado'}
        </Text>
        <Text testID="fare-estimate-total" style={[styles.total, { color: colors.foreground }]}>{formatUsd(estimate.totalCents)}</Text>
      </View>
      <Text style={[styles.note, { color: colors.mutedForeground }]}>
        {estimate.miles.toFixed(1)} mi · {Math.round(estimate.minutes)} min · {estimate.name}
      </Text>
      {audience === 'driver' ? (
        <>
          {row('Tú recibes (70%)', estimate.driverCents)}
          {row('Dame Pon (30% + seguro)', estimate.platformCents)}
        </>
      ) : (
        <>
          {estimate.minimumApplied
            ? row('Tarifa mínima', estimate.rideCents)
            : <>
                {row('Tarifa base', estimate.baseCents)}
                {row(`Distancia (${estimate.miles.toFixed(1)} mi)`, estimate.distanceCents)}
                {row(`Tiempo (${Math.round(estimate.minutes)} min)`, estimate.timeCents)}
              </>}
          {estimate.demandMultiplier > 1 ? <Text style={[styles.note, { color: colors.mutedForeground }]}>Incluye alta demanda ×{estimate.demandMultiplier.toFixed(2)}</Text> : null}
          {row('Cargo de seguro', estimate.insuranceCents)}
        </>
      )}
      <Text style={[styles.note, { color: colors.mutedForeground }]}>
        {audience === 'driver'
          ? 'Estimado según la ruta. Se paga en efectivo al final del viaje.'
          : 'Estimado según la ruta más corta. Puede variar por tráfico, paradas o cambios de destino. Pagas en efectivo al conductor.'}
      </Text>
    </View>
  );
}

/** Estimate for an existing trip, computing its road route from the stored coordinates. */
export function TripFareEstimate({ trip, scope, audience, compact = false }: {
  trip: { id: string; pickup_lat: number | null; pickup_lng: number | null; dropoff_lat: number | null; dropoff_lng: number | null; requested_vehicle_type?: VehicleType | null };
  scope: string;
  audience: Audience;
  compact?: boolean;
}) {
  const points = trip.dropoff_lat != null && trip.dropoff_lng != null ? tripRoutePoints(trip) : null;
  const road = useRoadRoute(`${scope}:fare:${trip.id}`, points?.origin ?? null, points?.destination ?? null);
  if (!points || !road.route) return null;
  return (
    <FareEstimateCard
      distanceMeters={road.route.distanceMeters}
      durationSeconds={road.route.durationSeconds}
      vehicleType={trip.requested_vehicle_type ?? 'sedan'}
      audience={audience}
      compact={compact}
    />
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 14, borderWidth: 1, gap: 6, marginVertical: 8, padding: 14 },
  row: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  title: { fontFamily: 'Jakarta-Bold', fontSize: 16 },
  total: { fontFamily: 'Jakarta-Bold', fontSize: 24 },
  label: { fontFamily: 'Jakarta', fontSize: 14 },
  value: { fontFamily: 'Jakarta-SemiBold', fontSize: 14 },
  note: { fontFamily: 'Jakarta', fontSize: 12, lineHeight: 17 },
  compact: { fontFamily: 'Jakarta-Bold', fontSize: 15, marginTop: 4 },
});
