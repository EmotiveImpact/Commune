import { useCallback, useRef, useState } from "react";
import { X } from "lucide-react";
import type { ReminderResult, ReminderUsage } from "../live/model";
import { formatReminderDay, reminderFailureCopy, reminderToastCopy, reminderWord, type ReminderKind } from "../data/reminders";
import { newRequestId } from "../data/requestId";
import { firstName } from "../data/words";
import { useApp } from "../state";
import { useModalDialog } from "./components";
import { Face } from "./rows";
import { ReminderAllowanceNotice } from "./ReminderUsage";
import { Slip } from "./Slip";
import { showToast } from "./Toast";
import { WhatsAppShare } from "./WhatsAppShare";
import { appLink, nudgeMessage } from "../data/whatsapp";
import "../screens/Money.css";
import "./BillSlip.css";

export type ReminderRequest = {
  kind: ReminderKind;
  /** Expense share id for a Nudge, fund pledge id for a Chase. */
  sourceId: string;
  recipientId: string;
  name: string;
  subject: string;
  amount: string;
  dueOn?: string | null;
};
type Phase = "ready" | "sending" | "error";

/**
 * The single Nudge/Chase interaction, as the phone app's nudge sheet: who, what
 * they owe and what they will see, then one button.
 * Nothing is sent until Send is pressed. Once the server has recorded it the
 * dialog goes, and the toast says what was recorded (no Undo: a reminder
 * someone may already have seen cannot be taken back).
 */
export function ReminderConfirm({ request, usage, phase, error, onClose, onSend, link }: {
  request: ReminderRequest; usage: ReminderUsage | null; phase: Phase;
  error: string; onClose: () => void; onSend: () => void;
  /** Where the message sends them in Commune; settlement unless the caller knows better. */
  link?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useModalDialog(ref);
  const { you } = useApp();
  const me = firstName(you.name);
  const first = firstName(request.name);
  const pending = phase === "sending";
  const word = reminderWord(request.kind);
  const remaining = usage ? Math.max(0, usage.totalLimit - usage.totalUsed) : null;
  const toRecipient = usage ? usage.recipientUsage[request.recipientId] ?? 0 : null;
  const blocked = remaining === 0 || (usage !== null && toRecipient !== null && toRecipient >= usage.recipientLimit);
  return <dialog ref={ref} data-leave="surface" className="c-reminder-dialog" aria-labelledby="reminder-title" aria-busy={pending}
    onCancel={event => { event.preventDefault(); if (!pending) onClose(); }}>
    <button className="c-dialog-close" type="button" aria-label="Close reminder" disabled={pending} onClick={onClose}><X size={17} /></button>
    <header>
      <h2 id="reminder-title">{word} {first}</h2>
      <p>{request.subject}</p>
    </header>
    <Slip className="c-bill-slip">
      <div className="c-slip-line">
        <Face userId={request.recipientId} name={request.name} size={36} />
        <span className="c-slip-who"><strong>{first}</strong><span>{request.kind === "chase" ? `Pledged ${request.amount}` : `Owes you ${request.amount}`}{request.dueOn ? `, due ${formatReminderDay(request.dueOn)}` : ""}</span></span>
      </div>
      <hr />
      <p className="c-slip-label">They’ll see</p>
      <div className="c-nudge-preview">
        <strong>A reminder from {me}</strong>
        <p>{me} reminded you about your {request.amount} {request.kind === "chase" ? "pledge" : "share"} for {request.subject}.</p>
      </div>
      {usage && !blocked ? <p className="c-slip-label">Reminder {(toRecipient ?? 0) + 1} of {usage.recipientLimit} to {first} in 30 days.</p> : null}
    </Slip>
    {blocked ? null : <ReminderAllowanceNotice usage={usage} />}
    {blocked && <p className="r-note" role="status">{remaining === 0 ? "You’ve used all your reminders for now, so this can’t be sent." : `You’ve sent ${first} all the reminders you can for now, so this can’t be sent.`}</p>}
    {error && phase === "error" && <p className="a-form-error" role="alert">{error}</p>}
    <div className="c-bill-form-foot">
      <button className="r-btn is-md is-secondary is-cancel" type="button" disabled={pending} onClick={onClose}>Cancel</button>
      <button className="r-btn is-md is-primary" type="button" aria-busy={pending || undefined} disabled={pending || blocked} onClick={onSend}>{pending ? "Sending…" : phase === "error" ? "Try again" : `${word} ${first}`}</button>
    </div>
    <p className="c-reminder-whatsapp">
      <WhatsAppShare variant="link" label={`Message ${first} on WhatsApp instead`}
        text={nudgeMessage({ name: request.name, amount: request.amount, subject: request.subject, link: link ?? appLink("/settle") })} />
      <span>It doesn’t use your allowance.</span>
    </p>
  </dialog>;
}

/**
 * Owns one reminder decision: a request id is created when the preview opens
 * and reused on every retry, so the server records at most one reminder.
 */
export function useReminderFlow(send: (kind: ReminderKind, sourceId: string, requestId: string) => Promise<ReminderResult>) {
  const [request, setRequest] = useState<ReminderRequest | null>(null);
  const [phase, setPhase] = useState<Phase>("ready");
  const [error, setError] = useState("");
  const requestId = useRef("");
  const busy = useRef(false);
  const open = useCallback((next: ReminderRequest) => {
    requestId.current = newRequestId();
    setError(""); setPhase("ready"); setRequest(next);
  }, []);
  const close = useCallback(() => { if (!busy.current) setRequest(null); }, []);
  /** Sends once; usage is the allowance as the preview showed it, before this one. */
  const confirm = useCallback(async (usage: ReminderUsage | null = null) => {
    if (!request || busy.current) return;
    busy.current = true;
    setPhase("sending"); setError("");
    try {
      const result = await send(request.kind, request.sourceId, requestId.current);
      busy.current = false;
      setPhase("ready");
      setRequest(null);
      showToast({ text: reminderToastCopy(request.kind, request.name, result, usage) });
    } catch (cause) {
      setError(reminderFailureCopy(cause).message);
      setPhase("error");
    } finally {
      busy.current = false;
    }
  }, [request, send]);
  return { request, phase, error, pending: phase === "sending", open, close, confirm };
}

/** Renders the dialog for a flow, wired to the shared allowance display. */
export function ReminderFlowDialog({ flow, usage, link }: { flow: ReturnType<typeof useReminderFlow>; usage: ReminderUsage | null; link?: string }) {
  if (!flow.request) return null;
  return <ReminderConfirm request={flow.request} usage={usage} phase={flow.phase} link={link}
    error={flow.error} onClose={flow.close} onSend={() => void flow.confirm(usage)} />;
}
