import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useApp } from "../state";
import { money } from "../live/model";
import { hasReport, midSentence, undatedLine, type Debtor, type NeedsYouItem, type ShareNeed, type Waiting } from "../data/standing";
import { firstName, joinAnd } from "../data/words";
import { Face, FaceStack, Row, RowButton, RowList, State } from "./rows";
import { TaskRow } from "./TaskRow";
import { useReceiptActions, type PaymentReportTarget, type SharePart } from "./Receipts";
import { usePayeeLinks } from "./PayLinks";
import type { PayLink } from "../data/payLinks";
import { ReminderFlowDialog, useReminderFlow } from "./ReminderConfirm";

const partOf = (need: ShareNeed): SharePart => ({ shareId: need.shareId, expenseName: need.title, outstandingMinor: need.amountMinor, communeId: need.communeId });

/** One person's bills as one payment: one bill, or everything you owe them. */
export function payTarget(needs: ShareNeed[]): PaymentReportTarget {
  const [first] = needs;
  return {
    shareId: first.shareId, payerId: first.payerId, payerName: first.payerName, communeId: first.communeId, currency: first.currency,
    expenseName: joinAnd(needs.map((need) => need.title)),
    outstandingMinor: needs.reduce((sum, need) => sum + need.amountMinor, 0),
    parts: needs.length > 1 ? needs.map(partOf) : undefined,
  };
}

/**
 * Everything a money row can do, in whichever commune it is: pay, say you
 * have paid, confirm what someone sent, and nudge. Each asks in its own
 * dialog; what was recorded is said in the toast, and what could not be done
 * comes back as an error to show beside the list.
 */
export function useMoneyActions() {
  const { sendReminder, reminderUsage, loadPayLinksFor, payLinksFor } = useApp();
  const [error, setError] = useState("");
  const receipts = useReceiptActions(setError);
  const reminder = useReminderFlow(sendReminder);
  const clear = () => setError("");
  return {
    error, busy: receipts.busy,
    receipts,
    tell(needs: ShareNeed[]) { clear(); receipts.report(payTarget(needs)); },
    /** Their ways to be paid; the form to record it when they have saved none. */
    async pay(needs: ShareNeed[]) {
      clear();
      const target = payTarget(needs);
      if (payLinksFor(target.payerId, target.communeId) === null) await loadPayLinksFor(target.communeId).catch(() => undefined);
      receipts.pay(target);
    },
    opened(needs: ShareNeed[], link: PayLink) { receipts.opened(payTarget(needs), link); },
    confirm(entry: Waiting, debtor: Debtor, decision: "confirm" | "decline" = "confirm") {
      if (!debtor.pending) return;
      clear();
      receipts.answer({ report: debtor.pending, debtorName: debtor.name, expenseName: entry.title, currency: entry.currency, decision, communeId: entry.communeId, expenseId: entry.expenseId });
    },
    nudge(entry: Waiting, debtor: Debtor) {
      clear();
      reminder.open({ kind: "nudge", sourceId: debtor.shareId, recipientId: debtor.userId, name: firstName(debtor.name), subject: entry.title,
        amount: money(debtor.amountMinor, entry.currency), dueOn: entry.dueOn });
    },
    dialogs: <>{receipts.dialogs}<ReminderFlowDialog flow={reminder} usage={reminderUsage} /></>,
  };
}
export type MoneyActions = ReturnType<typeof useMoneyActions>;

/** Under a row's title: its state, then the commune it is in when the list covers several. */
function Where({ state, place }: { state: ReactNode; place?: string }) {
  return <>{state}{place ? <span>{place}</span> : null}</>;
}

/** A bill to pay: who paid it, the bill, when it is due, and Pay with the amount. */
export function PayRow({ need, place, act, filled = false }: { need: ShareNeed; place?: string; act: MoneyActions; filled?: boolean }) {
  const { go } = useApp();
  const links = usePayeeLinks(need.payerId, need.communeId);
  const name = firstName(need.payerName);
  const amount = money(need.amountMinor, need.currency);
  // Until their record says otherwise, and when they have saved no way to be paid, it is a payment to record.
  const payable = Boolean(links?.length);
  return <Row left={<Face userId={need.payerId} name={need.payerName} communeId={need.communeId} />}
    title={need.title} onOpen={() => go("expense", { hub: need.communeId, expense: need.expenseId })}
    meta={<Where place={place} state={<State text={`${name} · ${need.status.text}`} tone={need.band === "Overdue" ? "late" : "plain"} />} />}
    right={<RowButton variant={filled ? "primary" : "secondary"} disabled={act.busy} aria-label={payable ? `Pay ${name} ${amount} for ${need.title}` : `I’ve paid ${name} ${amount} for ${need.title}`}
      onClick={() => payable ? void act.pay([need]) : act.tell([need])}>{payable ? `Pay ${amount}` : `Paid ${amount}`}</RowButton>} />;
}

