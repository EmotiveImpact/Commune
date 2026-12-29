import { useEffect } from "react";
import { Redirect, Tabs } from "expo-router";
import { View } from "react-native";
import { ArrowRightLeft, House, LayoutGrid, ReceiptText } from "lucide-react-native";
import { useApp } from "../../src/state";
import { useLandlordFirst } from "../../src/operator";
import { launchTo } from "../../src/opening/engine";
import { useOpening } from "../../src/opening/store";
import { Splash } from "../../src/ui/chrome";
import { Button, T } from "../../src/ui/kit";
import { MenuShell } from "../../src/ui/menu";
import { TabBar, type Tab } from "../../src/ui/tabBar";
import { useTheme } from "../../src/ui/theme";

const TABS: Tab[] = [
  { name: "index", label: "Home", Icon: LayoutGrid },
  { name: "hub", label: "Hub", Icon: House },
  { name: "expenses", label: "Expenses", Icon: ReceiptText },
  { name: "settle", label: "Settle", Icon: ArrowRightLeft },
  { name: "profile", label: "Profile" },
];

export default function TabsLayout() {
  const { c } = useTheme();
  const { status, error, refresh } = useApp();
  const opening = useOpening();
  useLandlordFirst();
  const { backend, user } = useApp();
  const go = launchTo({ mode: backend.mode, status, openingLoaded: opening.loaded, openingDone: opening.done, named: !!user?.name.trim() });
  // Signed in from before (put back on the phone, or closed halfway through setting up): the opening is behind them. Not while signing out, which asks for the opening again.
  const { save } = opening;
  const settled = opening.loaded && !opening.done && !opening.signedOut && backend.mode === "server" && go === "stay" && status === "ready";
  useEffect(() => { if (settled) save({ done: true, signedOut: false }); }, [settled, save]);
  if (go === "opening") return <Redirect href="/opening" />;
  if (go === "welcome-back") return <Redirect href="/opening?at=signin" />;
  if (go === "sample-sign-in") return <Redirect href="/sign-in" />;
  if (status === "starting" || status === "loading" || !opening.loaded) {
    return <Splash />;
  }
  if (status === "error") {
    return <View style={{ flex: 1, backgroundColor: c.canvas, padding: 24, justifyContent: "center", gap: 12 }}>
      <T kind="title">Commune didn’t load</T>
      <T kind="body" muted>{error}</T>
      <Button label="Try again" onPress={() => void refresh()} />
    </View>;
  }
  return <MenuShell>
    <Tabs tabBar={(props) => <TabBar tabs={TABS} {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: c.canvas }, animation: "none" }}>
      {TABS.map((tab) => <Tabs.Screen key={tab.name} name={tab.name} options={{ title: tab.label }} />)}
    </Tabs>
  </MenuShell>;
}
