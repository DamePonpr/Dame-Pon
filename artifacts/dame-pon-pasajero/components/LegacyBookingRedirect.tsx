import { useEffect } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useColors } from '@workspace/dame-pon-shared/hooks/useColors';
import { useLocationStore } from '@/store';
import { usePassengerBookingDraft } from '@/store/passengerBooking';

export function LegacyBookingRedirect() {
  const colors = useColors();
  const oldOrigin = useLocationStore((state) => state.userLocation);
  const oldDestination = useLocationStore((state) => state.destinationLocation);

  useEffect(() => {
    const draft = usePassengerBookingDraft.getState();
    if (oldOrigin) draft.setOrigin(oldOrigin);
    if (oldDestination) draft.setDestination(oldDestination);
    draft.setStage('plan');
    router.replace('/(root)/booking');
  }, [oldOrigin, oldDestination]);

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background, gap: 10 }}>
      <ActivityIndicator color={colors.primary} />
      <Text style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 13 }}>
        Abriendo la reserva de Dame Pon…
      </Text>
    </View>
  );
}
