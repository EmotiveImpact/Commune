import { useState } from "react";
import { Check, Clock3 } from "lucide-react";
import { formatDay } from "@commune/core";
import { useApp } from "../state";
import { money, type LiveExpenseRow, type Receipt, type Share } from "../live/model";
import { billPeople, outstanding, pendingReport, statusFor, type BillPerson } from "../data/standing";
import { firstName, longDate, weekdayShort } from "../data/words";
import { reminderEligibility } from "../data/reminders";
import { isoFromDate, todayIso } from "../data/operations";
import { DayPage, Face, Row, RowButton, RowList, State } from "../ui/rows";
import { Slip, Stamp } from "../ui/Slip";
import { PayPrimary } from "../ui/PayLinks";
import { ReminderAllowanceNotice } from "../ui/ReminderUsage";
import { ReminderFlowDialog, useReminderFlow } from "../ui/ReminderConfirm";
import { LatestReportAnswer, useReceiptActions } from "../ui/Receipts";
import { WhatsAppShare } from "../ui/WhatsAppShare";
import { appLink, billMessage } from "../data/whatsapp";
import { addressOf } from "../nav";
import { KeptReceipt } from "../receipts/KeptReceipt";
import { describeChanges, useExpenseChange } from "../ui/ExpenseChange";
import "./Bill.css";

const dayOf = (at: string) => isoFromDate(new Date(at));

/** What someone has done about their share, in the words under their name. */
function wordsFor(person: BillPerson, payerName: string, today: string): string {
  const to = payerName === "You" ? "you" : payerName;
  if (person.state === "paid") return `Paid ${to} back${person.on ? ` · ${formatDay(person.on, today)}` : ""}`;
  if (person.state === "sent") return `Sent${person.on ? ` ${formatDay(person.on, today)}` : ""}, ${to === "you" ? "to confirm" : "unconfirmed"}`;
  return person.late ? "Overdue" : person.leftMinor < person.amountMinor ? "Part paid" : "Still to pay";
}

type HistoryLine = { key: string; at: string; day: string; text: string; note?: string; undo?: { receipt: Receipt; debtorName: string; debtorId: string } };

/**
 * One bill (apps/native/app/expense/[id].tsx): what it is, a slip with your
 * share, everyone on it and how much has come back, what has happened to it,
 * and one button for what you would do next.
 */
export function Bill() {
  const { selectedExpense } = useApp();
  return selectedExpense ? <BillPage key={selectedExpense.id} bill={selectedExpense} /> : <p className="r-note">That bill isn’t in this commune.</p>;
}

