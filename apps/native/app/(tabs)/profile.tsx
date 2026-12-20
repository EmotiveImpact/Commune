import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Text } from "../../src/ui/text";
import { useRouter } from "expo-router";
import Constants from "expo-constants";
import { ChevronRight, CircleHelp, LogOut, Pencil, Plus, Settings, Star } from "lucide-react-native";
import { joinAnd, word } from "../../src/lib/format";
import { useConfirm } from "../../src/ui/confirm";
import { payLinkLabel, PAY_PROVIDER_NAME, PAY_PROVIDERS, type PayProvider } from "../../src/lib/payLinks";
import type { Snapshot } from "../../src/lib/types";
import { failure, useApp } from "../../src/state";
import { Body, TopBar } from "../../src/ui/chrome";
import { Avatar, FadeImage, Panel, Row, SectionHead, T } from "../../src/ui/kit";
import { useCovers } from "../../src/ui/faces";
import { PayMark } from "../../src/ui/marks";
import { haptic, Still, PressScale } from "../../src/ui/motion";
import { useToast } from "../../src/ui/toast";
import { useTheme } from "../../src/ui/theme";
import { useSignOut } from "../../src/opening/useSignOut";

/** Bills you added this month and chores waiting on you, from your communes. */
function activity(snapshots: Snapshot[], me: string, today: string) {
  const month = today.slice(0, 7);
  let billsAdded = 0, choresOnYou = 0;
  for (const snapshot of snapshots) {
    for (const expense of snapshot.expenses) {
      if (expense.voidedAt) continue;
      if (expense.paidByUserId === me && (expense.createdAt ?? "").slice(0, 7) === month) billsAdded += 1;
    }
    choresOnYou += (snapshot.operations ?? []).filter((op) => op.kind === "task" && op.status === "open" && op.assigneeId === me).length;
  }
  return { billsAdded, choresOnYou };
}

/**
 * Profile: one card for who you are (face, name, email, your communes and
 * three counts at a glance), then how people pay you, then settings, help
 * and signing out in one short list. Money lives on Settle.
 */
