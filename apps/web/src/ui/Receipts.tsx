import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useApp } from "../state";
import { money, type CurrencyCode, type PaymentReport, type Receipt, type Share } from "../live/model";
import { moneyInputError, parseMoneyInput } from "../data/moneyInput";
import { addDays, todayIso } from "../data/operations";
import { newRequestId } from "../data/requestId";
import { commandFailure, UNCERTAIN_RETRY_SAFE } from "../data/commands";
import { formatReminderDay, formatTimestampDay } from "../data/reminders";
import { LIMITS } from "../data/limits";
import { Button, Dialog, Feedback, Field, useFormError } from "./components";
import { firstWord, showToast, type Toast } from "./Toast";
import { PaySheet } from "./PayLinks";
import { AmountField, PillSelect } from "./BillSlip";
import { Face } from "./rows";
import { Slip } from "./Slip";
import { HOW_LABEL, joinReference, noteRoom, type How } from "../data/paymentReference";
import { PAY_PROVIDER_NAME, type PayLink } from "../data/payLinks";

export const RECEIPT_REFERENCE_MAX = 80;
// communeId names the commune the share is in, when that may not be the open
// one (Home acts on every commune's payments); it is read again afterwards.
/** One bill of several owed to the same person, when they are settled together. */
export type SharePart = {
  shareId: string; expenseName: string; outstandingMinor: number;
  /** The commune this bill is in, when the bills are from more than one. */
  communeId?: string;
};
export type ReceiptTarget = {
  shareId: string; debtorName: string; expenseName: string;
  shareMinor: number; outstandingMinor: number; currency: CurrencyCode; communeId?: string;
  /** The expense, so the line that confirms it can offer View. */
  expenseId?: string;
  /** Every bill this covers, when it is more than one. The amounts above are then their total. */
  parts?: SharePart[];
};
export type ReversalTarget = {
  receipt: Receipt; debtorName: string; expenseName: string; currency: CurrencyCode;
};
export type PaymentReportTarget = {
  shareId: string; payerName: string; expenseName: string;
  outstandingMinor: number; currency: CurrencyCode; communeId?: string;
  /** The bill payer, so their pay links can be shown. */
  payerId?: string;
  /** Every bill this covers, when it is more than one. The amount above is then their total. */
  parts?: SharePart[];
};
export type ReportAnswerTarget = {
  report: PaymentReport; debtorName: string; expenseName: string; currency: CurrencyCode;
  decision: "confirm" | "decline"; communeId?: string;
  expenseId?: string;
};

/** The share's open "I've sent it" report, if any. */
export function pendingReport(share: Share): PaymentReport | undefined {
  return share.paymentReports?.find(report => report.status === "pending");
}

/** One line describing a report, for whichever side is reading it. */
export function reportSummary(report: PaymentReport, currency: CurrencyCode, reporter: string): string {
  return `${reporter} sent ${money(report.amountMinor, currency)} on ${formatReminderDay(report.sentOn)}${report.reference ? ` · ${report.reference}` : ""}`;
}

/** "Jordan's", or "James'" for a name ending in s. */
export function possessive(name: string): string {
  const first = firstWord(name);
  return /s$/i.test(first) ? `${first}’` : `${first}’s`;
}

/** The line once a repayment is recorded as received. No Undo: a confirmed payment is reversed from its history, with a reason. */
export function confirmedCopy(debtorName: string, amount: string, stillOutstanding: string | null): string {
  return `Confirmed. ${possessive(debtorName)} ${amount} is recorded as received.${stillOutstanding ? ` ${stillOutstanding} still outstanding.` : ""}`;
}

function useFieldIds() {
  const base = useId();
  return { amount: `${base}amount`, date: `${base}date`, reference: `${base}reference` };
}

/** The server applies the same rule; this only saves a round trip. */
export function unsafeReference(value: string): boolean {
  return /\d{8,}/.test(value.replace(/\s/g, ""));
}

/**
 * The payer records money received outside Commune against one share. The
 * amount defaults to everything outstanding, so a full confirmation is one
 * decision, and a smaller amount records a partial repayment.
 */
