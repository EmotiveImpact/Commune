import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { activeMembers } from "../../src/lib/derive";
import type { Snapshot } from "../../src/lib/types";
import { changed, correctedShares, sameShares, wasEven } from "../../src/lib/correction";
import { addDays, amountShares, equalShares, money, parseAmount, requestId, shortDate } from "../../src/lib/format";
import { failure, useApp } from "../../src/state";
import { Button, ErrorText, FITTED, T, tap } from "../../src/ui/kit";
import { BillSlip } from "../../src/ui/billslip";
import { AmountField, Field, SheetHead } from "../../src/ui/form";
import { useConfirm } from "../../src/ui/confirm";
import { Sheet } from "../../src/ui/sheet";
import { useToast } from "../../src/ui/toast";

/**
 * Correct a bill on the same slip it was added on: its amount, name, who
 * paid, category, due date and who shares it, with a short reason. Commune keeps the bill as it was beside the change, with who
 * changed it and why; the edit is based on the version you opened, so two
 * people can't overwrite each other. Void takes the bill off the books and
 * keeps it on record.
 */
export default function EditExpense() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return <Sheet closing={closing} onClosed={leave}><Body close={() => setClosing(true)} /></Sheet>;
}

function Body({ close }: { close(): void }) {
  const { snapshots } = useApp();
  const { id } = useLocalSearchParams<{ id: string }>();
  const snapshot = snapshots.find((item) => item.expenses.some((expense) => expense.id === id));
  const expense = snapshot?.expenses.find((item) => item.id === id);
  if (!snapshot || !expense) {
    return <View style={[FITTED, { padding: 20, paddingTop: 12, gap: 10 }]}>
      <SheetHead title="Edit bill" onClose={close} />
      <T kind="body" muted>This bill is no longer here.</T>
    </View>;
  }
  return <Form key={expense.id} close={close} opened={snapshot} />;
}

