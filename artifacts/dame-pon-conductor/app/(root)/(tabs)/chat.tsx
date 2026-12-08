import TripChatScreen from "@workspace/dame-pon-shared/components/TripChatScreen";
import { useAuth } from "@workspace/dame-pon-shared/context/AuthContext";

export default function Chat() {
  const { session } = useAuth();
  return <TripChatScreen userId={session?.user.id} role="conductor" />;
}
