import { useRef, useState } from "react";
import { ScrollView, TextInput, View } from "react-native";
import { handBackSoon } from "../lib/settled";
import { findShares, hasLeft, memberName, outstanding, paidAllOutcome, paidOutcome, payAllShares, pendingReport } from "../lib/derive";
import { addDays, firstName, money, parseAmount, shortDate } from "../lib/format";
import { PAY_PROVIDER_NAME } from "../lib/payLinks";
import { HOW_LABEL, joinReference, type How } from "../lib/reference";
import { failure, useApp } from "../state";
import { AmountField, BigAmount, Chips, SheetHead } from "./form";
import { Avatar, Button, ErrorText, FITTED, T, TextLink, tap } from "./kit";
import { Dashes, Pill, Receipt } from "./receipt";
import { SheetDone } from "./settled";
import { useTheme } from "./theme";

type Way = How | "app";

/**
 * "Tell them you've paid", as one slip. Used both on coming back from a pay
 * link (the app you opened is already chosen, and the question is whether the
 * money went) and when you paid some other way. The amount is your whole
 * share until you tap it and type another on the phone's keyboard; how and
 * when are two small choices.
 * It is a claim until they confirm it; Commune never moves money.
 */
export function TellBody({ shareId, provider, close }: { shareId: string; provider?: string; close(): void }) {
  const { c } = useTheme();
  const { snapshots, today, reportPayment, user } = useApp();
  const providerName = provider ? (PAY_PROVIDER_NAME as Record<string, string>)[provider] ?? provider : "";
  const found = snapshots.flatMap((snapshot) => snapshot.expenses.flatMap((expense) => expense.shares
    .filter((share) => share.id === shareId).map((share) => ({ snapshot, expense, share }))))[0];
  const left = found ? outstanding(found.share) : 0;
  const [amount, setAmount] = useState(left ? (left / 100).toFixed(2) : "");
  const amountInput = useRef<TextInput>(null);
  const [sentOn, setSentOn] = useState(today);
  const [way, setWay] = useState<Way>(provider ? "app" : "bank");
  const [note, setNote] = useState("");
  const [open, setOpen] = useState<null | "how" | "when" | "note">(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [finished, setFinished] = useState<{ title: string; body: string } | null>(null);
  if (finished) return <SheetDone title={finished.title} body={finished.body} onDone={close} />;
  if (!found || !left || pendingReport(found.share)) {
    return <View style={[FITTED, { padding: 24, gap: 14, backgroundColor: c.canvas }]}>
      <T kind="title">{found && pendingReport(found.share) ? "Already recorded" : "Nothing left to pay"}</T>
      <T kind="body" muted>{found && pendingReport(found.share) ? "You’ve told them you’ve paid this. They’ll confirm it." : "This share is settled or no longer here."}</T>
      <Button label="Close" variant="secondary" onPress={close} />
    </View>;
  }
  const { snapshot, expense } = found;
  const currency = snapshot.commune.currency;
  const payer = memberName(snapshot, expense.paidByUserId);
  const name = firstName(payer);
  const gone = hasLeft(snapshot, expense.paidByUserId);
  const minor = parseAmount(amount);
  const ways: Way[] = provider ? ["app", "bank", "cash", "other"] : ["bank", "cash", "other"];
  const wayText = (value: Way) => value === "app" ? providerName : HOW_LABEL[value];
  const whenText = sentOn === today ? "Today" : `Yesterday, ${shortDate(sentOn)}`;
  // After a pay link the app's name is the reference, as before; otherwise how it went goes in front of anything typed.
  const reference = way === "app" ? [providerName, note.trim()].filter(Boolean).join(" · ").slice(0, 80) || null : joinReference(way, note);
  const under = !minor ? "Type what you sent" : minor > left ? `More than the ${money(left, currency)} left on your share` : minor < left ? `${money(left - minor, currency)} still left after this` : "Your whole share";

  async function submit() {
    if (!minor) { setError("Enter the amount you sent, for example 16.00."); amountInput.current?.focus(); return; }
    if (minor > left) { setError(`That’s more than the ${money(left, currency)} left on your share.`); amountInput.current?.focus(); return; }
    setBusy(true); setError("");
    try {
      const result = await reportPayment(snapshot.commune.id, shareId, minor, sentOn, reference, name);
      tap("success");
      const queued = result === "queued" ? " It sends when you’re back online." : "";
      const end = paidOutcome(snapshot, user?.id ?? "", shareId, expense.paidByUserId, name, minor, left - minor);
      const shown = { ...end, body: end.body + queued };
      if (await handBackSoon({ id: shareId, ...shown })) close(); else setFinished(shown);
    } catch (cause) {
      setError(failure(cause, "Couldn’t record it. Try again."));
    } finally { setBusy(false); }
  }
  const toggle = (key: "how" | "when" | "note") => { tap("select"); setOpen(open === key ? null : key); };

  return <ScrollView style={[FITTED, { flexGrow: 0, backgroundColor: c.canvas }]} contentContainerStyle={{ padding: 20, paddingTop: 18, gap: 16 }} keyboardShouldPersistTaps="handled">
    <SheetHead title={provider ? `Did it go to ${name}?` : gone ? "Record what you paid" : `Tell ${name} you’ve paid`} sub={`${expense.title} · ${snapshot.commune.name}`} onClose={close} />
    <Receipt style={{ paddingHorizontal: 16, paddingTop: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Avatar name={payer} size={32} />
        <T kind="strong" style={{ flex: 1 }} lines={1}>To {payer}</T>
      </View>
      {/* Tap the figure and the phone's keyboard comes up; the figure itself changes as you type. */}
      <View style={{ paddingVertical: 6 }}>
        <AmountField inputRef={amountInput} value={amount} onChange={setAmount} currency={currency} label="Amount you sent"
          hint={<T kind="label" color={minor && minor > left ? c.late : undefined} muted={!(minor && minor > left)}>{under} · Tap to change</T>} />
      </View>
      <Dashes gap={10} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Pill text={wayText(way)} open={open === "how"} label={`Paid with ${wayText(way)}. Change how`} onPress={() => toggle("how")} />
        <Pill text={whenText} open={open === "when"} label={`Sent ${whenText}. Change when`} onPress={() => toggle("when")} />
        <Pill text={note.trim() ? "Note added" : "Add a note"} open={open === "note"} onPress={() => toggle("note")} />
      </View>
      {open === "how" ? <View style={{ marginTop: 10 }}><Chips label="How you paid" options={ways.map((value) => [value, wayText(value)])} chosen={[way]} onPick={(value) => { setWay(value as Way); setOpen(null); }} /></View> : null}
      {open === "when" ? <View style={{ marginTop: 10 }}><Chips label="When you sent it" options={[[today, "Today"], [addDays(today, -1), `Yesterday, ${shortDate(addDays(today, -1))}`]]} chosen={[sentOn]} onPick={(value) => { setSentOn(value); setOpen(null); }} /></View> : null}
      {open === "note" ? <TextInput accessibilityLabel="Note" value={note} onChangeText={setNote} maxLength={60} autoFocus placeholder="What you put on the payment" placeholderTextColor={c.ink2}
        style={{ marginTop: 10, height: 44, borderRadius: 10, borderWidth: 1, borderColor: c.outline, backgroundColor: c.canvas, paddingHorizontal: 12, fontSize: 15, color: c.ink }} /> : null}
      <Dashes gap={10} />
      <T kind="label" muted>{gone ? "They’ve left, so this is recorded straight away." : `${name} confirms it before anything changes.`}</T>
    </Receipt>
    <ErrorText>{error}</ErrorText>
    <View style={{ gap: 6 }}>
      <Button size="lg" block label={gone ? "Record it" : provider ? `Yes, tell ${name}` : `Tell ${name}`} busy={busy} onPress={() => void submit()} />
      {provider ? <TextLink centred muted label="Not yet" onPress={close} /> : null}
    </View>
  </ScrollView>;
}

/** The same, after paying someone several bills at once: one slip with each bill on it, and one report per bill. */
export function TellAllBody({ shareIds, provider, close }: { shareIds: string[]; provider?: string; close(): void }) {
  const { c } = useTheme();
  const { snapshots, today, reportPayment, settle } = useApp();
  const providerName = provider ? (PAY_PROVIDER_NAME as Record<string, string>)[provider] ?? provider : "";
  const [finished, setFinished] = useState<{ title: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const found = payAllShares(snapshots, shareIds);
  if (finished) return <SheetDone title={finished.title} body={finished.body} onDone={close} />;
  if (!found.length) {
    const told = findShares(snapshots, shareIds).some((item) => pendingReport(item.share));
    return <View style={[FITTED, { padding: 24, gap: 14, backgroundColor: c.canvas }]}>
      <T kind="title">{told ? "Already recorded" : "Nothing left to pay"}</T>
      <Button label="Close" variant="secondary" onPress={close} />
    </View>;
  }
  const { snapshot, expense } = found[0];
  const currency = snapshot.commune.currency;
  const payer = memberName(snapshot, expense.paidByUserId);
  const name = firstName(payer);
  const gone = hasLeft(snapshot, expense.paidByUserId);
  const left = found.reduce((sum, item) => sum + outstanding(item.share), 0);

  async function yes() {
    setBusy(true); setError("");
    const end = paidAllOutcome(settle, found.map((item) => item.share.id), expense.paidByUserId, name, currency, left, gone);
    let told = 0;
    try {
      // One report per bill, each with its own request id, so a retry never doubles one.
      for (const item of found) {
        await reportPayment(item.snapshot.commune.id, item.share.id, outstanding(item.share), today, providerName || null, name);
        told += 1;
      }
      tap("success");
      setFinished(end);
    } catch (cause) {
      setError(told ? `Told ${name} about ${told} of ${found.length} bills. Try again for the rest.` : failure(cause, "Couldn’t record it. Try again."));
    } finally { setBusy(false); }
  }

  return <ScrollView style={[FITTED, { flexGrow: 0, backgroundColor: c.canvas }]} contentContainerStyle={{ padding: 20, paddingTop: 18, gap: 16 }}>
    <SheetHead title={`Did it go to ${name}?`} sub={providerName ? `Paid with ${providerName}, today` : "Paid today"} onClose={close} />
    <Receipt style={{ paddingHorizontal: 16, paddingTop: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Avatar name={payer} size={32} />
        <T kind="strong" style={{ flex: 1 }} lines={1}>To {payer}</T>
      </View>
      <View style={{ alignItems: "center", paddingVertical: 6 }}><BigAmount text={money(left, currency)} /></View>
      <Dashes gap={8} />
      {found.map((item) => <View key={item.share.id} style={{ flexDirection: "row", alignItems: "baseline", gap: 12, paddingVertical: 4 }}>
        <T kind="body" style={{ flex: 1 }} lines={1}>{item.expense.title}</T>
        <T kind="body" style={{ fontVariant: ["tabular-nums"] }}>{money(outstanding(item.share), currency)}</T>
      </View>)}
      <Dashes gap={8} />
      <T kind="label" muted>{gone ? "They’ve left, so these are recorded straight away." : `${name} confirms each bill on its own.`}</T>
    </Receipt>
    <ErrorText>{error}</ErrorText>
    <View style={{ gap: 6 }}>
      <Button size="lg" block label={gone ? "Record it" : `Yes, tell ${name}`} busy={busy} onPress={() => void yes()} />
      <TextLink centred muted label="Not yet" onPress={close} />
    </View>
  </ScrollView>;
}
