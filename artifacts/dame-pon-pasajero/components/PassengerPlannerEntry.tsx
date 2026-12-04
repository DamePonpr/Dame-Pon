import { Redirect, router } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useAuth } from '@workspace/dame-pon-shared/context/AuthContext';
import { isPuertoRicoPoint } from '@workspace/dame-pon-shared/lib/roadRouting';
import { useLocationStore } from '@/store';
import { usePassengerTripPlan } from '@/store/passenger-trip-plan';

// Compatibility entry for existing links. It has no request action.
export function PassengerPlannerEntry() {
  const { user } = useAuth();
  useEffect(() => {
    if (!user) return;
    const plan = usePassengerTripPlan.getState(), scoped = plan.draft.actorId === user.id;
    plan.activate(user.id);
    if (scoped) {
      const legacy = useLocationStore.getState(), current = usePassengerTripPlan.getState().draft;
      if (!current.origin && !current.originQuery && isPuertoRicoPoint(legacy.userLocation)) {
        plan.dispatch(user.id, { type: 'select', field: 'origin', point: legacy.userLocation });
      }
      if (!current.destination && !current.destinationQuery && isPuertoRicoPoint(legacy.destinationLocation)) {
        plan.dispatch(user.id, { type: 'select', field: 'destination', point: legacy.destinationLocation });
      }
    }
    plan.dispatch(user.id, { type: 'stage', stage: usePassengerTripPlan.getState().draft.uncertain ? 'review' : 'plan' });
    router.dismissTo('/(root)/(tabs)/home');
  }, [user?.id]);
  if (!user) return <Redirect href="/(auth)/sign-in" />;
  return <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator /></View>;
}
