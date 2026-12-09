import { Text } from 'react-native';
import { useColors } from '../hooks/useColors';
export function TripFareSummary({trip}:{trip:{fare_estimate?:number|null;fare_final?:number|null}}) {
  const colors=useColors();
  const amount=trip.fare_final??trip.fare_estimate;
  if(typeof amount!=='number'||!Number.isFinite(amount)||amount<0) return null;
  return <Text style={{color:colors.foreground,fontSize:15,fontFamily:'Jakarta-SemiBold',paddingVertical:8}}>
    Tarifa del viaje: {new Intl.NumberFormat('es-PR',{style:'currency',currency:'USD'}).format(amount)}
    <Text style={{color:colors.mutedForeground,fontSize:12,fontFamily:'Jakarta'}}>{'\n'}Precio fijo · se paga en efectivo.</Text>
  </Text>;
}
