import { Feather, MaterialCommunityIcons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Image, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppButton } from "@workspace/dame-pon-shared/components/AppButton";
import { BuildStamp } from "@workspace/dame-pon-shared/components/BuildStamp";
import { SettingsModal } from "@workspace/dame-pon-shared/components/SettingsModal";
import { useAuth } from "@workspace/dame-pon-shared/context/AuthContext";
import { useColors } from "@workspace/dame-pon-shared/hooks/useColors";
import { UPCOMING_PASSENGER_PAYMENT_METHODS } from "@workspace/dame-pon-shared/lib/passengerTripPlan";
import { deleteSavedPlace, getReceivedRatingAverage, getSavedPlaces, type SavedPlace } from "@workspace/dame-pon-shared/lib/rideService";
import { useLocationStore } from "@/store";
import { usePassengerBookingDraft } from "@/store/passengerBooking";
import { usePassengerTripPlan } from "@/store/passenger-trip-plan";

type Panel = null | "wallet" | "safety" | "help" | "places";

// "Cuenta", like Uber: name, rating, and quick tiles.
export default function Profile() {
  const colors = useColors();
  const { user, profile, signOut } = useAuth();
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [rating, setRating] = useState<number | null>(null);
  const [places, setPlaces] = useState<SavedPlace[]>([]);
  useEffect(() => {
    if (!user?.id) return;
    void getReceivedRatingAverage(user.id).then(result => setRating(result.data ?? null));
    void getSavedPlaces().then(setPlaces);
  }, [user?.id, panel]);

  const tile = (id: string, icon: keyof typeof Feather.glyphMap, label: string, onPress: () => void) =>
    <Pressable key={id} testID={id} accessibilityRole="button" onPress={onPress} style={[styles.tile, { backgroundColor: colors.secondary }]}>
      <Feather name={icon} size={24} color={colors.foreground} /><Text style={[styles.tileText, { color: colors.foreground }]}>{label}</Text></Pressable>;
  const row = (icon: keyof typeof Feather.glyphMap, title: string, subtitle: string, onPress?: () => void, tint?: string) =>
    <Pressable key={title} onPress={onPress} disabled={!onPress} style={[styles.row, { borderBottomColor: colors.border }]}>
      <Feather name={icon} size={22} color={tint ?? colors.foreground} />
      <View style={{ flex: 1 }}><Text style={[styles.rowTitle, { color: tint ?? colors.foreground }]}>{title}</Text>
        {subtitle ? <Text style={[styles.rowSub, { color: colors.mutedForeground }]}>{subtitle}</Text> : null}</View>
      {onPress ? <Feather name="chevron-right" size={20} color={colors.mutedForeground} /> : null}
    </Pressable>;
  const panels: Record<Exclude<Panel, null>, { title: string; body: React.ReactNode }> = {
    wallet: { title: "Billetera", body: <>
      {row("dollar-sign", "Efectivo", "Le pagas al conductor al terminar el viaje")}
      {UPCOMING_PASSENGER_PAYMENT_METHODS.map(name => row("credit-card", name, "Próximamente"))}
    </> },
    safety: { title: "Seguridad", body: <>
      {row("lock", "PIN en cada viaje", "El viaje solo empieza cuando le das tu PIN de 4 números al conductor")}
      {row("share-2", "Comparte tu viaje", "Durante el viaje, toca Seguridad → Compartir mi viaje")}
      {row("check-circle", "Conductores verificados", "Licencia, seguro, registro y antecedentes revisados por Pa’Hora")}
      {row("alert-triangle", "Llamar al 911", "Solo en emergencias", () => void Linking.openURL("tel:911"), "#DC2626")}
    </> },
    help: { title: "Ayuda", body: <>
      {row("mail", "Escríbenos", "pahorapr@gmail.com", () => void Linking.openURL("mailto:pahorapr@gmail.com?subject=Ayuda%20Pa%E2%80%99Hora"))}
      {row("dollar-sign", "Tarifas", "Precio fijo antes de pedir. Espera: 1:50 min gratis, luego $1 por minuto. Cancelar tarde o no presentarse: $5.")}
      {row("clock", "Solicitudes", "Si nadie acepta en 5 minutos, la solicitud se cancela sola sin cargo.")}
      {row("calendar", "Reservas", "Reserva desde 20 minutos hasta 30 días antes. Cancélala gratis antes de que se asigne conductor.")}
    </> },
    places: { title: "Ubicaciones guardadas", body: places.length ? places.map(place =>
      <View key={place.id} style={[styles.row, { borderBottomColor: colors.border }]}>
        <Feather name={place.kind === "home" ? "home" : place.kind === "work" ? "briefcase" : "star"} size={22} color={colors.foreground} />
        <View style={{ flex: 1 }}><Text style={[styles.rowTitle, { color: colors.foreground }]}>{place.label}</Text>
          <Text numberOfLines={1} style={[styles.rowSub, { color: colors.mutedForeground }]}>{place.address}</Text></View>
        <Pressable accessibilityLabel={`Borrar ${place.label}`} hitSlop={10} onPress={() => void deleteSavedPlace(place.id).then(() => getSavedPlaces().then(setPlaces))}>
          <Feather name="trash-2" size={20} color={colors.mutedForeground} /></Pressable>
      </View>) : <Text style={[styles.rowSub, { color: colors.mutedForeground, paddingVertical: 14 }]}>
        Para guardar Casa, Trabajo o un favorito: en "Planifica tu viaje" toca "Ubicaciones guardadas".</Text> },
  };

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <View style={{ flex: 1, gap: 8 }}>
            <Text style={[styles.name, { color: colors.foreground }]}>{(profile?.full_name ?? "Pasajero").toUpperCase()}</Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={[styles.pill, { backgroundColor: colors.secondary }]}><Feather name="star" size={14} color={colors.foreground} />
                <Text style={[styles.pillText, { color: colors.foreground }]}>{rating != null ? rating.toFixed(1) : "Nuevo"}</Text></View>
              <View style={[styles.pill, { backgroundColor: colors.secondary }]}><MaterialCommunityIcons name="check-decagram" size={15} color="#3B82F6" />
                <Text style={[styles.pillText, { color: colors.foreground }]}>Verificado</Text></View>
            </View>
          </View>
          <View style={[styles.avatar, { backgroundColor: colors.secondary }]}>
            {profile?.avatar_url ? <Image source={{ uri: profile.avatar_url }} style={styles.avatar} />
              : <Text style={[styles.initial, { color: colors.foreground }]}>{(profile?.full_name ?? "P").slice(0, 1).toUpperCase()}</Text>}
          </View>
        </View>
        <View style={styles.grid}>
          {tile("account-help", "life-buoy", "Ayuda", () => setPanel("help"))}
          {tile("account-wallet", "credit-card", "Billetera", () => setPanel("wallet"))}
          {tile("account-safety", "shield", "Seguridad", () => setPanel("safety"))}
          {tile("account-inbox", "message-square", "Mensajes", () => router.push("/(root)/(tabs)/chat"))}
        </View>
        <View style={[styles.card, { backgroundColor: colors.secondary }]}>
          <Text style={[styles.rowTitle, { color: colors.foreground, fontSize: 20 }]}>Pa’Hora Saldo</Text>
          <Text style={[styles.rowTitle, { color: colors.foreground, fontSize: 24 }]}>$0.00</Text>
        </View>
        {row("map-pin", "Ubicaciones guardadas", places.length ? `${places.length} guardada(s)` : "Casa, Trabajo y favoritos", () => setPanel("places"))}
        {row("calendar", "Reservar un viaje", "Programa un viaje para más tarde", () => {
          usePassengerTripPlan.getState().activate(user?.id ?? null);
          router.push("/(root)/(tabs)/home");
        })}
        {row("mail", "Correo", user?.email ?? "")}
        {row("phone", "Teléfono", profile?.phone ?? "No registrado")}
        {row("sliders", "Apariencia", "Claro u oscuro", () => setSettingsVisible(true))}
        <AppButton testID="account-signout" label="Cerrar sesión" variant="secondary" onPress={() => {
          usePassengerBookingDraft.getState().reset();
          useLocationStore.getState().resetLocations();
          usePassengerTripPlan.getState().activate(null);
          void signOut();
        }} />
        <View style={{ marginTop: 14 }}><BuildStamp /></View>
      </ScrollView>
      <SettingsModal visible={settingsVisible} onClose={() => setSettingsVisible(false)} />
      <Modal transparent animationType="slide" visible={!!panel} onRequestClose={() => setPanel(null)}>
        <Pressable style={styles.backdrop} onPress={() => setPanel(null)} />
        <View style={[styles.modal, { backgroundColor: colors.background }]}>
          <Text style={[styles.modalTitle, { color: colors.foreground }]}>{panel ? panels[panel].title : ""}</Text>
          <ScrollView style={{ maxHeight: 460 }}>{panel ? panels[panel].body : null}</ScrollView>
          <AppButton label="Cerrar" variant="secondary" onPress={() => setPanel(null)} />
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 120, paddingHorizontal: 20, gap: 14 },
  header: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 20 },
  name: { fontFamily: "Jakarta-Bold", fontSize: 30 },
  pill: { flexDirection: "row", alignItems: "center", gap: 5, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  pillText: { fontFamily: "Jakarta-SemiBold", fontSize: 15 },
  avatar: { width: 84, height: 84, borderRadius: 42, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  initial: { fontFamily: "Jakarta-Bold", fontSize: 34 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  tile: { width: "47%", flexGrow: 1, flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 16, padding: 18 },
  tileText: { fontFamily: "Jakarta-SemiBold", fontSize: 18 },
  card: { borderRadius: 16, padding: 18, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 16, paddingVertical: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  rowTitle: { fontFamily: "Jakarta-SemiBold", fontSize: 16 },
  rowSub: { fontFamily: "Jakarta", fontSize: 13, lineHeight: 18 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,.55)" },
  modal: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, gap: 10, paddingBottom: 34 },
  modalTitle: { fontFamily: "Jakarta-Bold", fontSize: 22, textAlign: "center" },
});
