import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { handBackSoon } from "../../src/lib/settled";
import { leftFrom, memberName, pendingReport } from "../../src/lib/derive";
import { SheetDone } from "../../src/ui/settled";
import { addDays, firstName, money, shortDate } from "../../src/lib/format";
import { splitReference } from "../../src/lib/reference";
import { failure, useApp } from "../../src/state";
import { BigAmount, SheetHead } from "../../src/ui/form";
import { Avatar, Button, ErrorText, T, TextLink, tap, FITTED } from "../../src/ui/kit";
import { Dashes, Receipt } from "../../src/ui/receipt";
import { Sheet } from "../../src/ui/sheet";
import { useToast } from "../../src/ui/toast";
import { useTheme } from "../../src/ui/theme";

/**
 * "Jordan says they've paid you". You look at your own account, then confirm
 * it or say it hasn't arrived. Commune never moves money; confirming records
 * it against their share.
 */
function ConfirmBody({ close }: { close: () => void }) {
  const { c } = useTheme();
  const toast = useToast();
  const { reportId } = useLocalSearchParams<{ reportId: string }>();
  const { snapshots, today, resolveReport, user } = useApp();
  const [finished, setFinished] = useState<{ title: string; body: string } | null>(null);
  const [busy, setBusy] = useState<"" | "confirm" | "decline">("");
  const [error, setError] = useState("");
  const live = snapshots.flatMap((snapshot) => snapshot.expenses.flatMap((expense) => expense.shares
    .filter((share) => pendingReport(share)?.id === reportId).map((share) => ({ snapshot, expense, share, report: pendingReport(share)! }))))[0];
  // Kept from when the sheet opened, so answering doesn't blank it while it closes.
  const [first] = useState(live);
  const found = live ?? first;
  if (finished) return <SheetDone title={finished.title} body={finished.body} onDone={close} />;
  if (!found) {
    return <View style={[FITTED, { padding: 24, gap: 14, backgroundColor: c.canvas }]}>
      <T kind="title">Already sorted</T>
      <T kind="body" muted>This payment has been confirmed or answered already.</T>
      <Button label="Close" variant="secondary" onPress={close} />
    </View>;
  }
  const { snapshot, expense, share, report } = found;
  const currency = snapshot.commune.currency;
  const full = memberName(snapshot, share.userId);
  const name = firstName(full);
  const amount = money(report.amountMinor, currency);
  const { how, note } = splitReference(report.reference);
  const when = report.sentOn === today ? "Today" : report.sentOn === addDays(today, -1) ? `Yesterday, ${shortDate(report.sentOn)}` : shortDate(report.sentOn);

  async function answer(decision: "confirm" | "decline") {
    setBusy(decision); setError("");
    try {
      if (decision === "confirm") {
        await resolveReport(snapshot.commune.id, report.id, "confirm");
        tap("success");
        const rest = leftFrom(snapshot, user?.id ?? "", share.userId, share.id) + Math.max(0, share.amountMinor - share.settledMinor - report.amountMinor);
        const end = rest > 0
          ? { title: "Confirmed.", body: `${name}’s ${amount} is recorded against their share. They still owe you ${money(rest, currency)}.` }
          : { title: `All square with ${name}.`, body: `${name}’s ${amount} is recorded. Nothing is owed between you in ${snapshot.commune.name}.` };
        if (await handBackSoon({ id: report.id, ...end })) close(); else setFinished(end);
        return;
      }
      await resolveReport(snapshot.commune.id, report.id, "decline", "Not received yet");
      toast(`${name} will see it hasn’t arrived.`);
      close();
    } catch (cause) {
      setError(failure(cause, decision === "confirm" ? "Couldn’t confirm it. Try again." : "Couldn’t send that. Try again."));
    } finally { setBusy(""); }
  }

  // The payment as a slip: who it is from, the amount, and only what they said about it, on one line.
  return <ScrollView style={[FITTED, { flexGrow: 0, backgroundColor: c.canvas }]} contentContainerStyle={{ padding: 20, paddingTop: 18, gap: 16 }}>
    <SheetHead title={`${name} says they’ve paid`} sub={`${expense.title} · ${snapshot.commune.name}`} onClose={close} />
    <Receipt style={{ paddingHorizontal: 16, paddingTop: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Avatar name={full} size={32} />
        <T kind="strong" style={{ flex: 1 }} lines={1}>From {full}</T>
      </View>
      <View style={{ alignItems: "center", gap: 2, paddingVertical: 6 }}>
        <BigAmount text={amount} />
        <T kind="label" muted lines={1}>{[how, when, note].filter(Boolean).join(" · ")}</T>
      </View>
      <Dashes gap={10} />
      <T kind="label" muted>Check your account before you confirm.</T>
    </Receipt>
    <ErrorText>{error}</ErrorText>
    <View style={{ gap: 6 }}>
      <Button size="lg" block label="Confirm it arrived" busy={busy === "confirm"} disabled={busy === "decline"} onPress={() => void answer("confirm")} />
      <TextLink centred muted label="It hasn’t arrived yet" onPress={() => { if (!busy) void answer("decline"); }} />
    </View>
  </ScrollView>;
}

export default function Confirm() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return <Sheet closing={closing} onClosed={leave}><ConfirmBody close={() => setClosing(true)} /></Sheet>;
}
