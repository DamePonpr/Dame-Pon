import { Redirect } from 'expo-router';
import { ActivityIndicator, Text, View } from 'react-native';
import { PassengerBookingScreen } from '@/components/PassengerBookingScreen';
import { useAuth } from '@workspace/dame-pon-shared/context/AuthContext';
import { RoleMismatchScreen } from '@workspace/dame-pon-shared/components/RoleMismatchScreen';
import { useColors } from '@workspace/dame-pon-shared/hooks/useColors';

export default function BookingRoute() {
  const colors = useColors();
  const auth = useAuth();
  if (auth.isLoading || (auth.user && !auth.profile && !auth.authIssue)) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.primary} />
        <Text style={{ color: colors.mutedForeground, fontFamily: 'Jakarta', fontSize: 14, marginTop: 12 }}>
          Cargando tu perfil…
        </Text>
      </View>
    );
  }
  if (!auth.user || !auth.profile) return <Redirect href="/(auth)/sign-in" />;
  if (auth.profile.role !== 'pasajero') return <RoleMismatchScreen expectedRole="pasajero" />;
  return <PassengerBookingScreen />;
}
