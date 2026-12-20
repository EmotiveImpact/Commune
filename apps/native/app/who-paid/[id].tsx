import { useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { billPeople, payLinksOf } from "../../src/lib/derive";
import { money, shortDate } from "../../src/lib/format";
import { useApp } from "../../src/state";
import { PaidBack, PersonLine } from "../../src/ui/billpeople";
import { SheetHead } from "../../src/ui/form";
import { Button, FITTED, Panel, T, TextLink } from "../../src/ui/kit";
import { swapSheet } from "../../src/ui/origin";
import { Sheet } from "../../src/ui/sheet";
import { useTheme } from "../../src/ui/theme";

type Next = { kind: "back" } | { kind: "to"; href: string; swap: boolean };

/**
 * Who has paid a bill back (Edem's pick, 20 Dec): tapping a bill on Expenses
 * brings up everyone on it in a sheet, with the bar at the top and the one
 * thing you can do at the bottom: pay your share, confirm a payment someone
 * sent you, or nudge whoever still owes. "Open the bill" goes to the full page.
 */
function WhoPaidBody({ close }: { close: (next: Next) => void }) {
  const { c } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { snapshots, user, today, waiting } = useApp();
  const snapshot = snapshots.find((item) => item.expenses.some((expense) => expense.id === id));
  const expense = snapshot?.expenses.find((item) => item.id === id);
  if (!snapshot || !expense) {
    return <View style={[FITTED, { padding: 24, gap: 14, backgroundColor: c.canvas }]}>
      <T kind="title">This bill is no longer here</T>
      <Button label="Close" variant="secondary" onPress={() => close({ kind: "back" })} />
    </View>;
  }
  const currency = snapshot.commune.currency;
  const viewerId = user?.id ?? "";
  const who = billPeople(expense, snapshot, viewerId, today);
  const me = who.people.find((person) => person.you && person.state === "owes");
  const sent = who.payerName === "You" ? who.people.find((person) => person.state === "sent" && person.reportId) : undefined;
  // Only people who can be nudged today, the same ones the nudge sheet offers.
  const nudgeable = new Set(waiting.find((item) => item.expenseId === expense.id)?.debtors
    .filter((debtor) => debtor.canNudge && !debtor.nudgedToday && !debtor.pending).map((debtor) => debtor.shareId) ?? []);
  const owing = who.payerName === "You" ? who.people.filter((person) => person.state === "owes" && nudgeable.has(person.shareId)) : [];
  const payable = payLinksOf(snapshot, expense.paidByUserId).length > 0;
  const sub = `${who.payerName} paid ${money(expense.amountMinor, currency)}${expense.dueOn ? ` · ${shortDate(expense.dueOn)}` : ""}`;

  return <ScrollView style={[FITTED, { flexGrow: 0, backgroundColor: c.canvas }]} contentContainerStyle={{ padding: 20, paddingTop: 18, gap: 18 }}>
    <SheetHead title={expense.title} sub={sub} onClose={() => close({ kind: "back" })} />
    <Panel pad><PaidBack who={who} currency={currency} big /></Panel>
    <Panel>{who.people.map((person, index) => <PersonLine key={person.shareId} person={person} currency={currency} payerName={who.payerName} first={index === 0} />)}</Panel>
    <View style={{ gap: 6 }}>
      {me ? <Button size="lg" block label={payable ? `Pay ${who.payerName} ${money(me.leftMinor, currency)}` : `I’ve paid ${who.payerName}`}
        onPress={() => close({ kind: "to", href: payable ? `/pay/${me.shareId}` : `/record/${me.shareId}`, swap: true })} />
        : sent ? <Button size="lg" block label={`Confirm ${sent.name}’s ${money(sent.leftMinor, currency)}`}
          onPress={() => close({ kind: "to", href: `/confirm/${sent.reportId}`, swap: true })} />
        : owing.length ? <Button size="lg" block variant="secondary" label={owing.length === 1 ? `Nudge ${owing[0].name}` : `Nudge ${owing.length} people`}
          onPress={() => close({ kind: "to", href: `/nudge/${expense.id}`, swap: true })} /> : null}
      <TextLink centred label="Open the bill" onPress={() => close({ kind: "to", href: `/expense/${expense.id}`, swap: false })} />
    </View>
  </ScrollView>;
}

export default function WhoPaid() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const next = useRef<Next>({ kind: "back" });
  const leave = () => {
    const to = next.current;
    if (to.kind === "to" && !to.swap) { router.back(); router.push(to.href as never); return; }
    router.canGoBack() ? router.back() : router.replace("/");
  };
  const close = (to: Next) => {
    // Pay and Nudge take this sheet's place; Open the bill closes it first, then opens the page.
    if (to.kind === "to" && to.swap) { swapSheet(); router.replace(to.href as never); return; }
    next.current = to;
    setClosing(true);
  };
  return <Sheet closing={closing} onClosed={leave}><WhoPaidBody close={close} /></Sheet>;
}
