import { handBackSoon } from "../../src/lib/settled";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { memberName } from "../../src/lib/derive";
import { firstName, joinAnd, money, word } from "../../src/lib/format";
import { failure, useApp } from "../../src/state";
import { SheetHead } from "../../src/ui/form";
import { Dashes, Receipt, SlipLine } from "../../src/ui/receipt";
import { Button, ErrorText, T, tap, FITTED } from "../../src/ui/kit";
import { Sheet } from "../../src/ui/sheet";
import { useToast } from "../../src/ui/toast";
import { useTheme } from "../../src/ui/theme";

/**
 * Nudge the people who still owe on an expense you paid: choose who, see the
 * reminder they'll get, then send it. Nobody is nudged until you press Send.
 */
function NudgeBody({ close }: { close: () => void }) {
  const { c } = useTheme();
  const toast = useToast();
  const { expenseId } = useLocalSearchParams<{ expenseId: string }>();
  const { waiting, snapshots, user, nudge } = useApp();
  const entry = waiting.find((item) => item.expenseId === expenseId);
  // Kept from when the sheet opened, so sending doesn't empty it while it closes.
  const [open] = useState(() => entry?.debtors.filter((debtor) => debtor.canNudge && !debtor.nudgedToday && !debtor.pending) ?? []);
  const [chosen, setChosen] = useState<string[]>(open.map((debtor) => debtor.shareId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!entry || !open.length) {
    return <View style={[FITTED, { padding: 24, gap: 14, backgroundColor: c.canvas }]}>
      <T kind="title">No one to nudge</T>
      <T kind="body" muted>Everyone has paid, said they’ve paid or been nudged today.</T>
      <Button label="Close" variant="secondary" onPress={close} />
    </View>;
  }
  const snapshot = snapshots.find((item) => item.commune.id === entry.communeId);
  const me = snapshot && user ? memberName(snapshot, user.id) : "You";
  const picked = open.filter((debtor) => chosen.includes(debtor.shareId));
  const sample = picked[0] ?? open[0];
  const skipped = entry.debtors.filter((debtor) => !open.some((item) => item.shareId === debtor.shareId));
  const label = picked.length === 1 ? `Nudge ${firstName(picked[0].name)}` : `Nudge ${picked.length < 10 ? word(picked.length) : picked.length} people`;
  const flip = (shareId: string) => { tap("select"); setChosen(chosen.includes(shareId) ? chosen.filter((id) => id !== shareId) : [...chosen, shareId]); };

  async function send() {
    setBusy(true); setError("");
    const sent: string[] = [];
    try {
      for (const debtor of picked) { await nudge(entry!.communeId, debtor.shareId); sent.push(firstName(debtor.name)); }
      tap("success");
      // Nudged from a row: the row itself says Sent, so the sheet just closes.
      if (await handBackSoon({ id: `nudge:${entry!.expenseId}`, title: "Sent.", body: `Nudged ${joinAnd(sent)}.`, replaces: entry!.key })) { close(); return; }
      toast(`Nudged ${joinAnd(sent)}.`);
      close();
    } catch (cause) {
      setError(failure(cause, sent.length ? `Nudged ${joinAnd(sent)}, but couldn’t send the rest.` : "Couldn’t send the nudge. Try again."));
    } finally { setBusy(false); }
  }

  // Who to nudge as lines on a slip, the same faces and ticks as Add a bill, then what they will see.
  return <ScrollView style={[FITTED, { flexGrow: 0, backgroundColor: c.canvas }]} contentContainerStyle={{ padding: 20, paddingTop: 18, gap: 16 }}>
    <SheetHead title="Send a nudge" sub={`${entry.title}${snapshot ? ` · ${snapshot.commune.name}` : ""}`} onClose={close} />
    <Receipt style={{ paddingHorizontal: 16, paddingTop: 14 }}>
      {open.map((debtor) => {
        const on = chosen.includes(debtor.shareId);
        return <SlipLine key={debtor.shareId} fullName={debtor.name} name={firstName(debtor.name)} words={`Owes you ${money(debtor.amountMinor, entry.currency)}`} on={on}
          label={`${firstName(debtor.name)}, ${on ? "will be nudged" : "won’t be nudged"}`} onToggle={() => flip(debtor.shareId)} />;
      })}
      {skipped.length ? <T kind="label" muted>{joinAnd(skipped.map((debtor) => firstName(debtor.name)))} {skipped.length === 1 ? "isn’t" : "aren’t"} here: nudged today or said they’ve paid.</T> : null}
      <Dashes gap={10} />
      <T kind="label" muted>They’ll see</T>
      <View style={{ padding: 12, borderRadius: 12, backgroundColor: c.canvas, gap: 2 }}>
        <T kind="strong">A reminder from {me}</T>
        <T kind="label">{me} reminded you about your {money(sample.amountMinor, entry.currency)} share for {entry.title}.</T>
      </View>
    </Receipt>
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label={label} busy={busy} disabled={!picked.length} onPress={() => void send()} />
  </ScrollView>;
}

export default function Nudge() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return <Sheet closing={closing} onClosed={leave}><NudgeBody close={() => setClosing(true)} /></Sheet>;
}
