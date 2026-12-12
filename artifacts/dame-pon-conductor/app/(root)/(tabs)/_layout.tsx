// Wayride tab bar: Viaje · Actividad · Cuenta, pill behind the active icon.
// Chat stays reachable from the trip card (hidden tab, same route).
import { Feather } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useWayrideTheme } from "@workspace/dame-pon-shared/components/WayrideKit";

function TabIcon({ name, focused }: { name: keyof typeof Feather.glyphMap; focused: boolean }) {
  const t = useWayrideTheme();
  return (
    <View style={{ width: 64, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center",
      backgroundColor: focused ? t.signalSoft : "transparent" }}>
      <Feather name={name} size={20} color={t.foreground} />
    </View>
  );
}

export default function Layout() {
  const insets = useSafeAreaInsets();
  const t = useWayrideTheme();
  const web = Platform.OS === "web";
  const bottomInset = web ? 0 : insets.bottom;
  return (
    <Tabs
      initialRouteName="home"
      screenOptions={{
        tabBarActiveTintColor: t.foreground,
        tabBarInactiveTintColor: t.mutedForeground,
        tabBarShowLabel: true,
        tabBarLabelStyle: { fontFamily: "Jakarta-SemiBold", fontSize: 12, lineHeight: 15, marginTop: 2 },
        tabBarStyle: {
          backgroundColor: t.isDark ? t.card : "#EDF1F5",
          borderTopWidth: 0,
          paddingTop: 8,
          paddingBottom: bottomInset,
          height: (web ? 70 : 64) + bottomInset,
          position: "absolute",
          elevation: 0,
        },
        tabBarItemStyle: { paddingVertical: 0 },
        headerShown: false,
        tabBarHideOnKeyboard: true,
      }}
    >
      <Tabs.Screen name="home" options={{ title: "Conducir", tabBarLabel: "Conducir",
        tabBarIcon: ({ focused }) => <TabIcon name="navigation" focused={focused} /> }} />
      <Tabs.Screen name="rides" options={{ title: "Actividad", tabBarLabel: "Actividad",
        tabBarIcon: ({ focused }) => <TabIcon name="file-text" focused={focused} /> }} />
      <Tabs.Screen name="chat" options={{ title: "Chat", href: null }} />
      <Tabs.Screen name="profile" options={{ title: "Cuenta", tabBarLabel: "Cuenta",
        tabBarIcon: ({ focused }) => <TabIcon name="user" focused={focused} /> }} />
    </Tabs>
  );
}
