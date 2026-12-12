// Building blocks of the Wayride layout, in Pa'Hora's navy-and-white colors:
// slim brand header, live-dot status pills, white cards on a soft canvas,
// the vertical pickup → drop-off connector and the stat row.
import { Feather } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useColors } from '../hooks/useColors';
import { BrandLogo } from './BrandLogo';

export function useWayrideTheme() {
  const colors = useColors();
  return {
    ...colors,
    canvas: colors.isDark ? '#06101C' : '#F4F6F9',
    surface: colors.card,
    signal: colors.isDark ? '#FFFFFF' : '#081321',
    signalSoft: colors.isDark ? '#17304D' : '#E6ECF2',
    signalText: colors.isDark ? '#081321' : '#FFFFFF',
    warn: '#C2410C',
    warnSoft: '#FFF1E6',
    good: '#15803D',
    goodSoft: '#E8F6EE',
  };
}

export function BrandHeader({ initial, onAvatar, right }: { initial?: string; onAvatar?: () => void; right?: ReactNode }) {
  const t = useWayrideTheme();
  return <View style={[s.header, { backgroundColor: t.surface, borderBottomColor: t.border }]}>
    <View style={s.brand}>
      <BrandLogo size={34} />
      <Text style={[s.wordmark, { color: t.foreground }]}>Pa’Hora</Text>
    </View>
    {right}
    {onAvatar ? <Pressable testID="brand-avatar" accessibilityRole="button" accessibilityLabel="Tu cuenta" onPress={onAvatar} style={s.avatarWrap} hitSlop={8}>
      <View style={[s.avatar, { backgroundColor: t.signalSoft }]}>
        {initial ? <Text style={[s.avatarText, { color: t.foreground }]}>{initial.slice(0, 1).toUpperCase()}</Text>
          : <Feather name="user" size={18} color={t.foreground} />}
      </View>
      <Feather name="chevron-down" size={16} color={t.mutedForeground} />
    </Pressable> : null}
  </View>;
}

export function StatusPill({ label, tone = 'signal', testID }: { label: string; tone?: 'signal' | 'warn' | 'good' | 'muted'; testID?: string }) {
  const t = useWayrideTheme();
  const bg = tone === 'warn' ? t.warnSoft : tone === 'good' ? t.goodSoft : tone === 'muted' ? t.secondary : t.signalSoft;
  const fg = tone === 'warn' ? t.warn : tone === 'good' ? t.good : tone === 'muted' ? t.mutedForeground : t.foreground;
  return <View testID={testID} style={[s.pill, { backgroundColor: bg }]}>
    <View style={[s.dot, { backgroundColor: fg }]} />
    <Text style={[s.pillText, { color: fg }]}>{label}</Text>
  </View>;
}

