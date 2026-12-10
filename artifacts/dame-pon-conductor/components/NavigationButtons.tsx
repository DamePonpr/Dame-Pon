import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@workspace/dame-pon-shared/hooks/useColors';
import { navigationUrls } from '../lib/navigationLinks';

type Point = { latitude: number | null | undefined; longitude: number | null | undefined };

/** "Navegar con Waze / Google Maps" to the pickup (before starting) or the destination. */
export function NavigationButtons({ target, label }: { target: Point; label: string }) {
  const colors = useColors();
  const { latitude, longitude } = target;
  if (typeof latitude !== 'number' || typeof longitude !== 'number'
    || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const urls = navigationUrls({ latitude, longitude });
  const open = (url: string) => { void Linking.openURL(url).catch(() => undefined); };
  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: colors.mutedForeground }]}>{label}</Text>
      <View style={styles.row}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Abrir Waze: ${label}`} onPress={() => open(urls.waze)}
          style={[styles.button, { backgroundColor: colors.primary }]}>
          <Feather name="navigation" size={16} color={colors.primaryForeground} />
          <Text style={[styles.text, { color: colors.primaryForeground }]}>Waze</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`Abrir Google Maps: ${label}`} onPress={() => open(urls.google)}
          style={[styles.button, { backgroundColor: colors.secondary, borderColor: colors.border, borderWidth: 1 }]}>
          <Feather name="map" size={16} color={colors.foreground} />
          <Text style={[styles.text, { color: colors.foreground }]}>Google Maps</Text>
        </Pressable>
      </View>
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>
        Tu ubicación se sigue compartiendo mientras navegas. Vuelve a Pa’Hora para marcar “Llegué”, iniciar o completar.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8, marginTop: 10 },
  label: { fontSize: 12, fontFamily: 'Jakarta-SemiBold', letterSpacing: 1, textTransform: 'uppercase' },
  row: { flexDirection: 'row', gap: 10 },
  button: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, paddingVertical: 12 },
  text: { fontSize: 15, fontFamily: 'Jakarta-SemiBold' },
  hint: { fontSize: 12, lineHeight: 16, fontFamily: 'Jakarta' },
});