export function RecordReceiptDialog({ target, onClose, onRecorded }: {
  target: ReceiptTarget; onClose: () => void; onRecorded: (toast: Toast) => void;
}) {
  const { recordShareReceipt } = useApp();
  const [amount, setAmount] = useState((target.outstandingMinor / 100).toFixed(2));
  const [receivedOn, setReceivedOn] = useState(todayIso());
  const [reference, setReference] = useState("");
  const [pending, setPending] = useState(false);
  // An error about a field sits under it, is linked to it and takes focus.
  const { setError, invalid, message } = useFormError();
  const ids = useFieldIds();
  // After an unconfirmed attempt the fields lock, so a retry is the exact same
  // repayment and the server can recognise it instead of recording another.
  const [uncertain, setUncertain] = useState(false);
  // One id for this decision: every retry of this dialog reuses it.
  const requestId = useRef(newRequestId());
  const minor = parseMoneyInput(amount, target.currency);
  const after = minor !== null && minor <= target.outstandingMinor ? target.outstandingMinor - minor : null;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (minor === null) { setError(moneyInputError(amount, target.currency, "Enter the amount received, for example 25.00."), ids.amount); return; }
    if (minor > target.outstandingMinor) { setError(`Only ${money(target.outstandingMinor, target.currency)} is still outstanding on this share.`, ids.amount); return; }
    if (!receivedOn || receivedOn > todayIso()) { setError("Enter the date the money was received, not a future date.", ids.date); return; }
    if (unsafeReference(reference)) { setError("Leave out card or account numbers. A short note such as “bank transfer” is enough.", ids.reference); return; }
    setPending(true); setError("");
    try {
      const result = await recordShareReceipt(target.shareId, { amountMinor: minor, receivedOn, reference, requestId: requestId.current }, target.communeId);
      onRecorded({ text: result.duplicate
        ? `This repayment was already recorded. ${money(result.outstandingMinor, target.currency)} is outstanding from ${firstWord(target.debtorName)}.`
        : confirmedCopy(target.debtorName, money(minor, target.currency), result.outstandingMinor > 0 ? money(result.outstandingMinor, target.currency) : null) });
    } catch (cause) {
      const failure = commandFailure(cause, "Could not record the repayment.");
      if (!failure.rejected) setUncertain(true);
      // Once an attempt may have saved, a later refusal does not mean nothing was.
      setError(!failure.rejected ? UNCERTAIN_RETRY_SAFE
        : uncertain || /already used for a different/i.test(failure.message)
          ? "An earlier attempt may already have been recorded. Close this and check the repayment history before trying again."
          : `${failure.message.replace(/\.$/, "")}. Nothing was recorded.`);
    } finally {
      setPending(false);
    }
  }

  return <Dialog title={`Record a repayment from ${target.debtorName}`} pending={pending} onClose={onClose} className="c-receipt-dialog">
    <form onSubmit={event => void save(event)}>
      <p className="c-receipt-context">{target.expenseName} · {money(target.shareMinor, target.currency)} share · {money(target.outstandingMinor, target.currency)} outstanding</p>
      <Field label={`Amount received (${target.currency})`} hint="Change this to record part of the share.">
        <input id={ids.amount} type="text" inputMode="decimal" maxLength={LIMITS.money} value={amount} disabled={pending || uncertain} required
          onChange={event => setAmount(event.target.value)} {...invalid(ids.amount)} />
      </Field>
      {message(ids.amount)}
      <Field label="Date received">
        <input id={ids.date} type="date" value={receivedOn} max={todayIso()} disabled={pending || uncertain} required
          onChange={event => setReceivedOn(event.target.value)} {...invalid(ids.date)} />
      </Field>
      {message(ids.date)}
      <Field label="Reference (optional)" hint="Everyone in this commune can see it. Leave out card or account numbers.">
        <input id={ids.reference} type="text" maxLength={RECEIPT_REFERENCE_MAX} value={reference} disabled={pending || uncertain} placeholder="e.g. Bank transfer"
          onChange={event => setReference(event.target.value)} {...invalid(ids.reference)} />
      </Field>
      {message(ids.reference)}
      <p className="c-receipt-outcome" role="status">
        {after === null ? "Enter an amount up to what is outstanding."
          : after > 0 ? `After this entry: ${money(after, target.currency)} still outstanding.`
            : "After this entry: this share is settled."}
      </p>
      {message()}
      <div className="a-field-row">
        <Button variant="secondary" disabled={pending} onClick={onClose}>Cancel</Button>
        <Button type="submit" busy={pending}>{pending ? "Recording…" : `Record ${minor !== null && minor <= target.outstandingMinor ? money(minor, target.currency) : "repayment"} received`}</Button>
      </div>
      <p className="c-receipt-note">This records money you received outside Commune. It does not move money or send an email.</p>
    </form>
  </Dialog>;
}

/**
 * The member who owes says they have paid outside Commune. It is a claim the
 * bill payer answers; it never changes a balance by itself.
 */
