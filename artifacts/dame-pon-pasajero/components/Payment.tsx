import type { PaymentProps } from '@workspace/dame-pon-shared/types/type';
import { PassengerPlannerEntry } from './PassengerPlannerEntry';

// Preserved import contract; payment and confirmation belong to the planner.
export default function Payment(_props: PaymentProps) {
  return <PassengerPlannerEntry />;
}
