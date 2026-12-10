import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { AppButton } from '@workspace/dame-pon-shared/components/AppButton';
import { formatUsd } from '@workspace/dame-pon-shared/lib/fareEstimate';
import { CANCEL_FEE_CENTS, formatClock, noShowSecondsLeft } from '@workspace/dame-pon-shared/lib/waitFee';

/** After "Llegué" + 5 min, the driver can report a no-show; the passenger pays the fee on their next trip. */
export function NoShowButton({ arrivedAt, onReport, loading, style }: {
  arrivedAt: string | null | undefined; onReport: () => void; loading: boolean; style?: object;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = noShowSecondsLeft(arrivedAt, now);
  const confirm = () => Alert.alert(
    'El pasajero no se presentó',
    `Se cancelará el viaje y al pasajero se le cobrarán ${formatUsd(CANCEL_FEE_CENTS)} en su próximo viaje (70 % para ti).`,
    [{ text: 'Seguir esperando', style: 'cancel' }, { text: 'Reportar', style: 'destructive', onPress: onReport }],
  );
  return (
    <AppButton
      label={left > 0 ? `No se presentó (en ${formatClock(left)})` : 'El pasajero no se presentó'}
      variant="secondary" disabled={left > 0} loading={loading} onPress={confirm} style={style}
    />
  );
}