export function ReportPaymentDialog({ target, onClose, onReported }: {
  target: PaymentReportTarget; onClose: () => void; onReported: (toast: Toast) => void;
}) {
  const { reportSharePayment } = useApp();
  const [amount, setAmount] = useState((target.outstandingMinor / 100).toFixed(2));
  const [sentOn, setSentOn] = useState(todayIso());
  const [reference, setReference] = useState("");
  const [how, setHow] = useState<How>("bank");
  const [picking, setPicking] = useState(false);
  const [noting, setNoting] = useState(false);
  const [pending, setPending] = useState(false);
  const { setError, invalid, message } = useFormError();
  const ids = useFieldIds();
  const [uncertain, setUncertain] = useState(false);
  const requestId = useRef(newRequestId());
  const minor = parseMoneyInput(amount, target.currency);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (minor === null) { setError(moneyInputError(amount, target.currency, "Enter the amount you sent, for example 25.00."), ids.amount); return; }
    if (minor > target.outstandingMinor) { setError(`Only ${money(target.outstandingMinor, target.currency)} is still outstanding on this share.`, ids.amount); return; }
    if (!sentOn || sentOn > todayIso()) { setError("Enter the date you sent the money, not a future date.", ids.date); return; }
    if (unsafeReference(reference)) { setError("Leave out card or account numbers. A short note such as “bank transfer” is enough.", ids.reference); return; }
    setPending(true); setError("");
    try {
      const result = await reportSharePayment(target.shareId, { amountMinor: minor, sentOn, reference: joinReference(how, reference), requestId: requestId.current }, target.communeId);
      // Recorded, and they know: the line names who confirms it next.
      onReported({ text: result.duplicate
        ? `Already recorded. ${firstWord(target.payerName)} will confirm your ${money(minor, target.currency)}.`
        : `Recorded. ${firstWord(target.payerName)} will confirm your ${money(minor, target.currency)}.` });
    } catch (cause) {
      const failure = commandFailure(cause, "Could not report the payment.");
      if (!failure.rejected) setUncertain(true);
      // Once an attempt may have saved, a later refusal does not mean nothing was.
      setError(!failure.rejected ? UNCERTAIN_RETRY_SAFE
        : uncertain || /already used for a different/i.test(failure.message)
          ? "An earlier attempt may already have been reported. Close this and check the bill before trying again."
          : `${failure.message.replace(/\.$/, "")}. Nothing was reported.`);
    } finally {
      setPending(false);
    }
  }

  const today = todayIso();
  const yesterday = addDays(today, -1);
  const name = firstWord(target.payerName);
  const over = minor !== null && minor > target.outstandingMinor;
  const left = minor === null ? 0 : target.outstandingMinor - minor;
  const locked = pending || uncertain;
  return <Dialog title={`Tell ${name} you’ve paid`} pending={pending} onClose={onClose} className="c-receipt-dialog c-tell">
    <form className="c-bill-form" noValidate onSubmit={event => void save(event)}>
      <p className="c-tell-about">{target.expenseName}</p>
      <Slip className="c-bill-slip">
        <p className="c-tell-to"><Face userId={target.payerId} name={target.payerName} size={32} communeId={target.communeId} /><strong>To {target.payerName}</strong></p>
        <AmountField id={ids.amount} label="Amount you sent" value={amount} onChange={setAmount} currency={target.currency} disabled={locked} {...invalid(ids.amount)}
          hint={<span className={over ? "is-late" : undefined}>{minor === null ? "Type what you sent" : over ? `More than the ${money(target.outstandingMinor, target.currency)} left on your share`
            : left ? `${money(left, target.currency)} still left after this` : "Your whole share"}</span>} />
        {message(ids.amount)}
        <hr />
        <div className="c-slip-pills">
          <PillSelect label="How you paid" text={how === "other" ? "Another way" : HOW_LABEL[how]} value={how} onChange={(next) => setHow(next as How)} disabled={locked}>
            <option value="bank">{HOW_LABEL.bank}</option><option value="cash">{HOW_LABEL.cash}</option><option value="other">Another way</option>
          </PillSelect>
          <PillSelect label="When you sent it" text={sentOn === today ? "Today" : sentOn === yesterday ? "Yesterday" : sentOn ? formatReminderDay(sentOn) : "Choose a date"} disabled={locked}
            value={picking ? "pick" : sentOn} onChange={(next) => { setPicking(next === "pick"); if (next !== "pick") setSentOn(next); }}>
            <option value={today}>Today</option><option value={yesterday}>Yesterday, {formatReminderDay(yesterday)}</option><option value="pick">Another day</option>
          </PillSelect>
          {noting ? null : <button className="c-pill-select" type="button" disabled={locked} onClick={() => setNoting(true)}>Add a note</button>}
        </div>
        {picking ? <label className="c-slip-date">Date you sent it<input id={ids.date} type="date" value={sentOn} max={today} disabled={locked} onChange={event => setSentOn(event.target.value)} {...invalid(ids.date)} /></label> : null}
        {message(ids.date)}
        {noting ? <label className="c-slip-date">Note<input id={ids.reference} type="text" autoFocus maxLength={noteRoom(how)} value={reference} disabled={locked} placeholder="What you put on the payment"
          onChange={event => setReference(event.target.value)} {...invalid(ids.reference)} /><small>Everyone in the commune can see it.</small></label> : null}
        {message(ids.reference)}
        <hr />
        <p className="c-slip-label">{name} confirms it before anything changes.</p>
      </Slip>
      {message()}
      <div className="c-bill-form-foot">
        <button className="r-btn is-md is-secondary is-cancel" type="button" disabled={pending} onClick={onClose}>Cancel</button>
        <button className="r-btn is-md is-primary" type="submit" disabled={pending} aria-busy={pending || undefined}>{pending ? "Telling…" : `Tell ${name}`}</button>
      </div>
    </form>
  </Dialog>;
}

