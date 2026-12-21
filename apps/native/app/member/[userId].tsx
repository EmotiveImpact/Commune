import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { X } from "lucide-react-native";
import { payLinksOf } from "../../src/lib/derive";
import { firstName, money, shortDate } from "../../src/lib/format";
import { failure, useApp } from "../../src/state";
import { SheetGone } from "../../src/ui/form";
import { Avatar, Button, FITTED, Kicker, Panel, Row, State, T } from "../../src/ui/kit";
import { PayWith } from "../../src/ui/pay";
import { PressScale, haptic } from "../../src/ui/motion";
import { Sheet } from "../../src/ui/sheet";
import { swapSheet } from "../../src/ui/origin";
import { useToast } from "../../src/ui/toast";
import { useTheme } from "../../src/ui/theme";

/**
 * One person in the commune you're looking at: who they are, what is between
 * the two of you there, how they take money and what is on them this week.
 * Opened by tapping someone in Members or in the Hub's People list.
 */
export default function Member() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/members"));
  // Paying, confirming and settling are sheets too: they take this sheet's
  // place, as Settle with does. Closing first and pushing after a pause raced
  // the close (it went back as well), which flashed and landed on Home.
  const go = (to: string) => { swapSheet(); router.replace(to as never); };
  return <Sheet closing={closing} onClosed={leave}><MemberBody close={() => setClosing(true)} go={go} /></Sheet>;
}

function MemberBody({ close, go }: { close(): void; go(to: string): void }) {
  const { c } = useTheme();
  const toast = useToast();
  const { userId } = useLocalSearchParams<{ userId: string }>();
  const { current, user, settle, nudge, today } = useApp();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const member = current?.members.find((item) => item.userId === userId);
  if (!current || !member) {
    return <SheetGone title="Not in this commune" body="They may have left, or you changed commune." onClose={close} />;
  }
  const { commune } = current;
  const me = member.userId === user?.id;
  const name = firstName(member.name);
  const here = <T,>(rows: Array<T & { userId: string; currency: string }>) => rows.find((row) => row.userId === member.userId && row.currency === commune.currency);
  const iOwe = here(settle.youOwe);
  const owesMe = here(settle.owedToYou);
  const mineHere = iOwe ? iOwe.items.filter((item) => item.communeId === commune.id) : [];
  const theirsHere = owesMe ? owesMe.items.filter((item) => item.waiting.communeId === commune.id) : [];
  const oweTotal = mineHere.reduce((sum, item) => sum + item.amountMinor, 0);
  const owedTotal = theirsHere.reduce((sum, item) => sum + item.debtor.amountMinor, 0);
  const links = payLinksOf(current, member.userId);
  const chores = (current.operations ?? []).filter((item) => item.assigneeId === member.userId && item.status !== "done").sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
  const nudgeable = theirsHere.filter((item) => item.debtor.canNudge && !item.debtor.nudgedToday && !item.debtor.pending);

  async function sendNudge() {
    setBusy(true);
    try {
      for (const item of nudgeable) await nudge(commune.id, item.debtor.shareId);
      haptic.light();
      setSent(true);
    } catch (cause) {
      toast(failure(cause, "Couldn’t send the nudge."));
    } finally { setBusy(false); }
  }

  return <ScrollView style={FITTED} contentContainerStyle={{ padding: 20, paddingTop: 12, gap: 18 }}>
    <View style={{ alignItems: "flex-end" }}>
      <PressScale scaleTo={0.9} accessibilityRole="button" accessibilityLabel="Close" onPress={close} hitSlop={8}
        style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}>
        <X size={18} color={c.ink} />
      </PressScale>
    </View>
    <View style={{ alignItems: "center", gap: 8, marginTop: -26 }}>
      <Avatar name={member.name} size={96} />
      <View style={{ alignItems: "center", gap: 2 }}>
        <T kind="title" accessibilityRole="header" style={{ textAlign: "center" }}>{me ? `${member.name} (you)` : member.name}</T>
        <T kind="label" muted style={{ textAlign: "center" }}>{member.role === "admin" ? "Admin" : "Member"} of {commune.name}</T>
      </View>
    </View>

    {me ? null : <View style={{ gap: 8 }}>
      <Kicker>Between you in {commune.name}</Kicker>
      <Panel>
        {oweTotal ? <Row first
          title={`You owe ${name} ${money(oweTotal, commune.currency)}`}
          meta={<T kind="label" muted lines={2}>{mineHere.map((item) => item.title).join(", ")}</T>}
          right={<Button size="sm" label="Pay" accessibilityLabel={`Pay ${name}`} onPress={() => go(mineHere.length === 1 ? `/pay/${mineHere[0].shareId}` : `/settle-with/${member.userId}?currency=${commune.currency}`)} />} /> : null}
        {owedTotal ? <Row first={!oweTotal}
          title={`${name} owes you ${money(owedTotal, commune.currency)}`}
          meta={<T kind="label" muted lines={2}>{theirsHere.map((item) => item.waiting.title).join(", ")}</T>}
          right={sent ? <T kind="note" color={c.action} style={{ fontWeight: "600" }}>Nudge sent</T>
            : nudgeable.length ? <Button size="sm" variant="secondary" label="Nudge" accessibilityLabel={`Nudge ${name}`} busy={busy} onPress={() => void sendNudge()} />
            : theirsHere.some((item) => item.debtor.pending) ? <Button size="sm" variant="secondary" label="Review" onPress={() => {
              // One payment to confirm opens it; more than one opens everything between you.
              const sentNow = theirsHere.filter((item) => item.debtor.pending);
              go(sentNow.length === 1 ? `/confirm/${sentNow[0].debtor.pending!.id}` : `/settle-with/${member.userId}?currency=${commune.currency}`);
            }} /> : null} /> : null}
        {!oweTotal && !owedTotal ? <Row first title="All square" meta={<T kind="label" muted>Nothing owed either way here.</T>} /> : null}
      </Panel>
    </View>}

    {!me && links.length ? <View style={{ gap: 8 }}>
      <PayWith name={name} links={links} />
    </View> : null}

    <View style={{ gap: 8 }}>
      <Kicker>{me ? "On you" : `On ${name}`}</Kicker>
      <Panel>
        {chores.length ? chores.map((item, index) => <Row key={item.id} first={index === 0} title={item.title}
          meta={<State text={item.date < today ? "Late" : item.date === today ? "Today" : shortDate(item.date)} tone={item.date < today ? "late" : item.date === today ? "attention" : "plain"} />} />)
          : <Row first title="No chores at the moment" />}
      </Panel>
    </View>
  </ScrollView>;
}
