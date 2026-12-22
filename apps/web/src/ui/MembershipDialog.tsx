import { useState } from "react";
import { useApp } from "../state";
import { Button, Dialog, Feedback } from "./components";

export type MemberAction = "admin" | "member" | "leave" | "remove";

/** Asks before someone's role changes, or their membership ends. */
export function MembershipDialog({ userId, name, action, onClose, onDone }: {
  userId: string; name: string; action: MemberAction; onClose: () => void; onDone: () => void;
}) {
  const { hub, session, invites, manageMember } = useApp();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const ends = action === "leave" || action === "remove";
  const me = userId === session?.userId;
  const sent = invites.filter((invite) => invite.status === "pending" && invite.email !== null && invite.invitedBy === userId).length;
  async function confirm() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await manageMember(userId, action);
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update membership.");
      setPending(false);
    }
  }
  const title = action === "leave" ? `Leave ${hub.name}?` : action === "remove" ? `Remove ${name}?`
    : action === "admin" ? `Make ${name} an admin?` : `Make ${name} a member?`;
  return <Dialog title={title} pending={pending} onClose={onClose}>
    <p>{action === "admin" ? "Admins can invite people, change who is in the commune and its details, and add bills for others."
      : action === "member" ? "They keep their bills, chores and notes, but can no longer change who is in the commune or its details."
      : me ? "You’ll stop seeing its bills, chores and notes. What you paid and owe stays on record for everyone else. Anything still owed has to be settled first."
      : "They’ll stop seeing its bills, chores and notes. What they paid and owe stays on record. Anything still owed has to be settled first."}</p>
    {action !== "admin" && sent > 0 ? <p className="c-form-help">{sent === 1
      ? `${me ? "Your" : "Their"} open invitation will be withdrawn.` : `${me ? "Your" : "Their"} ${sent} open invitations will be withdrawn.`}</p> : null}
    <Feedback error={error} />
    <div className="a-field-row">
      <Button variant="secondary" disabled={pending} onClick={onClose}>Cancel</Button>
      <Button className={ends ? "danger" : undefined} disabled={pending} onClick={() => void confirm()}>
        {pending ? "Saving…" : action === "leave" ? "Leave" : action === "remove" ? "Remove" : action === "admin" ? "Make an admin" : "Make a member"}</Button>
    </div>
  </Dialog>;
}
