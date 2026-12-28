import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Stack, useRouter } from "expo-router";
import { BellOff, CreditCard, KeyRound, Settings } from "lucide-react-native";
import { memberName } from "../src/lib/derive";
import { feedTime, firstName, money } from "../src/lib/format";
import type { Notification, Snapshot } from "../src/lib/types";
import { useApp } from "../src/state";
import { Body, Pad } from "../src/ui/chrome";
import { Avatar, Button, Empty, Kicker, Panel, Row, State, T } from "../src/ui/kit";
import { DeclinedInvites, JoinWaitingCard, MyInviteCards } from "../src/ui/joins";
import { PressScale } from "../src/ui/motion";
import { HomeInviteNote } from "../src/ui/homeInvite";
import { useHomeInvites } from "../src/homes";
import { useTheme } from "../src/ui/theme";
import { FEATURES } from "../src/lib/features";

type PlanKind = "trial-ending" | "commune-pausing";
/** From the landlord who pays for the commune. */
type HomeKind = Extract<Notification["kind"], `home-${string}`>;
type PersonKind = Exclude<Notification["kind"], PlanKind | HomeKind>;

const WORDS: Record<PersonKind, (name: string, amount: string, title: string) => string> = {
  "nudge": (name, amount, title) => `${name} nudged you about ${title}${amount ? `, ${amount}` : ""}.`,
  "chase": (name, amount, title) => `${name} reminded you about your pledge to ${title}${amount ? `, ${amount}` : ""}.`,
  "payment-reported": (name, amount, title) => `${name} says they’ve paid you ${amount} for ${title}.`,
  "payment-confirmed": (name, amount, title) => `${name} confirmed your ${amount} for ${title}.`,
  "payment-declined": (name, _amount, title) => `${name} hasn’t received your payment for ${title} yet.`,
  "receipt-reversed": (name, amount, title) => `${name} reversed a ${amount} payment on ${title}.`,
  "expense-corrected": (name, _amount, title) => `${name} corrected ${title}.`,
  "expense-voided": (name, _amount, title) => `${name} voided ${title}.`,
};

/** What happened, in a few words under the bill's name, so the button fits on the right. */
const SHORT: Record<PersonKind, (name: string, amount: string) => string> = {
  "nudge": (name) => `${name} nudged you`,
  "chase": (name) => `${name} reminded you`,
  "payment-reported": (name, amount) => `Sent by ${name}${amount ? ` · ${amount}` : ""}`,
  "payment-confirmed": (name, amount) => `${name} confirmed your ${amount}`,
  "payment-declined": (name) => `${name} hasn’t received it yet`,
  "receipt-reversed": (name, amount) => `${name} reversed ${amount}`,
  "expense-corrected": (name) => `${name} corrected it`,
  "expense-voided": (name) => `${name} voided it`,
};

/** A notice about your own plan rather than something another person did. */
const aboutPlan = (kind: Notification["kind"]): kind is PlanKind => kind === "trial-ending" || kind === "commune-pausing";

const aboutHome = (kind: Notification["kind"]): kind is HomeKind => kind.startsWith("home-");
/** Not something another person here did: its title and detail say it all. */
const byItself = (kind: Notification["kind"]): kind is PlanKind | HomeKind => aboutPlan(kind) || aboutHome(kind);

type Item = { snapshot: Snapshot; item: Notification };

/**
 * Notifications: what needs you first, then today and earlier. Each one has
 * the thing you'd do next on it. The gear opens notification settings.
 */
