import { useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { midSentence, payLinksOf, settlePeople, settleLines } from "../../src/lib/derive";
import { firstName, joinAnd, money, shortDate } from "../../src/lib/format";
import type { CurrencyCode } from "../../src/lib/types";
import { failure, useApp } from "../../src/state";
import { SheetGone, SheetHead } from "../../src/ui/form";
import { Avatar, Button, FITTED, Kicker, Panel, Row, State, T, TextLink } from "../../src/ui/kit";
import { haptic } from "../../src/ui/motion";
import { swapSheet } from "../../src/ui/origin";
import { Sent } from "../../src/ui/settled";
import { Sheet } from "../../src/ui/sheet";
import { appLink, nudgeMessage } from "../../src/lib/share";
import { WhatsAppButton } from "../../src/ui/whatsapp";
import { useToast } from "../../src/ui/toast";
import { useTheme } from "../../src/ui/theme";

/**
 * Settle with one person (Settle, option B): every bill between you, each
 * way, in one sheet. Tap a bill to pay just that one or confirm it; the one
 * button at the bottom does the most pressing thing, and when you owe more
 * than one bill it pays them all in one go.
 */
function SettleWithBody({ close }: { close: (href?: string) => void }) {
  const { c } = useTheme();
  const toast = useToast();
  const { userId, currency } = useLocalSearchParams<{ userId: string; currency: CurrencyCode }>();
  const { settle, recorded, snapshotOf, nudge } = useApp();
  const [busy, setBusy] = useState(false);
  const [nudged, setNudged] = useState(false);
  const person = settlePeople(settle, recorded).find((item) => item.userId === userId && item.currency === currency);
  if (!person) {
    return <SheetGone title="All square" body="Nothing is owed either way any more." onClose={() => close()} />;
  }
  const name = firstName(person.name);
  const place = (communeId: string) => snapshotOf(communeId)?.commune.name ?? "";
  const payHref = (shareId: string, communeId: string) => payLinksOf(snapshotOf(communeId), person.userId).length ? `/pay/${shareId}` : `/record/${shareId}`;
  const firstOwe = person.owe[0];
  const confirm = person.toConfirm[0]?.debtor.pending;
  // What they still owe, leaving out anything they say they have already sent.
  const open = person.owed.filter((item) => !item.debtor.pending);
  const nudgeable = person.owed.filter((item) => item.debtor.canNudge && !item.debtor.nudgedToday && !item.debtor.pending);

  async function sendNudge() {
    setBusy(true);
    try {
      for (const item of nudgeable) await nudge(item.waiting.communeId, item.debtor.shareId);
      haptic.light();
      setNudged(true);
    } catch (cause) {
      toast(failure(cause, "Couldn’t send the nudge."));
    } finally { setBusy(false); }
  }

  const several = person.owe.length > 1;
  const total = money(person.oweMinor, person.currency);

  // The one button: what you owe first (everything at once when there is more than one bill), unless a payment is waiting for you and nothing is overdue; then a nudge.
  const main = firstOwe && (person.late || !confirm)
    ? several
      ? <Button size="lg" block label={`Pay ${name} ${total}`} accessibilityLabel={`Pay ${name} ${total} in one go, for ${joinAnd(person.owe.map((item) => item.title))}`}
        onPress={() => close(`/pay/${person.owe.map((item) => item.shareId).join(",")}`)} />
      : <Button size="lg" block label={`Pay ${name} ${money(firstOwe.amountMinor, person.currency)}`} accessibilityLabel={`Pay ${name} ${money(firstOwe.amountMinor, person.currency)} for ${firstOwe.title}`}
        onPress={() => close(payHref(firstOwe.shareId, firstOwe.communeId))} />
    : confirm ? <Button size="lg" block label={`Confirm ${name}’s ${money(confirm.amountMinor, person.currency)}`} onPress={() => close(`/confirm/${confirm.id}`)} />
    : nudged ? <View style={{ alignItems: "center", paddingVertical: 8 }}><Sent text={`Sent to ${name}`} /></View>
    : nudgeable.length ? <Button size="lg" block variant="secondary" label={`Nudge ${name}`} busy={busy} onPress={() => void sendNudge()} />
    : null;

  return <ScrollView style={[FITTED, { flexGrow: 0, backgroundColor: c.canvas }]} contentContainerStyle={{ padding: 20, paddingTop: 18, gap: 18 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
      <Avatar name={person.name} size={52} />
      <View style={{ flex: 1 }}><SheetHead title={`You and ${name}`} sub={settleLines(person).map((line) => line.text).join("\n")} onClose={() => close()} /></View>
    </View>
    {person.owe.length || person.sent.length ? <View style={{ gap: 8 }}>
      <Kicker>You owe {name}</Kicker>
      <Panel>
        {person.owe.map((item, index) => <Row key={item.key} first={index === 0}
          accessibilityLabel={`Pay ${name} ${money(item.amountMinor, item.currency)} for ${item.title}. ${item.status.text}.`}
          onPress={() => close(payHref(item.shareId, item.communeId))}
          title={item.title}
          meta={<State text={`${place(item.communeId)} · ${midSentence(item.status.text)}`} tone={item.band === "Overdue" ? "late" : "plain"} lines={1} />}
          right={<T kind="amount">{money(item.amountMinor, item.currency)}</T>} />)}
        {person.sent.map((item, index) => <Row key={item.key} first={!person.owe.length && index === 0}
          title={item.title}
          meta={<State text={`Sent ${shortDate(item.report.sentOn)}, waiting for ${name}`} lines={1} />}
          right={<T kind="amount" muted>{money(item.amountMinor, item.currency)}</T>} />)}
      </Panel>
    </View> : null}
    {person.owed.length ? <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <Kicker>{name} owes you</Kicker>
        {open.length ? <WhatsAppButton size={34} accessibilityLabel={`Message ${name} about it on WhatsApp`} text={nudgeMessage({ name: person.name,
          amount: money(open.reduce((sum, item) => sum + item.debtor.amountMinor, 0), person.currency), subject: joinAnd(open.map((item) => item.waiting.title)),
          link: appLink("/settle", { commune: open[0].waiting.communeId }) })} /> : null}
      </View>
      <Panel>{person.owed.map(({ waiting, debtor }, index) => <Row key={`${waiting.key}-${debtor.shareId}`} first={index === 0}
        onPress={() => close(debtor.pending ? `/confirm/${debtor.pending.id}` : `/expense/${waiting.expenseId}`)}
        title={waiting.title}
        meta={debtor.pending ? <State text={`Sent ${shortDate(debtor.pending.sentOn)}, to confirm`} tone="attention" lines={1} />
          : <State text={`${place(waiting.communeId)} · ${midSentence(waiting.status.text)}`} tone={waiting.status.tone === "late" ? "late" : "plain"} lines={1} />}
        right={<T kind="amount">{money(debtor.amountMinor, person.currency)}</T>} />)}</Panel>
    </View> : null}
    <View style={{ gap: 6 }}>
      {main}
      {/* Paying everything is the button; each bill above still pays on its own. */}
      {several && firstOwe && (person.late || !confirm)
        ? <T kind="label" muted lines={1} style={{ textAlign: "center" }}>{person.owe.length === 2 ? "Covers both bills" : `Covers all ${person.owe.length} bills`}. Tap one above to pay it on its own.</T>
        : null}
      {/* Nudging stays a quiet link when the button is for something else. */}
      {main && !nudged && nudgeable.length && (firstOwe || confirm)
        ? <TextLink centred label={`Nudge ${name}`} accessibilityLabel={`Nudge ${name} about ${money(nudgeable.reduce((sum, item) => sum + item.debtor.amountMinor, 0), person.currency)}`} onPress={() => void sendNudge()} />
        : null}
      {nudged && (firstOwe || confirm) ? <T kind="label" muted style={{ textAlign: "center" }}>Nudged {name}.</T> : null}
      {!main && person.owedMinor ? <T kind="label" muted style={{ textAlign: "center" }}>{person.owed.some((item) => item.debtor.nudgedToday) ? `You nudged ${name} today.` : nudgeFromLine(name, person.owed.map((item) => item.waiting.dueOn))}</T> : null}
    </View>
  </ScrollView>;
}

/** "You can nudge Mei from 1 Jan": nudging opens on the earliest due date. */
function nudgeFromLine(name: string, dues: Array<string | null>): string {
  const next = dues.filter((due): due is string => !!due).sort()[0];
  return next ? `You can nudge ${name} from ${shortDate(next)}.` : `${name}’s bills have no due date.`;
}

export default function SettleWith() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const next = useRef<string | null>(null);
  const leave = () => {
    const to = next.current;
    if (to) { router.back(); router.push(to as never); return; }
    router.canGoBack() ? router.back() : router.replace("/");
  };
  const close = (href?: string) => {
    // Paying or confirming takes this sheet's place; a bill page opens once the sheet has gone.
    if (href && !href.startsWith("/expense/")) { swapSheet(); router.replace(href as never); return; }
    next.current = href ?? null;
    setClosing(true);
  };
  return <Sheet closing={closing} onClosed={leave}><SettleWithBody close={close} /></Sheet>;
}