export default function Profile() {
  const { c } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const { user, snapshots, myPayLinks, loadMyPayLinks, setPreferredPayLink, today, needs } = useApp();
  const coverOf = useCovers();
  const signOut = useSignOut();
  const confirm = useConfirm();
  async function askSignOut() {
    if (!(await confirm({ title: "Sign out of Commune on this phone?", message: "Your records stay in Commune. You’ll sign in again to see them.", yes: "Sign out", destructive: true }))) return;
    void signOut();
  }
  const stats = activity(snapshots, user?.id ?? "", today);
  const toPay = needs.filter((need) => need.kind === "share").length;
  const glanceItems = [
    { n: stats.billsAdded, label: stats.billsAdded === 1 ? "bill added\nthis month" : "bills added\nthis month", go: "/expenses" },
    { n: toPay, label: toPay === 1 ? "bill still\nto pay" : "bills still\nto pay", go: "/settle" },
    { n: stats.choresOnYou, label: stats.choresOnYou === 1 ? "chore\non you" : "chores\non you", go: "/tasks" },
  ];
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadMyPayLinks().catch(() => undefined); }, [loadMyPayLinks]);

  const links = myPayLinks ?? [];
  const missing = PAY_PROVIDERS.filter((provider) => !links.some((link) => link.provider === provider)).map((provider) => provider === "bank" ? "bank details" : PAY_PROVIDER_NAME[provider]);

  async function star(provider: PayProvider) {
    const was = links.find((link) => link.preferred)?.provider ?? null;
    const next = was === provider ? null : provider;
    setBusy(true);
    try {
      await setPreferredPayLink(next);
      haptic.success();
      toast(next ? `${PAY_PROVIDER_NAME[next]} is now your favourite. People who owe you see “Pay with ${PAY_PROVIDER_NAME[next]}” first.` : `${PAY_PROVIDER_NAME[provider]} is no longer your favourite.`,
        { label: "Undo", onPress: () => void setPreferredPayLink(was).catch(() => undefined) });
    } catch (cause) {
      toast(failure(cause, "Couldn’t change your favourite. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const icon = (node: React.ReactNode, tone?: string) => <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: tone ?? c.recessed, alignItems: "center", justifyContent: "center" }}>{node}</View>;
  let step = 0;
  const next = () => step++;

  // Who you are, your communes and at a glance, on one card.
  const card = <Still key="card" index={next()} style={{ paddingTop: 4 }}>
    <View style={{ backgroundColor: c.surface, borderRadius: 24, borderWidth: 1, borderColor: c.outline2, overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: 18, paddingBottom: 14 }}>
        <PressScale scaleTo={0.96} accessibilityRole="button" accessibilityLabel="Change your photo" onPress={() => router.push("/edit-profile")}>
          <Avatar name={user?.name ?? "You"} size={72} />
        </PressScale>
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <T kind="title" accessibilityRole="header" lines={1}>{user?.name ?? "You"}</T>
          <T kind="label" muted lines={1}>{user?.email}</T>
        </View>
        <PressScale scaleTo={0.9} accessibilityRole="button" accessibilityLabel="Edit profile" onPress={() => router.push("/edit-profile")} hitSlop={8}
          style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center", alignSelf: "flex-start" }}>
          <Pencil size={15} color={c.ink} />
        </PressScale>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 18, paddingBottom: 16 }}>
        <View style={{ flexDirection: "row" }}>
          {snapshots.slice(0, 3).map((snapshot, index) => <FadeImage key={snapshot.commune.id} source={coverOf(snapshot.commune)} placeholder={c.recessed}
            style={{ width: 30, height: 30, borderRadius: 9, marginLeft: index ? -8 : 0, borderWidth: 2, borderColor: c.surface }} />)}
        </View>
        <T kind="label" muted lines={1} style={{ flex: 1 }}>{snapshots.length > 2 ? `${snapshots[0].commune.name} and ${word(snapshots.length - 1)} more` : joinAnd(snapshots.map((snapshot) => snapshot.commune.name))}</T>
      </View>
      <View style={{ flexDirection: "row", borderTopWidth: 1, borderTopColor: c.outline2 }}>
        {glanceItems.map((item, index) => <PressScale key={item.label} scaleTo={0.97} accessibilityRole="button" accessibilityLabel={`${item.n} ${item.label.replace("\n", " ")}`} onPress={() => router.push(item.go as never)}
          style={({ pressed }) => ({ flex: 1, paddingVertical: 14, paddingHorizontal: 14, gap: 2, backgroundColor: pressed ? c.press : "transparent", borderLeftWidth: index ? 1 : 0, borderLeftColor: c.outline2 })}>
          <Text style={{ fontSize: 22, lineHeight: 26, fontWeight: "600", color: c.ink, fontVariant: ["tabular-nums"] }}>{item.n}</Text>
          <Text style={{ fontSize: 12.5, lineHeight: 17, color: c.ink2 }}>{item.label}</Text>
        </PressScale>)}
      </View>
    </View>
  </Still>;

  const pay = <Still key="pay" index={next()} style={{ gap: 10 }}>
    <SectionHead title="How people pay you" right={<Pressable accessibilityRole="button" onPress={() => router.push("/pay-links")} hitSlop={8}><T kind="label" style={{ fontWeight: "600", textDecorationLine: "underline" }}>Edit</T></Pressable>} />
    <Panel>
      {myPayLinks == null ? <Row first title="Loading…" /> : null}
      {links.map((link, index) => <Row key={link.provider} first={index === 0}
        left={<PayMark provider={link.provider} />}
        title={<View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <T kind="body" style={{ fontSize: 15, fontWeight: "500" }}>{PAY_PROVIDER_NAME[link.provider]}</T>
          {link.preferred ? <View style={{ flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: c.recessed, borderRadius: 10, paddingHorizontal: 7, height: 20 }}>
            <Star size={11} color={c.favouriteEdge} fill={c.favourite} /><Text style={{ fontSize: 11.5, fontWeight: "600", color: c.ink2 }}>Favourite</Text>
          </View> : null}
        </View>}
        meta={<T kind="label" muted lines={1}>{payLinkLabel(link)}</T>}
        right={<PressScale accessibilityRole="button" disabled={busy} accessibilityState={{ selected: !!link.preferred }}
          accessibilityLabel={link.preferred ? `${PAY_PROVIDER_NAME[link.provider]} is your favourite` : `Make ${PAY_PROVIDER_NAME[link.provider]} your favourite`}
          onPress={() => void star(link.provider)} hitSlop={6} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
          <Star size={20} color={link.preferred ? c.favouriteEdge : c.ink2} fill={link.preferred ? c.favourite : "transparent"} strokeWidth={1.7} />
        </PressScale>} />)}
      {missing.length ? <Row first={!links.length && myPayLinks != null} onPress={() => router.push("/pay-links")}
        left={icon(<Plus size={17} color={c.ink} />)} title={`Add ${missing.slice(0, 2).join(" or ")}`} right={<ChevronRight size={17} color={c.ink2} />} /> : null}
    </Panel>
    <T kind="label" muted style={{ paddingHorizontal: 4 }}>People see these when they owe you. Your starred one comes first.</T>
  </Still>;

  // Everything else is one short list; notifications are the bell at the top.
  const more = <Still key="more" index={next()}>
    <Panel>
      <Row first onPress={() => router.push("/account")} left={icon(<Settings size={17} color={c.ink} />)} title="Settings" meta={<T kind="label" muted lines={1}>Face ID, light or dark, notifications</T>} right={<ChevronRight size={17} color={c.ink2} />} />
      <Row onPress={() => router.push("/help")} left={icon(<CircleHelp size={17} color={c.ink} />)} title="Help and feedback" right={<ChevronRight size={17} color={c.ink2} />} />
      <Row onPress={() => void askSignOut()} left={icon(<LogOut size={17} color={c.late} />, c.lateSoft)}
        title={<T kind="body" color={c.late} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>Sign out</T>} />
    </Panel>
  </Still>;

  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <TopBar title="Profile" />
    <Body>
      <View style={{ padding: 16, gap: 24 }}>
        {card}
        {pay}
        {more}
        <T kind="label" muted style={{ textAlign: "center" }}>Commune {Constants.expoConfig?.version ?? ""}</T>
      </View>
    </Body>
  </View>;
}
