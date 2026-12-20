import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { memberName } from "../../src/lib/derive";
import { addDays, firstName, money, parseAmount, shortDate, word } from "../../src/lib/format";
import { isEven, rescale } from "../../src/lib/recurringSplit";
import { failure, useApp } from "../../src/state";
import { AmountField, DateChips, SheetHead } from "../../src/ui/form";
import { Button, ErrorText, FITTED, Panel, Row, T, tap } from "../../src/ui/kit";
import { Segmented } from "../../src/ui/segmented";
import { Sheet } from "../../src/ui/sheet";
import { useToast } from "../../src/ui/toast";

type Freq = "weekly" | "monthly";
const FREQS: Array<{ value: Freq; label: string }> = [{ value: "weekly", label: "Weekly" }, { value: "monthly", label: "Monthly" }];

/** Edit a repeating bill (v7's recEditSheet): the amount each time and how often. Changes start with the next bill. */
export default function RecurringEdit() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return <Sheet closing={closing} onClosed={leave}><EditBody close={() => setClosing(true)} /></Sheet>;
}

function EditBody({ close }: { close(): void }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { current } = useApp();
  const bill = current?.recurringBills?.find((item) => item.id === id);
  if (!current || !bill) {
    return <View style={[FITTED, { padding: 20, paddingTop: 12, gap: 10 }]}>
      <SheetHead title="Edit repeating bill" onClose={close} />
      <T kind="body" muted>This bill has gone. It may have been removed on the web.</T>
    </View>;
  }
  // The form starts from the bill once it is here, so a link opened before the data loads is not left blank.
  return <EditForm key={bill.id} close={close} bill={bill} />;
}

type Bill = NonNullable<NonNullable<ReturnType<typeof useApp>["current"]>["recurringBills"]>[number];

function EditForm({ close, bill }: { close(): void; bill: Bill }) {
  const toast = useToast();
  const { current, user, backend, refresh, today } = useApp();
  const [amount, setAmount] = useState(() => (bill.amountMinor / 100).toFixed(2));
  const [freq, setFreq] = useState<Freq>(bill.frequency ?? "monthly");
  const [next, setNext] = useState(bill.nextDueOn ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!current) return null;
  const currency = current.commune.currency;
  const minor = parseAmount(amount);
  const people = bill.allocations.length;
  const splitText = !people ? "Not split yet" : isEven(bill.allocations) ? `Equally between ${word(people)}` : `Same proportions between ${word(people)}`;
  const payer = bill.paidByUserId === user?.id ? "You" : firstName(memberName(current, bill.paidByUserId));
  const changed = minor !== bill.amountMinor || freq !== bill.frequency || (!!next && next !== bill.nextDueOn);

  async function save() {
    if (!minor) { setError("Enter the amount each time, like 17.99."); return; }
    setBusy(true); setError("");
    try {
      await backend.saveRecurring(current!.commune.id, {
        id: bill.id, expectedVersion: bill.version ?? 1, title: bill.title, amountMinor: minor, paidByUserId: bill.paidByUserId,
        allocations: rescale(bill.allocations, minor), frequency: freq, nextDueOn: next || bill.nextDueOn,
      });
      await refresh();
      tap("success");
      toast(`${bill.title} is now ${money(minor, currency)} ${freq}, from the next bill.`);
      close();
    } catch (cause) {
      setError(failure(cause, "Couldn’t save that. Try again."));
    } finally { setBusy(false); }
  }

  return <ScrollView style={FITTED} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingTop: 12, gap: 16 }}>
    <SheetHead title={`Edit ${bill.title}`} onClose={close} />
    <AmountField value={amount} onChange={setAmount} currency={currency} label="Amount each time"
      hint={<T kind="label" muted>{minor !== bill.amountMinor ? `Was ${money(bill.amountMinor, currency)} · ` : ""}Tap to change</T>} />
    <View style={{ gap: 6 }}>
      <T kind="label" style={{ fontWeight: "600" }}>How often</T>
      <Segmented tone="frame" label="How often" options={FREQS} value={freq} onChange={(value) => setFreq(value as Freq)} />
    </View>
    <DateChips label="Next bill" chosen={next} onPick={setNext} min={today}
      options={[...(bill.nextDueOn && bill.nextDueOn >= today ? [[bill.nextDueOn, `As it is, ${shortDate(bill.nextDueOn)}`] as [string, string]] : []),
        ...[[addDays(today, 1), "Tomorrow"], [addDays(today, 7), `In a week, ${shortDate(addDays(today, 7))}`]].filter(([value]) => value !== bill.nextDueOn) as Array<[string, string]>]} />
    <Panel>
      <Row first title="Paid by" right={<T kind="body" muted>{payer}</T>} />
      <Row title="Split" right={<T kind="body" muted>{splitText}</T>} />
    </Panel>
    <ErrorText>{error}</ErrorText>
    <View style={{ gap: 8, alignItems: "center" }}>
      <Button size="lg" block busy={busy} disabled={!changed} label="Save changes" onPress={() => void save()} />
      <T kind="note" muted style={{ textAlign: "center" }}>Changes start with the next bill. Bills already added stay as they were.</T>
    </View>
  </ScrollView>;
}