/** The bill payer answers a report: confirm it as received, or say why not. */
export function AnswerReportDialog({ target, onClose, onAnswered, onDecline }: {
  target: ReportAnswerTarget; onClose: () => void; onAnswered: (toast: Toast) => void;
  /** From the question itself: it has not arrived. */
  onDecline?: () => void;
}) {
  const { resolvePaymentReport } = useApp();
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(newRequestId());
  const amount = money(target.report.amountMinor, target.currency);
  const confirming = target.decision === "confirm";

  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (!confirming && note.trim().length < 3) { setError(`Say briefly why, so ${target.debtorName} knows what to check.`); return; }
    setPending(true); setError("");
    try {
      const result = await resolvePaymentReport(target.report.id, confirming
        ? { decision: "confirm", requestId: requestId.current } : { decision: "decline", note }, target.communeId);
      onAnswered({ text: confirming
        ? confirmedCopy(target.debtorName, amount, result.outstandingMinor > 0 ? money(result.outstandingMinor, target.currency) : null)
        : `${firstWord(target.debtorName)} has been told the ${amount} has not arrived. Nothing was recorded.` });
    } catch (cause) {
      const failure = commandFailure(cause, "Could not answer the report.");
      setError(failure.rejected ? `${failure.message.replace(/\.$/, "")}. Nothing was changed.` : UNCERTAIN_RETRY_SAFE);
    } finally {
      setPending(false);
    }
  }

  return <Dialog title={confirming ? `Confirm ${amount} received?` : "Not received yet?"} pending={pending} onClose={onClose} className="c-receipt-dialog">
    <form onSubmit={event => void save(event)}>
      <p className="c-receipt-context">{reportSummary(target.report, target.currency, target.debtorName)} · {target.expenseName}</p>
      {confirming
        ? <p className="c-receipt-note">This records {amount} as received from {target.debtorName}, dated {formatReminderDay(target.report.sentOn)}. If the amount is different, choose Not received and record what arrived instead.</p>
        : <Field label="What should they check?">
          <textarea rows={3} maxLength={240} value={note} disabled={pending} required placeholder="e.g. Nothing has arrived in my account yet"
            onChange={event => setNote(event.target.value)} />
        </Field>}
      <Feedback error={error} />
      <div className="a-field-row">
        {confirming && onDecline
          ? <Button variant="secondary" disabled={pending} onClick={onDecline}>Not received</Button>
          : <Button variant="secondary" disabled={pending} onClick={onClose}>Cancel</Button>}
        <Button type="submit" busy={pending}>{pending ? confirming ? "Confirming…" : "Recording…" : confirming ? `Confirm ${possessive(target.debtorName)} ${amount}` : "Send"}</Button>
      </div>
      <p className="c-receipt-note">{target.debtorName} is told in Commune. No money moves.</p>
    </form>
  </Dialog>;
}

