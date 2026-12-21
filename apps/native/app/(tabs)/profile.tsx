import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Text } from "../../src/ui/text";
import { useRouter } from "expo-router";
import Constants from "expo-constants";
import { ChevronRight, CircleHelp, LogOut, Plus, Settings, Star } from "lucide-react-native";
import { firstName, joinAnd, word } from "../../src/lib/format";
import { useConfirm } from "../../src/ui/confirm";
import { payLinkLabel, PAY_PROVIDER_NAME, PAY_PROVIDERS, type PayProvider } from "../../src/lib/payLinks";
import type { Snapshot } from "../../src/lib/types";
import { failure, useApp } from "../../src/state";
import { Body, TopBar } from "../../src/ui/chrome";
import { Avatar, Panel, Row, SectionHead, T } from "../../src/ui/kit";
import { PayMark } from "../../src/ui/marks";
import { haptic, Still, PressScale } from "../../src/ui/motion";
import { useToast } from "../../src/ui/toast";
import { useTheme } from "../../src/ui/theme";
import { useSignOut } from "../../src/opening/useSignOut";

/**
 * Your record across every commune: what you have done for the house, never
 * what you owe now (Home and Settle say that). Bills you paid for, bills
 * you paid back in full, and each time you ticked off a chore (a repeating
 * chore counts every time).
 */
function record(snapshots: Snapshot[], me: string) {
  let billsAdded = 0, paidBack = 0, choresDone = 0;
  for (const snapshot of snapshots) {
    for (const expense of snapshot.expenses) {
      if (expense.voidedAt) continue;
      if (expense.paidByUserId === me) billsAdded += 1;
      else if (expense.shares.some((share) => share.userId === me && share.amountMinor > 0 && share.settledMinor >= share.amountMinor)) paidBack += 1;
    }
    for (const event of snapshot.activityEvents ?? []) {
      if (event.kind !== "operations" || event.actorId !== me) continue;
      if (/completed/i.test(event.description)) choresDone += 1;
      else if (/completion undone/i.test(event.description)) choresDone -= 1;
    }
  }
  return { billsAdded, paidBack, choresDone: Math.max(0, choresDone) };
}

/** "Jean Phil, Mei and Theo", or "Jean Phil, Mei and ten others" past three. */
function withWhom(snapshots: Snapshot[], me: string) {
  const names = [...new Map(snapshots.flatMap((snapshot) => snapshot.members
    .filter((member) => member.active !== false && member.userId !== me)
    .map((member) => [member.userId, firstName(member.name)] as const))).values()];
  if (!names.length) return "Just you so far";
  return `With ${names.length <= 3 ? joinAnd(names) : `${names.slice(0, 2).join(", ")} and ${word(names.length - 2)} others`}`;
}

/**
 * Profile: one card about you (your photo, name, who you live with and your
 * record as chips), then how people pay you, then settings, help and
 * signing out in one short list. Money lives on Settle; communes on Hub.
 */
export default function Profile() {
  const { c } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const { user, snapshots, myPayLinks, loadMyPayLinks, setPreferredPayLink } = useApp();
  const signOut = useSignOut();
  const confirm = useConfirm();
  async function askSignOut() {
    if (!(await confirm({ title: "Sign out of Commune on this phone?", message: "Your records stay in Commune. You’ll sign in again to see them.", yes: "Sign out", destructive: true }))) return;
    void signOut();
  }
  const me = user?.id ?? "";
  const mine = record(snapshots, me);
  // A number still at nought stays hidden, so nobody sees a row of noughts.
  const chips = [
    { n: mine.billsAdded, label: mine.billsAdded === 1 ? "bill added" : "bills added", go: "/expenses" },
    { n: mine.paidBack, label: "paid back", go: "/settle" },
    { n: mine.choresDone, label: mine.choresDone === 1 ? "chore done" : "chores done", go: "/tasks" },
  ].filter((chip) => chip.n > 0);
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

  // About you: your photo, name, who you live with and your record. Edit
  // profile (top corner, or tap the photo) changes the photo and name.
  const card = <Still key="card" index={next()} style={{ paddingTop: 4 }}>
    <View style={{ backgroundColor: c.surface, borderRadius: 24, borderWidth: 1, borderColor: c.outline2, paddingHorizontal: 14, paddingTop: 22, paddingBottom: 18, alignItems: "center", gap: 14 }}>
      <PressScale scaleTo={0.96} accessibilityRole="button" accessibilityLabel="Edit your photo and name" onPress={() => router.push("/edit-profile")}>
        <Avatar name={user?.name ?? "You"} size={88} />
      </PressScale>
      <PressScale scaleTo={0.94} accessibilityRole="button" accessibilityLabel="Edit profile" onPress={() => router.push("/edit-profile")} hitSlop={8}
        style={{ position: "absolute", top: 14, right: 14, height: 30, paddingHorizontal: 12, borderRadius: 15, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}>
        <Text style={{ fontSize: 13, fontWeight: "600", color: c.ink }}>Edit profile</Text>
      </PressScale>
      <View style={{ alignItems: "center", gap: 4, alignSelf: "stretch" }}>
        <T kind="title" accessibilityRole="header" lines={1}>{user?.name ?? "You"}</T>
        <T kind="body" muted lines={2} style={{ textAlign: "center" }}>{withWhom(snapshots, me)}</T>
      </View>
      {chips.length ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "center" }}>
        {chips.map((chip) => <PressScale key={chip.go} scaleTo={0.96} accessibilityRole="button" accessibilityLabel={`${chip.n} ${chip.label}`} onPress={() => router.push(chip.go as never)} hitSlop={{ top: 5, bottom: 5 }}
          style={{ height: 34, paddingHorizontal: 11, borderRadius: 17, flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: c.recessed }}>
          <Text style={{ fontSize: 13, fontWeight: "700", color: c.ink, fontVariant: ["tabular-nums"] }}>{chip.n}</Text>
          <Text style={{ fontSize: 13, fontWeight: "500", color: c.ink2 }}>{chip.label}</Text>
        </PressScale>)}
      </View> : null}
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