function BillPage({ bill }: { bill: LiveExpenseRow }) {
  const { hub, snapshots, session, reminderTargets, reminderUsage, sentReminders, sendReminder, personName } = useApp();
  const reminder = useReminderFlow(sendReminder);
  const [message, setMessage] = useState("");
  // Opened from this bill: the toast needs no View.
  const receipts = useReceiptActions(setMessage, { view: false });
  const fullName = (userId: string) => personName(userId, "A former member");
  const change = useExpenseChange(fullName, setMessage);
  const snapshot = snapshots[hub.id];
  if (!snapshot) return null;

  const today = todayIso();
  const viewer = session?.userId ?? "";
  const currency = hub.currency;
  const amountOf = (minor: number) => money(minor, currency);
  const voided = Boolean(bill.voidedAt);
  const iPaid = bill.paidByUserId === viewer;
  const mine = bill.shares.find((share) => share.userId === viewer);
  const myReport = mine && !iPaid ? pendingReport(mine) : null;
  const iOwe = !voided && !iPaid && Boolean(mine) && outstanding(mine!) > 0;
  const back = billPeople(bill, snapshot, viewer, today);
  // Someone who has left is named as such wherever they appear.
  const shortName = (userId: string) => {
    if (userId === viewer) return "You";
    const full = personName(userId, "A former member", { left: true });
    return full.startsWith("A former") ? full : `${firstName(full)}${full.endsWith("(left)") ? " (left)" : ""}`;
  };
  const payer = shortName(bill.paidByUserId);
  const payerShare = bill.shares.find((share) => share.userId === bill.paidByUserId)?.amountMinor ?? 0;
  const yourShare = Boolean(mine) && !iPaid;
  const status = statusFor(bill.dueOn, today);
  const due = bill.dueOn ? `Due ${weekdayShort(bill.dueOn)} ${formatDay(bill.dueOn, today)}` : "No due date";
  const everyone = back.people.length > 0 && back.backCount === back.people.length;
  const shareOf = (person: BillPerson) => bill.shares.find((share) => share.id === person.shareId)!;
  // Once the payer has left, whoever recorded their own payment is the one who can take it back.
  const payerLeft = !snapshot.members.some((member) => member.userId === bill.paidByUserId && member.active !== false);
  const canReverse = (undo: NonNullable<HistoryLine["undo"]>) => !voided && (iPaid || payerLeft && undo.receipt.recordedBy === viewer && undo.debtorId === viewer);
  const canChange = !voided && (iPaid || hub.role === "admin");
  const act = (run: () => void) => () => { setMessage(""); run(); };

  // The first payment waiting for you is the page's button; any others keep theirs on their own line.
  const sent = iPaid && !voided ? back.people.filter((person) => person.state === "sent") : [];
  const answer = (person: BillPerson, decision: "confirm" | "decline") => act(() => {
    const report = pendingReport(shareOf(person));
    if (report) receipts.answer({ report, debtorName: fullName(person.userId), expenseName: bill.name, currency, decision });
  });
  const target = iOwe && mine && !myReport ? {
    shareId: mine.id, payerName: personName(bill.paidByUserId, "the bill payer"), payerId: bill.paidByUserId, expenseName: bill.name,
    outstandingMinor: outstanding(mine), currency, communeId: hub.id, expenseId: bill.id,
  } : null;

  function actionsFor(person: BillPerson) {
    if (!iPaid || voided || person.state === "paid") return null;
    const name = fullName(person.userId);
    if (person.state === "sent") return <div className="c-slip-more">
      {person === sent[0] ? null : <button className="r-link is-quiet" type="button" disabled={receipts.busy} onClick={answer(person, "confirm")}>Confirm {amountOf(pendingReport(shareOf(person))!.amountMinor)}{" "}<span className="c-visually-hidden">received from {name}</span></button>}
      <button className="r-link is-quiet" type="button" disabled={receipts.busy} onClick={answer(person, "decline")}>Not received{" "}<span className="c-visually-hidden">from {name}</span></button>
    </div>;
    const nudge = reminderEligibility({ kind: "nudge", recipientId: person.userId, usage: reminderUsage, sent: sentReminders, dueOn: bill.dueOn,
      target: reminderTargets.find((item) => item.kind === "nudge" && item.sourceId === person.shareId) });
    return <div className="c-slip-more">
      {nudge.canSend ? <button className="r-link is-quiet" type="button" onClick={act(() => reminder.open({ kind: "nudge", sourceId: person.shareId, recipientId: person.userId,
        name: personName(person.userId, "your housemate"), subject: bill.name, amount: amountOf(person.leftMinor), dueOn: bill.dueOn }))}>Nudge{" "}<span className="c-visually-hidden">{name}</span></button> : null}
      <button className="r-link is-quiet" type="button" onClick={act(() => receipts.record({ shareId: person.shareId, debtorName: name, expenseName: bill.name,
        shareMinor: person.amountMinor, outstandingMinor: person.leftMinor, currency }))}>Confirm received{" "}<span className="c-visually-hidden">from {name}</span></button>
      {nudge.reason ? <p>{nudge.reason}</p> : null}
    </div>;
  }

  const history = historyOf(bill, { shortName, fullName, amountOf, today, currency });
  const backTo = back.payerName === "You" ? "you" : payer;
  const who = back.people[0] ? shortName(back.people[0].userId) : "";
  const backLine = everyone ? (back.people.length === 1 ? `${who === "You" ? "You have" : `${who} has`} paid ${backTo} back` : `Everyone has paid ${backTo} back`)
    : back.people.length === 1 ? `${who === "You" ? "You haven’t" : `${who} hasn’t`} paid ${backTo} back yet`
      : `${back.backCount} of ${back.people.length} have paid ${backTo} back`;

  return <div className="c-bill">
    <header className="c-bill-head">
      {bill.dueOn ? <DayPage iso={bill.dueOn} today={today} /> : null}
      <div>
        <h3>{bill.name}</h3>
        <p>{hub.name}{bill.category ? ` · ${bill.category}` : ""}</p>
      </div>
      {voided ? null : <WhatsAppShare label={`Share ${bill.name} to WhatsApp`} text={billMessage({
        title: bill.name, amount: amountOf(bill.amountMinor), payerName: personName(bill.paidByUserId, bill.paidBy), communeName: hub.name,
        due: bill.dueOn ? formatDay(bill.dueOn, today) : undefined,
        // Each share is said only when everyone's is the same.
        shareAmount: bill.shares.length > 1 && bill.shares.every((share) => share.amountMinor === bill.shares[0].amountMinor) ? amountOf(bill.shares[0].amountMinor) : undefined,
        link: appLink(addressOf("expenses", { window: "expense", record: bill.id, commune: hub.id })),
      })} />}
    </header>
    {voided ? <p className="r-note c-bill-voided" role="note">Voided by {fullName(bill.voidedBy ?? "")} on {formatDay(dayOf(bill.voidedAt!), today)}: {bill.voidReason}. It no longer counts towards what anyone owes.</p> : null}

    <Slip>
      <p className="c-slip-label">{yourShare ? "Your share" : "Total"}</p>
      <div className="c-slip-top">
        <strong className="c-slip-amount">{amountOf(yourShare ? mine!.amountMinor : bill.amountMinor)}</strong>
        {everyone && !voided ? <Stamp /> : null}
      </div>
      {voided ? null : myReport ? <div className="c-slip-top">
        <State text={`Sent, waiting for ${payer}`} />
        <button className="r-link is-quiet" type="button" disabled={receipts.busy} onClick={act(() => void receipts.withdraw(myReport))}>Withdraw{" "}<span className="c-visually-hidden">the {amountOf(myReport.amountMinor)} you said you sent</span></button>
      </div> : iOwe ? <State text={!bill.dueOn ? status.text : status.tone === "plain" ? due : `${due} · ${status.text}`} tone={status.tone} />
        : <State text={due} />}
      {iOwe && mine && mine.settledMinor > 0 ? <p className="c-slip-label">{amountOf(mine.settledMinor)} paid, {amountOf(outstanding(mine))} still to pay</p> : null}
      {iOwe && mine ? <LatestReportAnswer share={mine} currency={currency} viewerId={viewer} names={shortName} /> : null}
      <hr />
      <ul className="c-slip-lines" aria-label="Who shares it">
        <li className="c-slip-line">
          <Face userId={bill.paidByUserId} name={fullName(bill.paidByUserId)} communeId={hub.id} />
          <span className="c-slip-who"><strong>{payer}</strong><span>Paid the bill{bill.createdAt ? ` · ${formatDay(dayOf(bill.createdAt), today)}` : ""}</span></span>
          <span className="r-amount is-muted">{amountOf(payerShare)}</span>
        </li>
        {back.people.map((person) => <li className="c-slip-line" key={person.shareId} data-row="" data-flip="">
          <span className="c-slip-face"><Face userId={person.userId} name={person.fullName} communeId={hub.id} />
            {person.state === "owes" ? null : <i className={`is-${person.state}`} aria-hidden="true">{person.state === "paid" ? <Check size={9} strokeWidth={3.4} /> : <Clock3 size={9} strokeWidth={2.8} />}</i>}</span>
          <span className="c-slip-who"><strong>{shortName(person.userId)}</strong>
            <span className={voided ? undefined : person.state === "owes" ? person.late ? "is-late" : undefined : `is-${person.state}`}>{voided ? "Not counted" : wordsFor(person, payer, today)}</span></span>
          <span className={`r-amount${person.state === "paid" ? " is-muted" : ""}`}>{amountOf(person.state === "paid" ? person.amountMinor : person.leftMinor)}</span>
          {actionsFor(person)}
        </li>)}
      </ul>
      <hr />
      {yourShare ? <p className="c-slip-total"><span>Total</span><span>{amountOf(bill.amountMinor)}</span></p> : null}
      {back.people.length && !voided ? <div className="c-slip-back">
        <p>{backLine}</p>
        <span className="c-slip-bar" aria-hidden="true"><i style={{ width: `${back.dueMinor ? Math.round((back.backMinor / back.dueMinor) * 100) : 0}%` }} /></span>
        <p>{amountOf(back.backMinor)} of {amountOf(back.dueMinor)} back</p>
      </div> : null}
    </Slip>

    {iPaid && !voided && back.people.some((person) => person.state === "owes") ? <ReminderAllowanceNotice usage={reminderUsage} /> : null}
    {message ? <p className="r-note" role="status">{message}</p> : null}

    <KeptReceipt key={bill.id} expenseId={bill.id} title={bill.name} currency={currency} />

    {history.length ? <section className="r-section is-tight">
      <h3 className="r-kicker" id="bill-history">History</h3>
      <RowList labelledBy="bill-history" className="c-bill-history">{history.map((line) => <Row key={line.key} title={line.text} meta={line.note ? <span>{line.note}</span> : undefined}
        right={<>{line.undo && canReverse(line.undo) ? <button className="r-link is-quiet" type="button" onClick={act(() => receipts.reverse({ receipt: line.undo!.receipt, debtorName: line.undo!.debtorName, own: line.undo!.debtorId === viewer, expenseName: bill.name, currency }))}>Reverse</button> : null}
          <time dateTime={line.day} title={longDate(line.day)}>{formatDay(line.day, today)}</time></>} />)}</RowList>
    </section> : null}

    {canChange ? <div className="c-bill-links">
      <button className="r-link is-quiet" type="button" onClick={act(() => change.correct(bill.id))}>Edit bill</button>
      <button className="r-link is-quiet" type="button" onClick={act(() => change.void(bill.id))}>Void bill</button>
    </div> : null}

    {target ? <div className="c-bill-dock"><PayPrimary target={target} busy={receipts.busy}
      onPay={act(() => receipts.pay(target))} onTell={act(() => receipts.report(target))} onOpened={(link) => receipts.opened(target, link)} /></div>
      : sent.length ? <div className="c-bill-dock">
        <RowButton variant="primary" size="lg" block disabled={receipts.busy} onClick={answer(sent[0], "confirm")}>Confirm {shortName(sent[0].userId)}’s {amountOf(pendingReport(shareOf(sent[0]))!.amountMinor)}</RowButton>
      </div> : null}

    <ReminderFlowDialog flow={reminder} usage={reminderUsage} link={appLink(addressOf("settle", { commune: hub.id }))} />
    {receipts.dialogs}
    {change.dialogs}
  </div>;
}

