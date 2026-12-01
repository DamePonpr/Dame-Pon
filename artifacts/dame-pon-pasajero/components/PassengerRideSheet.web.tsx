import { useMemo, type ReactNode } from 'react';
import { PanResponder, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@workspace/dame-pon-shared/hooks/useColors';

export interface PassengerRideSheetProps {
  children: ReactNode; footer: ReactNode; expanded: boolean;
  onExpandedChange: (expanded: boolean) => void; bottomInset: number;
}

export function PassengerRideSheet({ children, footer, expanded, onExpandedChange, bottomInset }: PassengerRideSheetProps) {
  const colors = useColors(), insets = useSafeAreaInsets(), { height } = useWindowDimensions();
  const available = Math.max(200, height - bottomInset - insets.top - 16);
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dy) > 10 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
    onPanResponderRelease: (_, gesture) => { if (Math.abs(gesture.dy) > 25) onExpandedChange(gesture.dy < 0); },
  }), [onExpandedChange]);
  return <View testID="ride-options-sheet" style={[styles.sheet, { bottom: bottomInset,
    height: expanded ? available * .78 : Math.max(240, available * .42),
    backgroundColor: colors.background, borderColor: colors.border }]}>
    <View {...pan.panHandlers} style={styles.handle}>
      <View style={[styles.grip, { backgroundColor: colors.mutedForeground }]} />
      <View style={styles.headingRow}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.foreground }]}>Elige un viaje</Text>
        <Pressable testID="ride-sheet-expand" accessibilityRole="button" accessibilityLabel={expanded ? 'Reducir opciones' : 'Expandir opciones'}
          accessibilityState={{ expanded }} onPress={() => onExpandedChange(!expanded)} style={[styles.expandButton, { backgroundColor: colors.secondary }]}>
          <Text style={[styles.expandText, { color: colors.primary }]}>{expanded ? 'Reducir opciones' : 'Expandir opciones'}</Text>
        </Pressable>
      </View>
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={styles.content}>{children}</ScrollView>
    <View testID="ride-confirmation-footer" style={[styles.footer, { borderTopColor: colors.border }]}>{footer}</View>
  </View>;
}

const styles = StyleSheet.create({
  sheet: { position: 'absolute', left: 0, right: 0, borderWidth: 1, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden' },
  handle: { minHeight: 82, paddingHorizontal: 18, paddingTop: 10 },
  grip: { alignSelf: 'center', width: 42, height: 4, borderRadius: 8, marginBottom: 12 },
  headingRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { flex: 1, fontFamily: 'Jakarta-Bold', fontSize: 20 },
  expandButton: { borderRadius: 12, minHeight: 36, paddingHorizontal: 10, justifyContent: 'center' },
  expandText: { fontFamily: 'Jakarta-SemiBold', fontSize: 11 },
  content: { paddingHorizontal: 18, paddingBottom: 18, gap: 14 },
  footer: { paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, gap: 8 },
});
