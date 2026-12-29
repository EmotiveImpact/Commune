import { useEffect } from "react";
import { AppState } from "react-native";
import { Redirect, Tabs } from "expo-router";
import { Building2, CreditCard, Ellipsis, LayoutGrid, CalendarClock, Wrench } from "lucide-react-native";
import { useIsLandlord } from "../../src/homes";
import { can } from "../../src/lib/operatorLogic";
import { useOperator } from "../../src/operator";
import { useApp } from "../../src/state";
import { JoinTeam, LandlordSignUp, Outside, useLeaveLandlord } from "../../src/landlord/signup";
import { Splash } from "../../src/ui/chrome";
import { Button, T } from "../../src/ui/kit";
import { MenuShell } from "../../src/ui/menu";
import { TabBar, type Tab } from "../../src/ui/tabBar";
import { useTheme } from "../../src/ui/theme";

/** Every landlord tab. Someone who only deals with the money sees fewer, and Billing among them. */
const ALL = ["index", "homes", "repairs", "visits", "billing", "more"] as const;

/**
 * The landlord's side of the app: their homes, in the same shell as the
 * residents' side, reached from the menu. It never loads a commune.
 */
export default function LandlordLayout() {
  const { c } = useTheme();
  const { status } = useApp();
  const { desk, problem, load } = useOperator();
  const { teams, landlord } = useIsLandlord();
  const leave = useLeaveLandlord();
  const ready = status === "ready";
  useEffect(() => { if (ready) void load(); }, [ready, load]);
  // Somebody on the team, or a home, may have changed something while the app was away.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => { if (state === "active") void load(); });
    return () => sub.remove();
  }, [load]);
  if (status === "signed-out" || status === "error") return <Redirect href="/" />;
  if (!ready || landlord === null || !desk) {
    return problem ? <Outside title="For landlords" headline="That didn’t load." body={problem}><Button size="lg" block label="Try again" onPress={() => void load()} /></Outside> : <Splash />;
  }
  const { account, work } = desk;
  if (!account) return teams.length ? <JoinTeam invite={teams[0]} /> : <LandlordSignUp />;
  const { operator, me } = account;
  if (operator.status === "closed") {
    return <Outside title={operator.name} headline={`${operator.name}’s account is closed.`} body={operator.note ?? undefined}>
      <T kind="body">The homes you paid for keep everything in their communes. Write to support@ourcommune.io if you think this is wrong.</T>
      <Button size="lg" block label="Back to Commune" onPress={leave} />
    </Outside>;
  }
  if (operator.status === "refused") {
    return me.role === "owner" ? <LandlordSignUp note={operator.note} name={operator.name} kind={operator.kind} /> : <Outside title={operator.name} headline={`We couldn’t check ${operator.name} yet.`}>
      <T kind="body">An owner needs to send the details again.</T>
      <Button size="lg" block label="Back to Commune" onPress={leave} />
    </Outside>;
  }
  const money = me.role === "billing";
  const tabs: Tab[] = [
    { name: "index", label: "Home", Icon: LayoutGrid },
    { name: "homes", label: "Homes", Icon: Building2 },
    ...(money ? [{ name: "billing", label: "Billing", Icon: CreditCard }] : [
      { name: "repairs", label: "Repairs", Icon: Wrench, waiting: can(me.role, "repairs") ? work?.repairs.filter((repair) => repair.status === "new").length : 0 },
      { name: "visits", label: "Visits", Icon: CalendarClock, waiting: can(me.role, "visits") ? work?.visits.filter((visit) => visit.status === "other").length : 0 },
    ]),
    { name: "more", label: "More", Icon: Ellipsis },
  ];
  return <MenuShell>
    <Tabs tabBar={(props) => <TabBar tabs={tabs} {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: c.canvas }, animation: "none" }}>
      {ALL.map((name) => <Tabs.Screen key={name} name={name} options={{ title: tabs.find((tab) => tab.name === name)?.label }} />)}
    </Tabs>
  </MenuShell>;
}