/** Reversing keeps the original entry and adds who, when and why. */
export function ReverseReceiptDialog({ target, onClose, onReversed }: {
  target: ReversalTarget; onClose: () => void; onReversed: (toast: Toast) => void;
}) {
  const { reverseShareReceipt } = useApp();
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const amount = money(target.receipt.amountMinor, target.currency);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (reason.trim().length < 3) { setError("Give a short reason so everyone can understand the change."); return; }
    setPending(true); setError("");
    try {
      const result = await reverseShareReceipt(target.receipt.id, reason.trim());
      onReversed({ text: `${amount} repayment reversed. ${money(result.outstandingMinor, target.currency)} is outstanding from ${firstWord(target.debtorName)}. The original entry stays in the history.` });
    } catch (cause) {
      const failure = commandFailure(cause, "Could not reverse the repayment.");
      // Reversal is idempotent on the receipt itself, so a retry is safe.
      setError(failure.rejected ? `${failure.message.replace(/\.$/, "")}. Nothing was changed.` : UNCERTAIN_RETRY_SAFE);
    } finally {
      setPending(false);
    }
  }

  return <Dialog title="Reverse this repayment?" pending={pending} onClose={onClose} className="c-receipt-dialog">
    <form onSubmit={event => void save(event)}>
      <p className="c-receipt-context">{amount} from {target.debtorName} · {target.expenseName} · received {formatReminderDay(target.receipt.receivedOn)}{target.receipt.reference ? ` · ${target.receipt.reference}` : ""}</p>
      <p className="c-receipt-note">The original entry stays in the history, marked as reversed. {target.debtorName}’s outstanding amount goes up by {amount} and they are told in Commune. No money moves.</p>
      <Field label="Reason for the reversal">
        <textarea rows={3} maxLength={240} value={reason} disabled={pending} required placeholder="e.g. The transfer bounced"
          onChange={event => setReason(event.target.value)} />
      </Field>
      <Feedback error={error} />
      <div className="a-field-row">
        <Button variant="secondary" disabled={pending} onClick={onClose}>Keep it</Button>
        <Button type="submit" className="danger" busy={pending}>{pending ? "Reversing…" : "Reverse repayment"}</Button>
      </div>
    </form>
  </Dialog>;
}

/** Every entry for one share, newest first. Reversed entries stay listed. */
export function ReceiptHistory({ share, currency, names, onReverse, disabled, open }: {
  share: Share; currency: CurrencyCode; names: (userId: string) => string;
  onReverse?: (receipt: Receipt) => void; disabled?: boolean; open?: boolean;
}) {
  const receipts = share.receipts ?? [];
  if (!receipts.length) return null;
  const active = receipts.filter(item => !item.reversedAt);
  return <details className="c-contribution-history c-receipt-history" open={open}>
    <summary>{money(share.settledMinor, currency)} received · {active.length} {active.length === 1 ? "repayment" : "repayments"}{receipts.length > active.length ? ` · ${receipts.length - active.length} reversed` : ""}</summary>
    {receipts.map(entry => <div key={entry.id} className={entry.reversedAt ? "is-reversed" : undefined}>
      <span>
        <strong>{money(entry.amountMinor, currency)}</strong> · received {formatReminderDay(entry.receivedOn)}
        {entry.reference ? ` · ${entry.reference}` : ""}
        {entry.origin === "migrated" ? " · confirmed before repayment history" : ` · recorded by ${names(entry.recordedBy)}`}
        {entry.reversedAt ? <em> · Reversed by {names(entry.reversedBy ?? "")} on {formatTimestampDay(entry.reversedAt)}: {entry.reversalReason}</em> : null}
      </span>
      {onReverse && !entry.reversedAt && <Button variant="secondary" disabled={disabled} onClick={() => onReverse(entry)}>Reverse</Button>}
    </div>)}
  </details>;
}

/**
 * A pending report, shown on the share for both sides: the reporter can take
 * it back; the bill payer confirms it or says it has not arrived.
 */
export function PendingReport({ share, currency, viewerId, payerId, names, onAnswer, onWithdraw, disabled }: {
  share: Share; currency: CurrencyCode; viewerId: string | undefined; payerId: string;
  names: (userId: string) => string; disabled?: boolean;
  onAnswer: (report: PaymentReport, decision: "confirm" | "decline") => void;
  onWithdraw: (report: PaymentReport) => void;
}) {
  const report = pendingReport(share);
  if (!report) return null;
  const mine = report.reportedBy === viewerId;
  return <div className="c-pending-report" role="note">
    <p>{mine
      ? `You said you sent ${money(report.amountMinor, currency)} on ${formatReminderDay(report.sentOn)}${report.reference ? ` · ${report.reference}` : ""}. Waiting for ${names(payerId)} to confirm.`
      : `${reportSummary(report, currency, names(report.reportedBy))}. Not yet confirmed.`}</p>
    <div className="a-row-actions">
      {viewerId === payerId && <>
        <Button variant="secondary" disabled={disabled} onClick={() => onAnswer(report, "decline")}>Not received{" "}<span className="c-visually-hidden">from {names(report.reportedBy)}</span></Button>
        <Button disabled={disabled} onClick={() => onAnswer(report, "confirm")}>Confirm {money(report.amountMinor, currency)} received{" "}<span className="c-visually-hidden">from {names(report.reportedBy)}</span></Button>
      </>}
      {mine && <Button variant="secondary" disabled={disabled} onClick={() => onWithdraw(report)}>Withdraw</Button>}
    </div>
  </div>;
}

