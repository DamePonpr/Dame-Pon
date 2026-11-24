import { StyleSheet, Text, View } from 'react-native';
import { useColors } from '@workspace/dame-pon-shared/hooks/useColors';
import type { PaymentProps } from '@workspace/dame-pon-shared/types/type';

export default function Payment(_props: PaymentProps) {
  const colors = useColors();
  return (
    <View style={styles.container}>
      <Text style={[styles.title, { color: colors.foreground }]}>Pago coordinado fuera de la app</Text>
      <Text style={[styles.description, { color: colors.mutedForeground }]}>
        No hay tarjeta integrada ni se inicia un cobro. El sistema actual tampoco guarda el método por viaje.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 6, paddingVertical: 8 },
  title: { fontFamily: 'Jakarta-SemiBold', fontSize: 14 },
  description: { fontFamily: 'Jakarta', fontSize: 12, lineHeight: 18 },
});