export function WCard({ children, style, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const t = useWayrideTheme();
  return <View testID={testID} style={[s.card, { backgroundColor: t.surface, borderColor: t.border }, style]}>{children}</View>;
}

export function Eyebrow({ children }: { children: string }) {
  const t = useWayrideTheme();
  return <View style={s.eyebrowRow}>
    <View style={[s.dot, { backgroundColor: t.signal }]} />
    <Text style={[s.eyebrow, { color: t.mutedForeground }]}>{children.toUpperCase()}</Text>
  </View>;
}

export function StopConnector({ pickup, dropoff, pickupLabel = 'Recogida', dropoffLabel = 'Destino', compact }: {
  pickup: string; dropoff: string; pickupLabel?: string | null; dropoffLabel?: string | null; compact?: boolean;
}) {
  const t = useWayrideTheme();
  return <View style={{ gap: 0 }}>
    <View style={s.stopRow}>
      <View style={s.stopRail}><View style={[s.ring, { borderColor: t.signal }]} /><View style={[s.rail, { backgroundColor: t.border }]} /></View>
      <View style={[s.stopText, compact && { paddingBottom: 10 }]}>
        {pickupLabel ? <Text style={[s.stopLabel, { color: t.mutedForeground }]}>{pickupLabel}</Text> : null}
        <Text numberOfLines={2} style={[s.stopValue, { color: t.foreground }]}>{pickup}</Text>
      </View>
    </View>
    <View style={s.stopRow}>
      <View style={s.stopRail}><View style={[s.square, { backgroundColor: t.signal }]} /></View>
      <View style={s.stopText}>
        {dropoffLabel ? <Text style={[s.stopLabel, { color: t.mutedForeground }]}>{dropoffLabel}</Text> : null}
        <Text numberOfLines={2} style={[s.stopValue, { color: t.foreground }]}>{dropoff}</Text>
      </View>
    </View>
  </View>;
}

export function StatRow({ items }: { items: Array<[string, string]> }) {
  const t = useWayrideTheme();
  return <View style={s.stats}>
    {items.map(([label, value]) => <View key={label} style={{ flex: 1 }}>
      <Text style={[s.statLabel, { color: t.mutedForeground }]}>{label.toUpperCase()}</Text>
      <Text style={[s.statValue, { color: t.foreground }]}>{value}</Text>
    </View>)}
  </View>;
}

export function WButton({ label, onPress, icon, variant = 'primary', disabled, loading, testID, style }: {
  label: string; onPress: () => void; icon?: keyof typeof Feather.glyphMap; variant?: 'primary' | 'outline' | 'link' | 'danger';
  disabled?: boolean; loading?: boolean; testID?: string; style?: StyleProp<ViewStyle>;
}) {
  const t = useWayrideTheme();
  const off = disabled || loading;
  const bg = variant === 'primary' ? t.signal : variant === 'danger' ? '#B42335' : variant === 'outline' ? t.surface : 'transparent';
  const fg = variant === 'primary' ? t.signalText : variant === 'danger' ? '#FFFFFF' : t.foreground;
  return <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ disabled: !!off, busy: !!loading }} disabled={off} onPress={onPress}
    style={({ pressed }) => [variant === 'link' ? s.link : s.button, variant === 'outline' && { borderWidth: 1, borderColor: t.border },
      { backgroundColor: bg, opacity: off ? .55 : pressed ? .85 : 1 }, style]}>
    {icon ? <Feather name={icon} size={18} color={fg} /> : null}
    <Text style={[variant === 'link' ? s.linkText : s.buttonText, { color: variant === 'link' ? t.foreground : fg }]}>{loading ? 'Un momento…' : label}</Text>
  </Pressable>;
}

const s = StyleSheet.create({
  header: { height: 60, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  wordmark: { fontFamily: 'Jakarta-Bold', fontSize: 22, letterSpacing: -0.4 },
  avatarWrap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: 'Jakarta-Bold', fontSize: 14 },
  pill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontFamily: 'Jakarta-SemiBold', fontSize: 12 },
  card: { borderRadius: 18, borderWidth: 1, padding: 20, gap: 12 },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  eyebrow: { fontFamily: 'Jakarta-SemiBold', fontSize: 11, letterSpacing: 1.1 },
  stopRow: { flexDirection: 'row', gap: 12 },
  stopRail: { width: 14, alignItems: 'center', paddingTop: 4 },
  ring: { width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  square: { width: 9, height: 9, borderRadius: 2, marginTop: 2 },
  rail: { width: 1, flex: 1, marginTop: 4 },
  stopText: { flex: 1, paddingBottom: 14 },
  stopLabel: { fontFamily: 'Jakarta', fontSize: 12 },
  stopValue: { fontFamily: 'Jakarta-Medium', fontSize: 15, marginTop: 2 },
  stats: { flexDirection: 'row', gap: 12 },
  statLabel: { fontFamily: 'Jakarta-SemiBold', fontSize: 10, letterSpacing: 0.9 },
  statValue: { fontFamily: 'Jakarta-SemiBold', fontSize: 17, marginTop: 6 },
  button: { minHeight: 50, borderRadius: 14, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  buttonText: { fontFamily: 'Jakarta-Bold', fontSize: 16 },
  link: { paddingVertical: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  linkText: { fontFamily: 'Jakarta-SemiBold', fontSize: 15 },
});