/** The last answer to the viewer's own report, while their share is open. */
export function LatestReportAnswer({ share, currency, viewerId, names }: {
  share: Share; currency: CurrencyCode; viewerId: string | undefined; names: (userId: string) => string;
}) {
  const latest = share.paymentReports?.[0];
  if (!latest || latest.reportedBy !== viewerId || latest.status !== "declined") return null;
  return <p className="c-report-answer">{names(latest.resolvedBy ?? "")} has not received the {money(latest.amountMinor, currency)} you reported: {latest.note}</p>;
}

/** The bills a target covers: its parts, or the one share it names. */
function partsOf(target: { shareId: string; expenseName: string; outstandingMinor: number; parts?: SharePart[] }): SharePart[] {
  return target.parts?.length ? target.parts
    : [{ shareId: target.shareId, expenseName: target.expenseName, outstandingMinor: target.outstandingMinor }];
}

/**
 * Several bills with the same person, settled in one go: tick the bills the
 * payment covered and each is reported (by the person who owes) or recorded
 * as received (by the bill payer) in full. Part of a bill is recorded from
 * that bill.
 */
export function SeveralSharesDialog({ mode, name, parts, currency, communeId, onClose, onDone }: {
  mode: "report" | "record"; name: string; parts: SharePart[]; currency: CurrencyCode; communeId?: string;
  onClose: () => void; onDone: (toast: Toast) => void;
}) {
  const { reportSharePayment, recordShareReceipt } = useApp();
  const [picked, setPicked] = useState(() => new Set(parts.map((part) => part.shareId)));
  const [on, setOn] = useState(todayIso());
  const [reference, setReference] = useState("");
  const [pending, setPending] = useState(false);
  // After an attempt that may have saved something, the choice locks so a retry is the same payment.
  const [locked, setLocked] = useState(false);
  const { setError, invalid, message } = useFormError();
  const ids = useFieldIds();
  const requestIds = useRef(new Map(parts.map((part) => [part.shareId, newRequestId()])));
  const chosen = parts.filter((part) => picked.has(part.shareId));
  const total = chosen.reduce((sum, part) => sum + part.outstandingMinor, 0);
  const first = firstWord(name);
  const reporting = mode === "report";

  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (!chosen.length) { setError("Tick at least one bill."); return; }
    if (!on || on > todayIso()) { setError(reporting ? "Enter the date you sent the money, not a future date." : "Enter the date the money was received, not a future date.", ids.date); return; }
    if (unsafeReference(reference)) { setError("Leave out card or account numbers. A short note such as “bank transfer” is enough.", ids.reference); return; }
    setPending(true); setError("");
    let done = 0;
    try {
      for (const part of chosen) {
        const requestId = requestIds.current.get(part.shareId)!;
        if (reporting) await reportSharePayment(part.shareId, { amountMinor: part.outstandingMinor, sentOn: on, reference, requestId }, part.communeId ?? communeId);
        else await recordShareReceipt(part.shareId, { amountMinor: part.outstandingMinor, receivedOn: on, reference, requestId }, part.communeId ?? communeId);
        done += 1;
      }
      onDone({ text: reporting ? `Recorded. ${first} will confirm your ${money(total, currency)}.` : confirmedCopy(name, money(total, currency), null) });
    } catch (cause) {
      const failure = commandFailure(cause, reporting ? "Could not report the payment." : "Could not record the repayment.");
      if (done > 0 || !failure.rejected) setLocked(true);
      setError(done > 0 ? `${done} of ${chosen.length} bills were recorded before this stopped. Try again to record the rest.`
        : !failure.rejected ? UNCERTAIN_RETRY_SAFE : `${failure.message.replace(/\.$/, "")}. Nothing was recorded.`);
    } finally {
      setPending(false);
    }
  }

  return <Dialog title={reporting ? `Tell ${name} you’ve paid` : `Record a repayment from ${name}`} pending={pending} onClose={onClose} className="c-receipt-dialog">
    <form onSubmit={event => void save(event)}>
      <fieldset className="c-several" disabled={pending || locked}>
        <legend>{reporting ? `Which bills did you pay ${first} for?` : `Which bills did ${first} pay you for?`}</legend>
        {parts.map((part) => <label className="c-several-row" key={part.shareId}>
          <input type="checkbox" checked={picked.has(part.shareId)} onChange={(event) => {
            const next = new Set(picked);
            if (event.target.checked) next.add(part.shareId); else next.delete(part.shareId);
            setPicked(next);
          }} />
          <span>{part.expenseName}</span>
          <strong>{money(part.outstandingMinor, currency)}</strong>
        </label>)}
        <p className="c-several-total" role="status"><span>{chosen.length === parts.length ? "All of them" : `${chosen.length} of ${parts.length}`}</span><strong>{money(total, currency)}</strong></p>
      </fieldset>
      <Field label={reporting ? "Date sent" : "Date received"}>
        <input id={ids.date} type="date" value={on} max={todayIso()} disabled={pending || locked} required
          onChange={event => setOn(event.target.value)} {...invalid(ids.date)} />
      </Field>
      {message(ids.date)}
      <Field label="Reference (optional)" hint="Everyone in this commune can see it. Leave out card or account numbers.">
        <input id={ids.reference} type="text" maxLength={RECEIPT_REFERENCE_MAX} value={reference} disabled={pending || locked} placeholder="e.g. Bank transfer"
          onChange={event => setReference(event.target.value)} {...invalid(ids.reference)} />
      </Field>
      {message(ids.reference)}
      {message()}
      <div className="a-field-row">
        <Button variant="secondary" disabled={pending} onClick={onClose}>Cancel</Button>
        <Button type="submit" busy={pending} disabled={!chosen.length}>{pending ? "Recording…" : reporting ? `Tell ${first} about ${money(total, currency)}` : `Record ${money(total, currency)} received`}</Button>
      </div>
      <p className="c-receipt-note">{reporting
        ? `Each bill stays open until ${first} confirms it. Paid only part of a bill? Open that bill to say how much.`
        : `Each bill is recorded as received in full. For part of a bill, open that bill. No money moves.`}</p>
    </form>
  </Dialog>;
}

