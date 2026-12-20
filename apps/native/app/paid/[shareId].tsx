import { useState } from "react";
import { PAY_PROVIDER_NAME } from "../../src/lib/payLinks";
import { View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { handBackSoon } from "../../src/lib/settled";
import { findShares, paidAllOutcome, paidOutcome, memberName, outstanding, payAllShares, pendingReport } from "../../src/lib/derive";
import { SheetDone } from "../../src/ui/settled";
import { firstName, joinAnd, money } from "../../src/lib/format";
import { failure, useApp } from "../../src/state";
import { Button, ErrorText, FITTED, T, tap } from "../../src/ui/kit";
import { Sheet } from "../../src/ui/sheet";
import { swapSheet } from "../../src/ui/origin";
import { useTheme } from "../../src/ui/theme";

/**
 * Asked on coming back from a pay link: did the money go? Yes tells the
 * person you paid the whole share today, with the app you used as the
 * reference. They still confirm it before anything changes.
 */
function PaidBody({ close }: { close: () => void }) {
  const { c } = useTheme();
  const router = useRouter();
  const { shareId, provider = "" } = useLocalSearchParams<{ shareId: string; provider?: string }>();
  const { snapshots, today, reportPayment, user } = useApp();
  // "PayPal", not the "paypal" the link carries.
  const providerName = (PAY_PROVIDER_NAME as Record<string, string>)[provider] ?? provider;
  const [finished, setFinished] = useState<{ title: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const found = snapshots.flatMap((snapshot) => snapshot.expenses.flatMap((expense) => expense.shares
    .filter((share) => share.id === shareId).map((share) => ({ snapshot, expense, share }))))[0];
  const left = found ? outstanding(found.share) : 0;
  if (finished) return <SheetDone title={finished.title} body={finished.body} onDone={close} />;
  if (!found || !left || pendingReport(found.share)) {
    return <View style={[FITTED, { padding: 24, gap: 14, backgroundColor: c.canvas }]}>
      <T kind="title">{found && pendingReport(found.share) ? "Already recorded" : "Nothing left to pay"}</T>
      <Button label="Close" variant="secondary" onPress={close} />
    </View>;
  }
  const { snapshot, expense } = found;
  const name = firstName(memberName(snapshot, expense.paidByUserId));
  const amount = money(left, snapshot.commune.currency);

  async function yes() {
    setBusy(true); setError("");
    try {
      await reportPayment(snapshot.commune.id, shareId, left, today, provider || null);
      tap("success");
      const end = paidOutcome(snapshot, user?.id ?? "", shareId, expense.paidByUserId, name, left, 0);
      if (await handBackSoon({ id: shareId, ...end })) close(); else setFinished(end);
    } catch (cause) {
      setError(failure(cause, "Couldn’t record it. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return <View style={[FITTED, { padding: 20, paddingTop: 22, gap: 16, backgroundColor: c.canvas }]}>
    <View style={{ gap: 4 }}>
      <T kind="title" accessibilityRole="header">Did {amount} go to {name}?</T>
      <T kind="body" muted>{expense.title}{provider ? ` · paid with ${providerName}, today` : ""}</T>
    </View>
    <T kind="body" muted>{provider ? `You opened ${providerName} a moment ago. ` : ""}If it went through, tell {name} so they can confirm it.</T>
    <ErrorText>{error}</ErrorText>
    <View style={{ gap: 10 }}>
      <Button size="lg" block label={`Yes, tell ${name}`} busy={busy} onPress={() => void yes()} />
      <Button size="lg" block variant="secondary" label="Paid a different amount" disabled={busy} onPress={() => { swapSheet(); router.replace(`/record/${shareId}`); }} />
      <Button size="lg" block variant="quiet" label="Not yet" disabled={busy} onPress={close} />
    </View>
    <T kind="note" muted>Your share stays open until {name} confirms they received it.</T>
  </View>;
}

/**
 * The same question after paying someone several bills at once. Yes tells
 * them about each bill on its own, so each is confirmed (or not) by itself.
 */
function PaidAllBody({ close }: { close: () => void }) {
  const { c } = useTheme();
  const { shareId = "", provider = "" } = useLocalSearchParams<{ shareId: string; provider?: string }>();
  const { snapshots, today, reportPayment, settle } = useApp();
  const providerName = (PAY_PROVIDER_NAME as Record<string, string>)[provider] ?? provider;
  const [finished, setFinished] = useState<{ title: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ids = shareId.split(",").filter(Boolean);
  const found = payAllShares(snapshots, ids);
  if (finished) return <SheetDone title={finished.title} body={finished.body} onDone={close} />;
  if (!found.length) {
    const told = findShares(snapshots, ids).some((item) => pendingReport(item.share));
    return <View style={[FITTED, { padding: 24, gap: 14, backgroundColor: c.canvas }]}>
      <T kind="title">{told ? "Already recorded" : "Nothing left to pay"}</T>
      <Button label="Close" variant="secondary" onPress={close} />
    </View>;
  }
  const { snapshot, expense } = found[0];
  const currency = snapshot.commune.currency;
  const name = firstName(memberName(snapshot, expense.paidByUserId));
  const left = found.reduce((sum, item) => sum + outstanding(item.share), 0);
  const amount = money(left, currency);

  async function yes() {
    setBusy(true); setError("");
    const end = paidAllOutcome(settle, found.map((item) => item.share.id), expense.paidByUserId, name, currency, left);
    let told = 0;
    try {
      // One report per bill, each with its own request id, so a retry never doubles one.
      for (const item of found) {
        await reportPayment(item.snapshot.commune.id, item.share.id, outstanding(item.share), today, provider || null, name);
        told += 1;
      }
      tap("success");
      setFinished(end);
    } catch (cause) {
      setError(told ? `Told ${name} about ${told} of ${found.length} bills. Try again for the rest.` : failure(cause, "Couldn’t record it. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return <View style={[FITTED, { padding: 20, paddingTop: 22, gap: 16, backgroundColor: c.canvas }]}>
    <View style={{ gap: 4 }}>
      <T kind="title" accessibilityRole="header">Did {amount} go to {name}?</T>
      <T kind="body" muted>{joinAnd(found.map((item) => item.expense.title))}</T>
    </View>
    <T kind="body" muted>{provider ? `You opened ${providerName} a moment ago. ` : ""}If it went through, tell {name} to confirm each bill.</T>
    <ErrorText>{error}</ErrorText>
    <View style={{ gap: 10 }}>
      <Button size="lg" block label={`Yes, tell ${name}`} busy={busy} onPress={() => void yes()} />
      <Button size="lg" block variant="quiet" label="Not yet" disabled={busy} onPress={close} />
    </View>
    <T kind="note" muted>Each bill stays open until {name} confirms they received it.</T>
  </View>;
}

export default function Paid() {
  const router = useRouter();
  const { shareId = "" } = useLocalSearchParams<{ shareId: string }>();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  const close = () => setClosing(true);
  return <Sheet closing={closing} onClosed={leave}>{shareId.includes(",") ? <PaidAllBody close={close} /> : <PaidBody close={close} />}</Sheet>;
}
