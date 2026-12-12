import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { RideCard } from "@workspace/dame-pon-shared/components/RideCard";
import CustomButton from "@workspace/dame-pon-shared/components/CustomButton";
import { useAuth } from "@workspace/dame-pon-shared/context/AuthContext";
import { getDriverEarnings, getTripHistory, type DriverEarnings, type TripHistoryItem } from "@workspace/dame-pon-shared/lib/rideService";
import { formatUsd } from "@workspace/dame-pon-shared/lib/fareEstimate";
import { useColors } from "@workspace/dame-pon-shared/hooks/useColors";

export default function Rides() {
  const colors = useColors();
  const { user, profile } = useAuth();
  const [rides, setRides] = useState<TripHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [earnings, setEarnings] = useState<DriverEarnings | null>(null);

  const load = useCallback(async () => {
    if (!user || !profile) return;
    setLoading(true);
    void getDriverEarnings().then(setEarnings);
    const result = await getTripHistory(user.id, profile.role);
    setLoading(false);
    if (result.error) setError(result.error);
    else setRides(result.data ?? []);
  }, [profile, user]);

  useEffect(() => { void load(); }, [load]);

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <FlatList
        data={rides}
        renderItem={({ item }) => <RideCard item={item} />}
        keyExtractor={(item) => item.trip.id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={<View>
          <Text style={[styles.heading, { color: colors.foreground }]}>Ganancias</Text>
          <View style={styles.cards}>
            {([["Hoy", earnings?.todayCents, earnings?.todayTrips], ["Esta semana", earnings?.weekCents, earnings?.weekTrips]] as const).map(([label, cents, trips]) =>
              <View key={label} testID={`earnings-${label}`} style={[styles.card, { backgroundColor: colors.secondary }]}>
                <Text style={[styles.cardLabel, { color: colors.mutedForeground }]}>{label}</Text>
                <Text style={[styles.cardValue, { color: colors.foreground }]}>{formatUsd(cents ?? 0)}</Text>
                <Text style={[styles.cardLabel, { color: colors.mutedForeground }]}>{trips ?? 0} viaje(s)</Text>
              </View>)}
          </View>
          <Text style={[styles.note, { color: colors.mutedForeground }]}>Es tu parte (70 % más la espera). Los viajes en efectivo ya los cobraste al pasajero.</Text>
          <Text style={[styles.sub, { color: colors.foreground }]}>Tus viajes</Text>
        </View>}
        ListEmptyComponent={
          <View style={styles.empty}>
            {loading ? <ActivityIndicator color={colors.primary} /> : <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>{error || "Todavía no tienes viajes completados."}</Text>}
            {error ? <CustomButton title="Intentar de nuevo" onPress={() => void load()} style={styles.retry} /> : null}
          </View>
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  list: { paddingBottom: 120, paddingHorizontal: 20 },
  heading: { fontFamily: "Jakarta-Bold", fontSize: 28, marginBottom: 16, marginTop: 20 },
  cards: { flexDirection: "row", gap: 12 },
  card: { flex: 1, borderRadius: 16, padding: 16, gap: 4 },
  cardLabel: { fontFamily: "Jakarta", fontSize: 13 },
  cardValue: { fontFamily: "Jakarta-Bold", fontSize: 26 },
  note: { fontFamily: "Jakarta", fontSize: 12, marginTop: 10 },
  sub: { fontFamily: "Jakarta-Bold", fontSize: 20, marginTop: 22, marginBottom: 12 },
  empty: { alignItems: "center", justifyContent: "center", paddingVertical: 80 },
  emptyText: { fontFamily: "Jakarta", fontSize: 15, textAlign: "center" },
  retry: { marginTop: 20 },
});