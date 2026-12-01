import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import BottomSheet, { BottomSheetFooter, BottomSheetScrollView, type BottomSheetFooterProps } from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@workspace/dame-pon-shared/hooks/useColors';

export interface PassengerRideSheetProps {
  children: ReactNode; footer: ReactNode; expanded: boolean;
  onExpandedChange: (expanded: boolean) => void; bottomInset: number;
}

// Reuses the native sheet already installed in this application.
export function PassengerRideSheet({ children, footer, expanded, onExpandedChange, bottomInset }: PassengerRideSheetProps) {
  const colors = useColors(), insets = useSafeAreaInsets();
  const sheet = useRef<BottomSheet>(null);
  const [footerHeight, setFooterHeight] = useState(110);
  useEffect(() => { sheet.current?.snapToIndex(expanded ? 1 : 0); }, [expanded]);
  const handle = useCallback(() => <View style={styles.handle}>
    <View style={[styles.grip, { backgroundColor: colors.mutedForeground }]} />
    <View style={styles.headingRow}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.foreground }]}>Elige un viaje</Text>
      <Pressable testID="ride-sheet-expand" accessibilityRole="button" accessibilityLabel={expanded ? 'Reducir opciones' : 'Expandir opciones'}
        accessibilityState={{ expanded }} onPress={() => onExpandedChange(!expanded)} hitSlop={8}
        style={[styles.expandButton, { backgroundColor: colors.secondary }]}>
        <Text style={[styles.expandText, { color: colors.primary }]}>{expanded ? 'Reducir opciones' : 'Expandir opciones'}</Text>
      </Pressable>
    </View>
  </View>, [colors, expanded, onExpandedChange]);
  const renderFooter = useCallback((props: BottomSheetFooterProps) => <BottomSheetFooter {...props} bottomInset={0}>
    <View testID="ride-confirmation-footer" onLayout={event => setFooterHeight(event.nativeEvent.layout.height)}
      style={[styles.footer, { backgroundColor: colors.background, borderTopColor: colors.border }]}>{footer}</View>
  </BottomSheetFooter>, [colors.background, colors.border, footer]);
  return <View pointerEvents="box-none" testID="ride-options-sheet" style={StyleSheet.absoluteFill}>
    <BottomSheet ref={sheet} index={expanded ? 1 : 0} snapPoints={['42%', '78%']}
      topInset={insets.top + 12} bottomInset={Math.max(0, bottomInset)} enablePanDownToClose={false}
      enableDynamicSizing={false} keyboardBehavior="extend" keyboardBlurBehavior="restore" android_keyboardInputMode="adjustResize"
      handleComponent={handle} footerComponent={renderFooter} onChange={index => onExpandedChange(index > 0)}
      backgroundStyle={{ backgroundColor: colors.background }}>
      <BottomSheetScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, { paddingBottom: footerHeight + 20 }]}>{children}</BottomSheetScrollView>
    </BottomSheet>
  </View>;
}

const styles = StyleSheet.create({
  handle: { minHeight: 82, paddingHorizontal: 18, paddingTop: 10 },
  grip: { alignSelf: 'center', width: 42, height: 4, borderRadius: 8, marginBottom: 12 },
  headingRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { flex: 1, fontFamily: 'Jakarta-Bold', fontSize: 20 },
  expandButton: { borderRadius: 12, minHeight: 36, paddingHorizontal: 10, justifyContent: 'center' },
  expandText: { fontFamily: 'Jakarta-SemiBold', fontSize: 11 },
  content: { paddingHorizontal: 18, gap: 14 },
  footer: { paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, gap: 8 },
});