export default function Notifications() {
  const { c } = useTheme();
  const router = useRouter();
  const { setCurrent, snapshots, today, waiting, markAllRead, joinWaiting, myInvites, declinedInvites } = useApp();
  const homeInvites = useHomeInvites().invites?.length ?? 0;
  // What was new when the page opened keeps its dot until you leave.
  const [fresh] = useState(() => new Set(snapshots.flatMap((snapshot) => snapshot.notifications.filter((item) => !item.readAt).map((item) => item.id))));
  // Seeing the list counts as reading it.
  const marked = useRef(false);
  useEffect(() => {
    if (marked.current) return;
    marked.current = true;
    markAllRead().catch(() => undefined);
  }, [markAllRead]);
  // A fund's "chase" waits while Funds is switched off.
  const items: Item[] = snapshots.flatMap((snapshot) => snapshot.notifications.filter((item) => FEATURES.funds || item.kind !== "chase").map((item) => ({ snapshot, item })))
    .sort((a, b) => b.item.createdAt.localeCompare(a.item.createdAt));
  const todays = items.filter(({ item }) => item.createdAt.slice(0, 10) >= today);
  const earlier = items.filter(({ item }) => item.createdAt.slice(0, 10) < today);
  const toConfirm = waiting.flatMap((entry) => entry.debtors.filter((debtor) => debtor.pending).map((debtor) => ({ entry, debtor })));
  const gear = () => <PressScale scaleTo={0.9} accessibilityRole="button" accessibilityLabel="Notification settings" hitSlop={6}
    onPress={() => router.push("/notification-settings")}
    style={({ pressed }) => ({ width: 46, height: 46, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.6 : 1 })}>
    <Settings size={21} color={c.onFrame} strokeWidth={1.8} />
  </PressScale>;

  const openHome = (snapshot: Snapshot) => { setCurrent(snapshot.commune.id); router.push("/your-home"); };
  function open({ snapshot, item }: Item): (() => void) | undefined {
    if (aboutHome(item.kind)) return () => openHome(snapshot);
    if (item.kind === "chase") return () => router.push("/funds");
    if (aboutPlan(item.kind)) return () => router.push("/plan");
    return item.expenseId ? () => router.push(`/expense/${item.expenseId}`) : undefined;
  }
  function action({ snapshot, item }: Item) {
    const name = firstName(memberName(snapshot, item.senderUserId));
    if (item.kind === "nudge") {
      const share = snapshot.expenses.flatMap((expense) => expense.shares).find((entry) => entry.id === item.sourceId);
      if (share && share.settledMinor < share.amountMinor) {
        const amount = money(share.amountMinor - share.settledMinor, snapshot.commune.currency);
        return <Button size="sm" variant="secondary" label={`Pay ${amount}`} accessibilityLabel={`Pay ${name} ${amount}`} onPress={() => router.push(`/pay/${share.id}`)} />;
      }
    }
    if (item.kind === "chase") return <Button size="sm" variant="secondary" label="Open Funds" onPress={() => router.push("/funds")} />;
    if (aboutPlan(item.kind)) return <Button size="sm" variant="secondary" label="Open" accessibilityLabel="Open your plan" onPress={() => router.push("/plan")} />;
    if (aboutHome(item.kind)) return <Button size="sm" variant="secondary" label="Open" accessibilityLabel="Open Your home" onPress={() => openHome(snapshot)} />;
    if (item.expenseId) return <Button size="sm" variant="secondary" label="Open" onPress={() => router.push(`/expense/${item.expenseId}`)} />;
    return null;
  }
  function list(group: Item[]) {
    return <Panel>{group.map((entry, index) => {
      const { snapshot, item } = entry;
      const name = firstName(memberName(snapshot, item.senderUserId));
      const amount = item.amountMinor != null ? money(item.amountMinor, snapshot.commune.currency) : "";
      const title = item.title ?? snapshot.expenses.find((expense) => expense.id === item.expenseId || expense.shares.some((share) => share.id === item.sourceId))?.title ?? "an expense";
      const next = action(entry);
      return <Row key={item.id} first={index === 0} onPress={open(entry)}
        accessibilityLabel={byItself(item.kind) ? `${title}. ${item.detail}.` : WORDS[item.kind]?.(name, amount, title) ?? item.detail ?? "Something changed."}
        left={<View>
          {byItself(item.kind) ? <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.settled, alignItems: "center", justifyContent: "center" }}>{aboutPlan(item.kind) ? <CreditCard size={18} color={c.onSettled} /> : <KeyRound size={18} color={c.onSettled} />}</View>
            : <Avatar name={memberName(snapshot, item.senderUserId)} size={40} />}
          {!fresh.has(item.id) ? null : <View accessibilityLabel="New" style={{ position: "absolute", top: -1, right: -1, width: 11, height: 11, borderRadius: 6, backgroundColor: c.dot, borderWidth: 2, borderColor: c.surface }} />}
        </View>}
        title={<T kind="body" lines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: fresh.has(item.id) ? "600" : "500" }}>{title}</T>}
        meta={<View style={{ maxWidth: "100%", flexShrink: 1 }}>
          <T kind="label" lines={1} style={{ fontSize: 12.5, lineHeight: 17 }}>{(byItself(item.kind) ? null : SHORT[item.kind]?.(name, amount)) ?? item.detail ?? "Something changed"}</T>
          <T kind="label" muted lines={1} style={{ fontSize: 12.5, lineHeight: 17 }}>{snapshot.commune.name} · {feedTime(item.createdAt, today)}</T>
        </View>}
        right={next ? <View style={{ alignSelf: "center" }}>{next}</View> : undefined} />;
    })}</Panel>;
  }
  const nothing = !items.length && !toConfirm.length && !joinWaiting.length && !myInvites.length && !declinedInvites.length && !homeInvites;
  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <Stack.Screen options={{ headerRight: gear }} />
    <Body>
      <Pad gap={18}>
        {toConfirm.length || joinWaiting.length || myInvites.length || homeInvites ? <View style={{ gap: 8 }}>
          <Kicker>Needs you</Kicker>
          <HomeInviteNote />
          <MyInviteCards />
          <JoinWaitingCard />
          {toConfirm.length ? <Panel>{toConfirm.map(({ entry, debtor }, index) => {
            const amount = money(debtor.pending!.amountMinor, entry.currency);
            return <Row key={debtor.pending!.id} first={index === 0} onPress={() => router.push(`/expense/${entry.expenseId}`)}
              accessibilityLabel={`${firstName(debtor.name)} says they’ve paid you ${amount} for ${entry.title}. Check it arrived, then confirm.`}
              left={<Avatar name={debtor.name} size={40} />}
              title={<T kind="body" lines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>{entry.title}</T>}
              meta={<View style={{ maxWidth: "100%", flexShrink: 1 }}>
                <State lines={1} text={`Sent by ${firstName(debtor.name)}`} tone="attention" />
                <T kind="label" muted lines={1} style={{ fontSize: 12.5, lineHeight: 17 }}>{snapshots.find((s) => s.commune.id === entry.communeId)?.commune.name}</T>
              </View>}
              right={<Button size="sm" variant={index > 0 || joinWaiting.length || myInvites.length ? "secondary" : "primary"} label={`Confirm ${amount}`}
                accessibilityLabel={`Confirm ${firstName(debtor.name)} paid ${amount} for ${entry.title}`}
                onPress={() => router.push(`/confirm/${debtor.pending!.id}`)} />} />;
          })}</Panel> : null}
        </View> : null}
        {todays.length ? <View style={{ gap: 8 }}><Kicker>Today</Kicker>{list(todays)}</View> : null}
        {earlier.length ? <View style={{ gap: 8 }}><Kicker>Earlier</Kicker>{list(earlier)}</View> : null}
        <DeclinedInvites />
        {nothing ? <Panel><Empty icon={<BellOff size={18} color={c.onSettled} />} title="You’re all caught up"
          body="Payments to confirm, nudges and changes to your expenses show up here." /></Panel> : null}
        <T kind="note" muted style={{ paddingHorizontal: 4, textAlign: "center" }}>Choose what you’re told about with the gear at the top.</T>
      </Pad>
    </Body>
  </View>;
}