function Form({ close, opened }: { close(): void; opened: Snapshot }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { backend, today, refresh } = useApp();
  const { id } = useLocalSearchParams<{ id: string }>();
  // The bill as it was when the form opened: the edit is based on this version.
  const [snapshot] = useState(opened);
  const [expense] = useState(() => opened.expenses.find((item) => item.id === id)!);
  const [title, setTitle] = useState(expense.title);
  const [amount, setAmount] = useState((expense.amountMinor / 100).toFixed(2));
  const [category, setCategory] = useState(expense.category ?? "Other");
  const [due, setDue] = useState<string>(expense.dueOn ?? "");
  const [payer, setPayer] = useState(expense.paidByUserId ?? "");
  const [included, setIncluded] = useState<string[]>(expense.shares.map((share) => share.userId));
  // An uneven bill opens split by amount, showing what each person had; an even one opens split equally.
  const [byAmount, setByAmount] = useState(() => !wasEven(expense));
  const [typed, setTyped] = useState<Record<string, string>>(() => Object.fromEntries(expense.shares.map((share) => [share.userId, (share.amountMinor / 100).toFixed(2)])));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // One request id per sheet, so a retry after a dropped connection counts once.
  const [request] = useState(requestId);
  const currency = snapshot.commune.currency;
  const people = activeMembers(snapshot);
  // Someone who has left still shows if they were on the bill, so their share isn't lost by accident.
  const everyone = [...people, ...expense.shares.filter((share) => !people.some((member) => member.userId === share.userId))
    .map((share) => ({ userId: share.userId, name: snapshot.members.find((member) => member.userId === share.userId)?.name ?? "Someone", role: "member" as const }))];
  const minor = parseAmount(amount) ?? 0;
  let shares: Array<{ userId: string; amountMinor: number }> | null = null;
  let leftMinor = 0;
  if (byAmount) { const split = amountShares(minor, everyone.map((member) => member.userId), typed); shares = split.shares; leftMinor = split.leftMinor; }
  else if (wasEven(expense)) shares = correctedShares(expense, { amountMinor: minor, included })?.shares ?? null;
  else try { if (minor && included.length) shares = equalShares(minor, included); } catch { shares = null; }
  const onBill = byAmount ? everyone.map((member) => member.userId).filter((userId) => (parseAmount(typed[userId] ?? "") ?? 0) > 0) : included;
  const draft = { title, amountMinor: minor, category, dueOn: due || null, paidByUserId: payer, included: onBill };
  const dirty = changed(expense, draft) || (!!shares && !sameShares(expense, shares));

  let help = "Tap someone to leave them out or put them back.";
  if (!minor) help = "Type the amount, then choose who shares it.";
  else if (!included.length) help = "Choose at least one person to share it.";
  else if (!shares) help = "That’s less than a penny each.";

  async function save() {
    if (!title.trim()) { setError("Give the bill a name."); return; }
    if (!minor) { setError("Type the amount."); return; }
    if (!shares) { setError(byAmount ? "Make the amounts add up to the total." : "Choose who shares it."); return; }
    if (!reason.trim()) { setError("Say why it changed. Everyone in the commune can see it."); return; }
    setBusy(true); setError("");
    try {
      await backend.correctExpense(expense!.id, {
        expectedVersion: expense!.version ?? 1, title: title.trim(), amountMinor: minor, category, dueOn: due || null, paidByUserId: payer,
        shares, reason: reason.trim(), requestId: request,
      });
      await refresh();
      tap("success");
      toast(`${title.trim()} corrected. The earlier version is kept.`);
      close();
    } catch (cause) {
      setError(failure(cause, "Couldn’t save the change. Try again."));
    } finally { setBusy(false); }
  }

  async function voidIt() {
    if (!reason.trim()) { setError("Say why it’s being voided first. Everyone in the commune can see it."); return; }
    if (!(await confirm({ title: `Void ${expense!.title}?`, message: "It comes off everyone’s balances. The bill and your reason stay on record.", yes: "Void bill", destructive: true }))) return;
    setBusy(true); setError("");
    try {
      await backend.voidExpense(expense!.id, { expectedVersion: expense!.version ?? 1, reason: reason.trim(), requestId: request });
      await refresh();
      tap("success");
      toast(`${expense!.title} voided.`);
      close();
    } catch (cause) {
      setError(failure(cause, "Couldn’t void it. Try again."));
    } finally { setBusy(false); }
  }

  const settledSomewhere = expense.shares.some((share) => share.userId !== expense.paidByUserId && share.settledMinor > 0);
  // The same slip as Add a bill, with the amount on top; only the reason and Void are Edit's own.
  return <ScrollView style={FITTED} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingTop: 12, gap: 16 }}>
    <SheetHead title="Edit bill" sub={`${snapshot.commune.name} · everyone sees what changed`} onClose={close} />
    <AmountField value={amount} onChange={setAmount} currency={currency} label="Amount"
      hint={<T kind="label" muted>{minor !== expense.amountMinor ? `Was ${money(expense.amountMinor, currency)} · ` : ""}Tap to change</T>} />
    <BillSlip people={everyone} currency={currency} totalMinor={minor} title={title} onTitle={setTitle}
      payer={payer} onPayer={setPayer} category={category} onCategory={setCategory} due={due} onDue={setDue}
      dueOptions={[...(expense.dueOn && expense.dueOn !== today && expense.dueOn !== addDays(today, 7) ? [[expense.dueOn, `As it was, ${shortDate(expense.dueOn)}`] as [string, string]] : []),
        [today, "Today"], [addDays(today, 7), `In a week, ${shortDate(addDays(today, 7))}`], ["", "No due date"]]}
      byAmount={byAmount} onByAmount={setByAmount} included={included} onIncluded={setIncluded} typed={typed} onTyped={setTyped}
      shares={shares} leftMinor={leftMinor} help={help} />
    <Field label="Why it changed" value={reason} onChange={setReason} max={240} placeholder="Receipt said £23.40, not £24.30"
      note="Required. It’s kept with the change, beside the bill as it was." />
    {settledSomewhere ? <T kind="note" muted>Some of this has been paid back already. Those payments stay recorded against the bill.</T> : null}
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label="Save change" busy={busy} disabled={!dirty} onPress={() => void save()} />
    <Button block variant="danger" label="Void this bill" disabled={busy} onPress={() => void voidIt()} />
  </ScrollView>;
}