/**
 * Everything that has happened to a bill, newest first: added, each payment
 * someone said they sent and what came of it, every repayment (a reversed one
 * stays, with why), and each correction with who made it and the reason.
 */
function historyOf(bill: LiveExpenseRow, { shortName, fullName, amountOf, today, currency }: {
  shortName: (userId: string) => string; fullName: (userId: string) => string; amountOf: (minor: number) => string; today: string; currency: Parameters<typeof money>[1];
}): HistoryLine[] {
  const by = (userId: string | null) => userId ? shortName(userId) : "Someone";
  const lines: HistoryLine[] = [];
  if (bill.createdAt) lines.push({ key: "added", at: bill.createdAt, day: dayOf(bill.createdAt), text: `${by(bill.paidByUserId)} added it` });
  const forShare = (share: Share) => {
    for (const report of share.paymentReports ?? []) {
      const name = by(report.reportedBy);
      lines.push({ key: `${report.id}-sent`, at: report.reportedAt, day: dayOf(report.reportedAt), text: `${name} said ${name === "You" ? "you" : "they"}’d sent ${amountOf(report.amountMinor)}`, note: report.reference ?? undefined });
      if (!report.resolvedAt || report.status === "pending" || report.status === "confirmed" && share.receipts?.length) continue;
      lines.push({ key: `${report.id}-done`, at: report.resolvedAt, day: dayOf(report.resolvedAt), note: report.note ?? undefined,
        text: report.status === "confirmed" ? `${by(report.resolvedBy)} confirmed ${amountOf(report.amountMinor)}` : report.status === "declined" ? `${by(report.resolvedBy)} said it hadn’t arrived`
          : report.status === "withdrawn" ? `${name} withdrew it` : "Closed without an answer" });
    }
    if (share.userId === bill.paidByUserId) return;
    for (const receipt of share.receipts ?? []) {
      const debtorName = fullName(share.userId);
      const reversed = receipt.reversedAt ? `Reversed by ${by(receipt.reversedBy)} on ${formatDay(dayOf(receipt.reversedAt), today)}: ${receipt.reversalReason}` : "";
      lines.push({ key: receipt.id, at: receipt.recordedAt, day: receipt.receivedOn, text: `${by(share.userId)} paid back ${amountOf(receipt.amountMinor)}`,
        note: [receipt.reference, reversed].filter(Boolean).join(" · ") || undefined, undo: receipt.reversedAt ? undefined : { receipt, debtorName, debtorId: share.userId } });
    }
  };
  bill.shares.forEach(forShare);
  for (const revision of bill.revisions) {
    const changes = revision.action === "voided" ? [] : describeChanges(revision.before, revision.after, fullName, currency);
    lines.push({ key: revision.id, at: revision.createdAt, day: dayOf(revision.createdAt), text: `${by(revision.actorId)} ${revision.action === "voided" ? "voided it" : "corrected it"}`,
      note: [revision.reason, ...changes].join(" · ") });
  }
  return lines.sort((a, b) => b.at.localeCompare(a.at));
}
