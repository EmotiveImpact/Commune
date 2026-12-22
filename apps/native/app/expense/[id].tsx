import { useState } from "react";
import { Image, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { Text } from "../../src/ui/text";
import { useLocalSearchParams, useRouter } from "expo-router";
import { billPeople, memberName, outstanding, pendingReport, statusFor } from "../../src/lib/derive";
import { dayDate, firstName, money, shortDate } from "../../src/lib/format";
import { useReceipts } from "../../src/receipts";
import { failure, useApp } from "../../src/state";
import { Body, Pad } from "../../src/ui/chrome";
import { Badge, Button, Cal, Kicker, Panel, Row, State, T, TextLink } from "../../src/ui/kit";
import { PaidBack } from "../../src/ui/billpeople";
import { Dashes, Receipt, ReceiptLine, Stamp } from "../../src/ui/receipt";
import { PayPrimary } from "../../src/ui/pay";
import { InPlaceCard, useInPlace } from "../../src/ui/settled";
import { ToastLift, useToast } from "../../src/ui/toast";
import { useTheme } from "../../src/ui/theme";
import { useRemind } from "../../src/ui/remind";
import { useCovers } from "../../src/ui/faces";
import { ItemsKept } from "../../src/ui/whohad";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChevronRight } from "lucide-react-native";
import { appLink, billMessage } from "../../src/lib/share";
import { WhatsAppButton } from "../../src/ui/whatsapp";