/**
 * Back from paying in their app: did it go? Yes records the whole amount as
 * sent today with the app's name as the reference; a different amount opens
 * the full form; not yet changes nothing.
 */
export function DidItGoDialog({ target, provider, onClose, onDifferent, onReported }: {
  target: PaymentReportTarget; provider: string; onClose: () => void; onDifferent: () => void; onReported: (toast: Toast) => void;
}) {
  const { reportSharePayment } = useApp();
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState("");
  // One payment can cover several bills owed to the same person: each bill
  // gets its own report, with its own id, so a retry repeats none of them.
  const parts = partsOf(target);
  const requestIds = useRef(parts.map(() => newRequestId()));
  const amount = money(target.outstandingMinor, target.currency);
  const first = firstWord(target.payerName);
  async function yes() {
    if (pending) return;
    setPending(true); setError("");
    let done = 0;
    try {
      let duplicate = true;
      for (const [index, part] of parts.entries()) {
        const result = await reportSharePayment(part.shareId,
          { amountMinor: part.outstandingMinor, sentOn: todayIso(), reference: provider, requestId: requestIds.current[index] }, part.communeId ?? target.communeId);
        duplicate = duplicate && result.duplicate;
        done += 1;
      }
      onReported({ text: duplicate ? `Already recorded. ${first} will confirm your ${amount}.` : `Recorded. ${first} will confirm your ${amount}.` });
    } catch (cause) {
      const failure = commandFailure(cause, "Could not report the payment.");
      if (!failure.rejected) setUncertain(true);
      setError(done > 0 ? `${done} of ${parts.length} bills were recorded before this stopped. Try again to record the rest.`
        : !failure.rejected ? UNCERTAIN_RETRY_SAFE
        : uncertain ? "An earlier attempt may already have been reported. Close this and check the expense before trying again."
          : `${failure.message.replace(/\.$/, "")}. Nothing was reported.`);
    } finally {
      setPending(false);
    }
  }
  return <Dialog title={`Did ${amount} go to ${first}?`} pending={pending} onClose={onClose} className="c-receipt-dialog c-pay-back">
    <p className="c-receipt-context">{target.expenseName} · paid with {provider}, today</p>
    <p className="c-pay-intro">You opened {provider} a moment ago. If it went through, tell {first} so they can confirm it.</p>
    <Feedback error={error} />
    <div className="a-field-row">
      <Button variant="secondary" disabled={pending} onClick={onClose}>Not yet</Button>
      <Button variant="secondary" disabled={pending} onClick={onDifferent}>Paid a different amount</Button>
      <Button busy={pending} onClick={() => void yes()}>{pending ? "Recording…" : `Yes, tell ${first}`}</Button>
    </div>
    <p className="c-receipt-note">Your share stays open until {first} confirms they received it.</p>
  </Dialog>;
}

/**
 * One place to open the receipt and report dialogs from any screen. What was
 * recorded is said in the toast; onError gets what could not be done, to show
 * beside the list it is about. View opens the expense, unless the dialogs
 * were opened from that expense (view: false).
 */