/** Someone says they have paid you: who sent it, and Confirm with the amount. */
export function ConfirmRow({ entry, place, act, filled = false }: { entry: Waiting; place?: string; act: MoneyActions; filled?: boolean }) {
  const { go } = useApp();
  const sent = entry.debtors.filter((debtor) => debtor.pending);
  const open = () => go("expense", { hub: entry.communeId, expense: entry.expenseId });
  const one = sent.length === 1 ? sent[0] : null;
  const amount = money(sent.reduce((sum, debtor) => sum + debtor.pending!.amountMinor, 0), entry.currency);
  return <Row left={one ? <Face userId={one.userId} name={one.name} communeId={entry.communeId} /> : <FaceStack people={sent} max={2} communeId={entry.communeId} />}
    title={entry.title} onOpen={open}
    meta={<Where place={place} state={<State text={`Sent by ${joinAnd(sent.map((debtor) => firstName(debtor.name)))}`} tone="attention" />} />}
    right={<RowButton variant={filled ? "primary" : "secondary"} disabled={act.busy} aria-label={one ? `Confirm ${firstName(one.name)} paid ${amount} for ${entry.title}` : `Review payments for ${entry.title}`}
      onClick={() => one ? act.confirm(entry, one) : open()}>{one ? `Confirm ${amount}` : `Review ${amount}`}</RowButton>} />;
}

/** A bill you paid that others still owe you for: who, how much is to come, and a nudge once one can be sent. */
export function WaitingRow({ entry, act, place }: { entry: Waiting; act: MoneyActions; place?: string }) {
  const { go } = useApp();
  const total = money(entry.debtors.reduce((sum, debtor) => sum + debtor.amountMinor, 0), entry.currency);
  const ready = entry.debtors.find((debtor) => debtor.canNudge);
  return <Row left={entry.debtors.length === 1 ? <Face userId={entry.debtors[0].userId} name={entry.debtors[0].name} communeId={entry.communeId} /> : <FaceStack people={entry.debtors} max={2} communeId={entry.communeId} />}
    title={entry.title} onOpen={() => go("expense", { hub: entry.communeId, expense: entry.expenseId })}
    meta={<><State text={entry.status.text} tone={entry.status.tone} />{ready ? <span>{total} to come</span> : null}{place ? <span>{place}</span> : null}</>}
    right={ready ? <RowButton onClick={() => act.nudge(entry, ready)} aria-label={`Nudge ${firstName(ready.name)} about ${entry.title}`}>Nudge</RowButton> : <span className="r-amount">{total}</span>} />;
}

/** A payment you said you made, waiting for the bill payer. */
export function RecordedRow({ item }: { item: { communeId: string; expenseId: string; title: string; payerId: string; payerName: string; amountMinor: number; currency: Waiting["currency"] } }) {
  const { go } = useApp();
  return <Row left={<Face userId={item.payerId} name={item.payerName} communeId={item.communeId} />} title={item.title}
    onOpen={() => go("expense", { hub: item.communeId, expense: item.expenseId })}
    meta={<State text={`Sent, waiting for ${firstName(item.payerName)}`} />}
    right={<span className="r-amount is-muted">{money(item.amountMinor, item.currency)}</span>} />;
}

const FIRST_SHOWN = 6;

/**
 * The one list of what needs you: chores, bills to pay and payments to
 * confirm, most urgent first, all in one row shape. Bills with no due date
 * become one line under it. Inside one commune, rows leave out its name.
 */
export function NeedsYouList({ items, undated, act, here = false, labelledBy }: {
  items: NeedsYouItem[]; undated: ShareNeed[]; act: MoneyActions; here?: boolean; labelledBy?: string;
}) {
  const { places, go } = useApp();
  const [all, setAll] = useState(false);
  const nameOf = (communeId: string) => places.find((place) => place.id === communeId)?.name ?? "";
  const shown = all ? items : items.slice(0, FIRST_SHOWN);
  return <>
    <RowList labelledBy={labelledBy}>
      {shown.map((item) => {
        if (item.kind === "confirm") return <ConfirmRow key={item.key} entry={item.entry} act={act} place={here ? undefined : nameOf(item.entry.communeId)} />;
        const { need } = item;
        if (need.kind === "share") return <PayRow key={item.key} need={need} act={act} place={here ? undefined : nameOf(need.communeId)} />;
        return <TaskRow key={item.key} communeId={need.communeId} operationId={need.operationId} late={need.band === "Overdue"}
          meta={here ? need.status.text : `${nameOf(need.communeId)} · ${midSentence(need.status.text)}`} />;
      })}
      {items.length > FIRST_SHOWN ? <li className="r-more-row"><button className="r-more" type="button" aria-expanded={all} onClick={() => setAll((value) => !value)}>
        {all ? "Show less" : `Show ${items.length - FIRST_SHOWN} more`}<ChevronDown size={15} aria-hidden="true" />
      </button></li> : null}
    </RowList>
    {undated.length ? <p className="r-note is-centred"><button className="r-plain" type="button"
      onClick={() => undated.length === 1 ? go("expense", { hub: undated[0].communeId, expense: undated[0].expenseId }) : go("settle")}>{undatedLine(undated)}</button></p> : null}
  </>;
}

export { hasReport };