export default function ExpenseDetail() {
  const { c } = useTheme();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { snapshots, user, today, withdrawReport, waiting } = useApp();
  const [busy, setBusy] = useState(false);
  // Paid from the dock: the dock itself says All square, as in the opening flow.
  const place = useInPlace();
  const remindFor = useRemind();
  const router = useRouter();
  const coverOf = useCovers();
  const receipts = useReceipts();
  const receiptPhotos = receipts.photosOf(id ?? "");
  const receiptPhoto = receiptPhotos[0] ?? null;
  const keptItems = receipts.itemsOf(id ?? "");
  const snapshot = snapshots.find((item) => item.expenses.some((expense) => expense.id === id));
  const expense = snapshot?.expenses.find((item) => item.id === id);
  if (!snapshot || !expense) return <Body><Pad><T kind="body" muted>This expense is no longer here.</T></Pad></Body>;
  const currency = snapshot.commune.currency;
  const viewerId = user?.id ?? "";
  const payer = memberName(snapshot, expense.paidByUserId, viewerId);
  const mine = expense.shares.find((share) => share.userId === viewerId);
  const myReport = mine ? pendingReport(mine) : null;
  const iOwe = !!mine && expense.paidByUserId !== viewerId && outstanding(mine) > 0 && !myReport && !expense.voidedAt;
  const status = statusFor(expense.dueOn, today);
  // What happened to this bill, newest first: added, then each payment someone recorded and what came of it.
  const who = (userId: string | null) => { const name = userId ? memberName(snapshot, userId, viewerId) : "Someone"; return name === "You" ? "You" : firstName(name); };
  const history = [
    ...(expense.createdAt ? [{ key: "added", day: expense.createdAt.slice(0, 10), text: `${who(expense.paidByUserId)} added it` }] : []),
    ...expense.shares.flatMap((share) => (share.paymentReports ?? []).flatMap((report) => [
      { key: `${report.id}-sent`, day: report.reportedAt.slice(0, 10), text: `${who(report.reportedBy)} said ${who(report.reportedBy) === "You" ? "you" : "they"}’d sent ${money(report.amountMinor, currency)}` },
      ...(report.resolvedAt && report.status !== "pending" ? [{ key: `${report.id}-done`, day: report.resolvedAt.slice(0, 10),
        text: report.status === "confirmed" ? `${who(report.resolvedBy)} confirmed ${money(report.amountMinor, currency)}` : report.status === "declined" ? `${who(report.resolvedBy)} said it hadn’t arrived` : `${who(report.reportedBy)} withdrew it` }] : []),
    ])),
    ...(expense.voidedAt ? [{ key: "void", day: expense.voidedAt.slice(0, 10), text: "Voided" }] : []),
  ].sort((a, b) => b.day.localeCompare(a.day));
  const back = billPeople(expense, snapshot, viewerId, today);
  const iPaid = expense.paidByUserId === viewerId;
  // As in the who-paid sheet: a payment someone sent you waits for your Confirm; whoever still owes can be nudged.
  const sent = iPaid && !expense.voidedAt ? back.people.find((person) => person.state === "sent" && person.reportId) : undefined;
  // Only people who can be nudged today: the nudge sheet shows the same ones, so the button never opens onto "No one to nudge".
  const nudgeable = new Set(waiting.find((item) => item.expenseId === expense.id)?.debtors
    .filter((debtor) => debtor.canNudge && !debtor.nudgedToday && !debtor.pending).map((debtor) => debtor.shareId) ?? []);
  const owing = iPaid && !expense.voidedAt ? back.people.filter((person) => person.state === "owes" && nudgeable.has(person.shareId)) : [];
  const due = expense.dueOn ? `Due ${dayDate(expense.dueOn)}` : "No due date";
  const canEdit = !expense.voidedAt && (iPaid || snapshot.commune.role === "admin");
  const links = expense.voidedAt ? null : <View style={{ flexDirection: "row", justifyContent: "center", gap: 28 }}>
    <TextLink muted label="Remind me" accessibilityLabel={`Remind me about ${expense.title}`} onPress={remindFor(`expense:${expense.id}`, true)} />
    {canEdit ? <TextLink muted label="Edit bill" accessibilityLabel={`Edit ${expense.title}`} onPress={() => router.push(`/edit-expense/${expense.id}`)} /> : null}
  </View>;
  const allBack = back.people.length > 0 && back.backCount === back.people.length;
  // Whoever paid is on the slip too, with when, so the lines add up to the total.
  const payerLine = { name: payer === "You" ? "You" : firstName(payer), fullName: payer === "You" ? user?.name ?? "You" : payer,
    shareMinor: expense.shares.find((share) => share.userId === expense.paidByUserId)?.amountMinor ?? 0,
    words: `Paid the bill${expense.createdAt ? ` · ${shortDate(expense.createdAt.slice(0, 10))}` : ""}` };
  // The big number is your share when you owe part of it, otherwise the total; either way each amount is said once.
  const yourShare = !!mine && !iPaid;
  const historyPanel = history.length ? <View style={{ gap: 8 }}>
    <Kicker>History</Kicker>
    <Panel>{history.map((item, index) => <Row key={item.key} first={index === 0} title={<T kind="label">{item.text}</T>} right={<T kind="note" muted>{shortDate(item.day)}</T>} />)}</Panel>
  </View> : null;

  // The receipt it was added from: every photo of a long one. Photos stay on the phone that took them until Commune's server keeps photos.
  const parts = receiptPhotos.length;
  const receiptPanel = receiptPhoto ? <View style={{ gap: 8 }}>
    <Kicker>Receipt</Kicker>
    <Panel><Row first accessibilityLabel={`${parts > 1 ? `Receipt, ${parts} photos,` : "Receipt photo"} for ${expense.title}. Open it`} onPress={() => router.push(`/receipt-photo/${expense.id}`)}
      left={<View>
        <Image source={{ uri: receiptPhoto }} style={{ width: 40, height: 52, borderRadius: 6, backgroundColor: c.recessed }} />
        {parts > 1 ? <View style={{ position: "absolute", right: -6, bottom: -6, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, alignItems: "center", justifyContent: "center", backgroundColor: c.ink, borderWidth: 2, borderColor: c.surface }}>
          <T kind="note" style={{ color: c.surface, fontWeight: "600" }}>{parts}</T>
        </View> : null}
      </View>}
      title={parts > 1 ? "Receipt photos" : "Receipt photo"} meta={<T kind="label" muted>Only on this phone for now</T>} right={<ChevronRight size={18} color={c.ink2} />} /></Panel>
  </View> : null;

  // Who had what, for a bill split by item on this phone.
  const itemsPanel = keptItems ? <View style={{ gap: 8 }}>
    <Kicker>Who had what</Kicker>
    <Panel><ItemsKept record={keptItems} currency={currency} /></Panel>
    <T kind="label" muted>Only on this phone for now</T>
  </View> : null;

  async function withdraw() {
    if (!myReport) return;
    setBusy(true);
    try {
      await withdrawReport(snapshot!.commune.id, myReport.id);
      toast("Withdrawn. Your share is open again.");
    } catch (cause) {
      toast(failure(cause, "Couldn’t withdraw it."));
    } finally { setBusy(false); }
  }

  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <Body>
      <Pad>
        {/* The who-paid sheet's faces, bar and one button, on a receipt: dotted lines, a total, a torn edge and a stamp once everyone has paid back. */}
        <View style={{ flexDirection: "row", gap: 14, alignItems: "center" }}>
          <Cal iso={expense.dueOn} today={today} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <T kind="title" accessibilityRole="header" lines={1}>{expense.title}</T>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
              <Image source={coverOf(snapshot.commune)} style={{ width: 14, height: 14, borderRadius: 4 }} />
              <T kind="label" muted lines={1}>{snapshot.commune.name} · {expense.category ?? "Other"}</T>
            </View>
          </View>
          {!expense.voidedAt ? <WhatsAppButton accessibilityLabel={`Share ${expense.title} to WhatsApp`} text={billMessage({
            title: expense.title, amount: money(expense.amountMinor, currency), communeName: snapshot.commune.name,
            payerName: memberName(snapshot, expense.paidByUserId),
            due: expense.dueOn ? shortDate(expense.dueOn) : undefined,
            shareAmount: expense.shares.length > 1 && expense.shares.every((share) => share.amountMinor === expense.shares[0].amountMinor) ? money(expense.shares[0].amountMinor, currency) : undefined,
            link: appLink(`/expenses/${expense.id}`, { commune: snapshot.commune.id }),
          })} /> : null}
        </View>
        {expense.voidedAt ? <Badge text="Voided" /> : null}
        <Receipt style={{ paddingHorizontal: 22, paddingTop: 22 }}>
          <T kind="label" muted>{yourShare ? "Your share" : "Total"}</T>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <Text accessibilityRole="header" style={{ fontSize: 44, lineHeight: 48, fontWeight: "500", letterSpacing: -1.2, color: c.ink, fontVariant: ["tabular-nums"] }}>{money(yourShare ? mine.amountMinor : expense.amountMinor, currency)}</Text>
            {allBack ? <Stamp /> : null}
          </View>
          {myReport ? <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <State text={`Sent, waiting for ${firstName(payer)}`} lines={1} />
            <TextLink muted label="Withdraw" accessibilityLabel={`Withdraw the ${money(myReport.amountMinor, currency)} you said you sent`} onPress={() => { if (!busy) void withdraw(); }} />
          </View>
          : iOwe ? <State text={!expense.dueOn ? status.text : status.tone === "plain" ? due : `${due} · ${status.text}`} tone={status.tone} lines={1} />
          : <State text={due} lines={1} />}
          <Dashes gap={12} />
          <ReceiptLine payer={payerLine} currency={currency} payerName={back.payerName} />
          {back.people.map((person) => <ReceiptLine key={person.shareId} person={person} currency={currency} payerName={back.payerName} />)}
          <Dashes gap={12} />
          {yourShare ? <View style={{ flexDirection: "row", alignItems: "baseline", marginBottom: 12 }}>
            <T kind="strong" style={{ flex: 1 }}>Total</T>
            <T kind="strong" style={{ fontVariant: ["tabular-nums"] }}>{money(expense.amountMinor, currency)}</T>
          </View> : null}
          {back.people.length ? <PaidBack who={back} currency={currency} /> : null}
        </Receipt>
        {itemsPanel}
        {receiptPanel}
        {historyPanel}
        {links}
      </Pad>
    </Body>
    {(iOwe && mine) || place.done || sent || owing.length ? <View style={{ padding: 16, paddingTop: 10, paddingBottom: Math.max(insets.bottom, 16), gap: 8, backgroundColor: c.canvas }}>
      {/* v7's dock: the page fades into it instead of meeting a hard line. */}
      <Svg pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: -28, height: 28 }} width="100%" height={28} preserveAspectRatio="none">
        <Defs><LinearGradient id="dockFade" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor={c.canvas} stopOpacity={0} /><Stop offset="1" stopColor={c.canvas} stopOpacity={1} /></LinearGradient></Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#dockFade)" />
      </Svg>
      <ToastLift />
      {!place.done && !iOwe && sent ? <Button size="lg" block label={`Confirm ${sent.name}’s ${money(sent.leftMinor, currency)}`} onPress={() => router.push(`/confirm/${sent.reportId}`)} />
        : !place.done && !iOwe && owing.length ? <Button size="lg" block variant="secondary" label={owing.length === 1 ? `Nudge ${owing[0].name}` : `Nudge ${owing.length} people`} onPress={() => router.push(`/nudge/${expense.id}`)} />
        : place.done || !mine ? place.done ? <InPlaceCard done={place.done} /> : null : <PayPrimary onStart={() => place.claim(mine.id)} target={{ shareId: mine.id, communeId: snapshot.commune.id, payerId: expense.paidByUserId, payerName: memberName(snapshot, expense.paidByUserId), amountMinor: outstanding(mine), currency, title: expense.title }} />}
    </View> : null}
  </View>;
}
