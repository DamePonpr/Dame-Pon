import { StyleSheet, Text, View } from 'react-native';

import { useColors } from '../hooks/useColors';
import { useFareEstimate } from '../hooks/useFareEstimate';
import { useRoadRoute } from '../hooks/useRoadRoute';
import { formatUsd, withFixedTotal } from '../lib/fareEstimate';
import { tripRoutePoints } from '../lib/roadRouting';
import type { VehicleType } from '../lib/rideService';

type Audience = 'passenger' | 'driver';

export function FareEstimateCard({ distanceMeters, durationSeconds, vehicleType = 'sedan', audience, compact = false, fixedTotal }: {
  distanceMeters: number | null | undefined;
  durationSeconds: number | null | undefined;
  vehicleType?: VehicleType | null;
  audience: Audience;
  compact?: boolean;
  /** Server-fixed trip price in dollars (fare_final or fare_estimate), when the trip has one. */
  fixedTotal?: number | null;
}) {
  const colors = useColors();
  const routeEstimate = useFareEstimate(distanceMeters, durationSeconds, vehicleType);
  const { loading, error } = routeEstimate;
  const estimate = routeEstimate.estimate && typeof fixedTotal === 'number' && Number.isFinite(fixedTotal)
    ? withFixedTotal(routeEstimate.estimate, Math.round(fixedTotal * 100))
    : routeEstimate.estimate;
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
        <Text style={[styles.title, { color: colors.foreground }]}>Tarifa del viaje</Text>
        <Text testID="fare-estimate-total" style={[styles.total, { color: colors.foreground }]}>{formatUsd(estimate.totalCents)}</Text>
      </View>
      <Text style={[styles.note, { color: colors.mutedForeground }]}>
        {estimate.miles.toFixed(1)} mi · {Math.round(estimate.minutes)} min · {estimate.name}
      </Text>
      {audience === 'driver' ? row('Tú recibes', estimate.driverCents) : null}
      <Text style={[styles.note, { color: colors.mutedForeground }]}>
        {audience === 'driver'
          ? 'Cobra en efectivo al final del viaje. El detalle llega a tu correo.'
          : 'Pagas en efectivo al conductor. Recibirás el resumen del viaje en tu correo.'}
      </Text>
    </View>
  );
}

/** Estimate for an existing trip, computing its road route from the stored coordinates. */
export function TripFareEstimate({ trip, scope, audience, compact = false }: {
  trip: { id: string; pickup_lat: number | null; pickup_lng: number | null; dropoff_lat: number | null; dropoff_lng: number | null; requested_vehicle_type?: VehicleType | null; fare_estimate?: number | null; fare_final?: number | null };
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
      fixedTotal={trip.fare_final ?? trip.fare_estimate ?? null}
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