export function useReceiptActions(onError: (message: string) => void, options: { view?: boolean } = {}) {
  const { withdrawPaymentReport, go } = useApp();
  const offerView = options.view !== false;
  const done = (toast: Toast, expenseId?: string, communeId?: string) => {
    onError("");
    showToast(offerView && expenseId
      ? { ...toast, action: { label: "View", run: () => go("expense", { expense: expenseId, hub: communeId }) } }
      : toast);
  };
  const [recording, setRecording] = useState<ReceiptTarget | null>(null);
  const [reversing, setReversing] = useState<ReversalTarget | null>(null);
  const [reporting, setReporting] = useState<PaymentReportTarget | null>(null);
  const [answering, setAnswering] = useState<ReportAnswerTarget | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  // Paying: the sheet of their ways to be paid, then, once the person has
  // left for their app and come back, a question whether it went.
  const [paying, setPaying] = useState<PaymentReportTarget | null>(null);
  const [away, setAway] = useState<{ target: PaymentReportTarget; provider: string } | null>(null);
  const [asking, setAsking] = useState<{ target: PaymentReportTarget; provider: string } | null>(null);
  useEffect(() => {
    if (!away) return undefined;
    let left = false;
    const leave = () => { left = true; };
    const back = () => {
      if (!left || document.visibilityState === "hidden") return;
      setAsking(away);
      setAway(null);
    };
    const visibility = () => (document.visibilityState === "hidden" ? leave() : back());
    window.addEventListener("blur", leave);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [away]);
  function opened(target: PaymentReportTarget, link: PayLink) {
    setPaying(null);
    setAway({ target, provider: PAY_PROVIDER_NAME[link.provider] });
  }
  async function withdraw(report: PaymentReport) {
    if (withdrawing) return;
    setWithdrawing(true);
    try {
      await withdrawPaymentReport(report.id);
      done({ text: "Report withdrawn. Nothing was recorded." });
    } catch (cause) {
      const failure = commandFailure(cause, "Could not withdraw the report.");
      // Withdrawing is idempotent on the report itself, so a retry is safe.
      onError(failure.rejected ? `${failure.message.replace(/\.$/, "")}.` : UNCERTAIN_RETRY_SAFE);
    } finally {
      setWithdrawing(false);
    }
  }
  const dialogs = <>
    {paying && <PaySheet key={paying.shareId} target={paying} onClose={() => setPaying(null)}
      onTell={() => { const target = paying; setPaying(null); setReporting(target); }} onOpened={(link) => opened(paying, link)} />}
    {asking && <DidItGoDialog key={`${asking.target.shareId}-back`} target={asking.target} provider={asking.provider} onClose={() => setAsking(null)}
      onDifferent={() => { const target = asking.target; setAsking(null); setReporting(target); }}
      onReported={toast => { setAsking(null); done(toast); }} />}
    {reporting && (reporting.parts && reporting.parts.length > 1
      ? <SeveralSharesDialog key={`${reporting.shareId}-several`} mode="report" name={reporting.payerName} parts={reporting.parts} currency={reporting.currency}
        communeId={reporting.communeId} onClose={() => setReporting(null)} onDone={toast => { setReporting(null); done(toast); }} />
      : <ReportPaymentDialog key={reporting.shareId} target={reporting} onClose={() => setReporting(null)}
        onReported={toast => { setReporting(null); done(toast); }} />)}
    {answering && <AnswerReportDialog key={`${answering.report.id}-${answering.decision}`} target={answering} onClose={() => setAnswering(null)}
      onDecline={() => setAnswering({ ...answering, decision: "decline" })}
      onAnswered={toast => { setAnswering(null); done(toast, answering.decision === "confirm" ? answering.expenseId : undefined, answering.communeId); }} />}
    {recording && (recording.parts && recording.parts.length > 1
      ? <SeveralSharesDialog key={`${recording.shareId}-several`} mode="record" name={recording.debtorName} parts={recording.parts} currency={recording.currency}
        communeId={recording.communeId} onClose={() => setRecording(null)} onDone={toast => { setRecording(null); done(toast); }} />
      : <RecordReceiptDialog key={recording.shareId} target={recording} onClose={() => setRecording(null)}
        onRecorded={toast => { setRecording(null); done(toast, recording.expenseId, recording.communeId); }} />)}
    {reversing && <ReverseReceiptDialog key={reversing.receipt.id} target={reversing} onClose={() => setReversing(null)}
      onReversed={toast => { setReversing(null); done(toast); }} />}
  </>;
  return {
    record: setRecording, reverse: setReversing, report: setReporting, answer: setAnswering, withdraw, dialogs,
    /** Opens "Pay Tom £5.90": every way they take money. */
    pay: setPaying,
    /** One of their apps was opened from the page itself: ask on the way back. */
    opened,
    busy: recording !== null || reversing !== null || reporting !== null || answering !== null || withdrawing || paying !== null || asking !== null,
  };
}
