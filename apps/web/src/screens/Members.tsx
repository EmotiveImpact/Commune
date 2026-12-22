import { useState } from "react";
import { ChevronRight, UserPlus } from "lucide-react";
import { useApp, type PendingInvite } from "../state";
import { money, type Member } from "../live/model";
import { formatTimestampDay } from "../data/reminders";
import { PAY_PROVIDER_NAME } from "../data/payLinks";
import { people as peopleHere, settlePeople, statusFor } from "../data/standing";
import { Lead } from "../ui/Lead";
import { PageAction } from "../ui/PageAction";
import { useWide } from "../ui/useWide";
import { todayIso } from "../data/operations";
import { capital, firstName, word } from "../data/words";
import { useSearchRecord } from "../ui/useSearchRecord";
import { Button, Dialog, EmptyState, Feedback } from "../ui/components";
import { MembershipDialog, type MemberAction } from "../ui/MembershipDialog";
import { useMoneyActions, type MoneyActions } from "../ui/MoneyRows";
import { PayMark } from "../ui/PayMark";
import { usePayeeLinks } from "../ui/PayLinks";
import { Face, Row, RowButton, RowList, SectionHead, State } from "../ui/rows";
import { useStanding } from "../ui/useStanding";
import { cx } from "../ui/cx";
import "./Members.css";

/** An invitation no one has accepted, which always carries its address. */
type OpenInvite = PendingInvite & { email: string };

/**
 * A fresh link for an invitation that is pending or has expired. Creating it
 * retires the earlier link, so the dialog asks first.
 */
function NewInviteLinkDialog({ invite, onClose, onDone }: {
  invite: OpenInvite; onClose: () => void; onDone: (message: string) => void;
}) {
  const { createInvite, sendInviteEmail } = useApp();
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  async function issue() {
    if (pending) return;
    setPending(true); setError("");
    try {
      const result = await createInvite(invite.email, invite.role === "Admin" ? "admin" : "member");
      setUrl(result.url); setToken(result.token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create a new link.");
    } finally {
      setPending(false);
    }
  }
  async function email() {
    if (pending || !token) return;
    setPending(true); setError("");
    try {
      await sendInviteEmail(token);
      onDone(`New invitation emailed to ${invite.email}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Email sending could not be confirmed. Copy the link instead.");
    } finally {
      setPending(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setNote("Link copied.");
    } catch {
      setError("Copy failed. Select the link and copy it manually.");
    }
  }
  return (
    <Dialog title={`New invitation link for ${invite.email}`} pending={pending} onClose={url ? () => onDone(`New link ready for ${invite.email}. The earlier link no longer works.`) : onClose}>
      {!url ? (
        <>
          <p>{invite.status === "expired" ? "This invitation has expired." : "This invitation is still open."} A new link replaces it: the earlier link stops working, and the new one lasts seven days.</p>
          <Feedback error={error} />
          <div className="a-field-row">
            <Button variant="secondary" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button disabled={pending} onClick={() => void issue()}>{pending ? "Creating…" : "Create new link"}</Button>
          </div>
        </>
      ) : (
        <>
          <div className="a-field">
            <label htmlFor="new-invite-link">New invitation link</label>
            <input id="new-invite-link" value={url} readOnly onFocus={(event) => event.target.select()} />
          </div>
          <p className="c-form-help">Only {invite.email} can accept it, after verifying their email. The earlier link no longer works.</p>
          <Feedback error={error} message={note} />
          <div className="a-field-row">
            <Button variant="secondary" disabled={pending} onClick={() => onDone(`New link ready for ${invite.email}. The earlier link no longer works.`)}>Done</Button>
            <Button variant="secondary" disabled={pending} onClick={() => void email()}>{pending ? "Sending…" : "Email it"}</Button>
            <Button disabled={pending} onClick={() => void copy()}>Copy link</Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

/**
 * Everyone in the commune, as the phone app lists them
 * (apps/native/app/members.tsx). Pressing someone opens what is between you,
 * how they take money and what is on them.
 */
export function MembersScreen() {
  const { hub, go, session, snapshots, invites, revokeInvite, personName } =
    useApp();
  const wide = useWide();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [person, setPerson] = useState<string | null>(null);
  const searchRecord = useSearchRecord("member", hub.members.map(item => item.userId), setPerson);
  const act = useMoneyActions();
  const [reissue, setReissue] = useState<OpenInvite | null>(null);
  const openInvites = invites.filter((invite): invite is OpenInvite =>
    (invite.status === "pending" || invite.status === "expired") && invite.email !== null);
  // Personal invitations (0046): a link for one named person, sent on WhatsApp or by text.
  const openPersonal = invites.filter((invite) =>
    (invite.status === "pending" || invite.status === "expired") && invite.email === null && invite.inviteeName !== null);
  const pastInvites = invites.filter((invite) => invite.status === "accepted" || invite.status === "revoked").slice(0, 12);
  // Someone who accepted and has since left keeps their name, not their address.
  const invitee = (invite: PendingInvite) => invite.email ?? invite.inviteeName ?? personName(invite.acceptedBy, "Former member");
  // Who sent an invitation. It stays open only while they are an admin.
  const sender = (invite: PendingInvite) => invite.invitedBy === session?.userId ? "you"
    : invite.invitedByName ?? (invite.invitedBy ? personName(invite.invitedBy, "a former member") : "");
  // "You sent it on WhatsApp", "Ama sent it by text".
  const sentBy = (invite: PendingInvite) => {
    const how = invite.sentVia === "whatsapp" ? "on WhatsApp" : invite.sentVia === "text" ? "by text" : "as a link";
    const who = sender(invite);
    return who ? `${who === "you" ? "You" : who} sent it ${how}` : `Sent ${how}`;
  };
  const [action, setAction] = useState<{
    userId: string;
    name: string;
    action: MemberAction;
  } | null>(null);
  const isAdmin = hub.role === "admin";
  const former = (snapshots[hub.id]?.members ?? []).filter(
    (member) => member.active === false,
  );
  const admins = (snapshots[hub.id]?.members ?? []).filter(
    (member) => member.active !== false && member.role === "admin",
  );
  async function run(work: () => Promise<void>, success: string) {
    setPending(true);
    setError("");
    setMessage("");
    try {
      await work();
      setMessage(success);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not update membership.",
      );
    } finally {
      setPending(false);
    }
  }
  if (!hub.id)
    return (
      <EmptyState
        title="No commune yet."
        description="Create a commune or accept an invitation to bring your people together."
      />
    );
  const people = (snapshots[hub.id]?.members ?? []).filter((member) => member.active !== false);
  // On a computer each person's card also says their next job and where you two stand.
  const lines = wide && snapshots[hub.id] ? peopleHere(snapshots[hub.id], session?.userId ?? "", todayIso()) : [];
  const opened = people.find((member) => member.userId === person);
  function ask(member: Member, next: MemberAction) {
    setPerson(null);
    setError("");
    setAction({ userId: member.userId, name: member.name, action: next });
  }
  return (
    <div className="c-members">
      {wide ? <Lead photo tone="house" over={hub.type} head={`${people.length === 1 ? "Just you" : `${capital(word(people.length))} people`} at ${hub.name}.`} /> : null}
      {isAdmin ? <PageAction label="Invite someone" onAdd={() => go("member-invite")} /> : null}
      <Feedback error={!action ? act.error || error || searchRecord.error : ""} message={message} />
      <RowList label={`People in ${hub.name}`}>
        {people.map((member) => {
          const me = member.userId === session?.userId;
          const line = lines.find((item) => item.userId === member.userId);
          return <Row key={member.userId} left={<Face userId={member.userId} name={member.name} size={44} communeId={hub.id} />}
            title={me ? "You" : member.name} onOpen={() => setPerson(member.userId)}
            meta={<><span>{member.role === "admin" ? "Admin" : "Member"}</span>{line ? <><span>{line.job}</span><span className={cx("wide-balance", line.coming && "is-coming")}>{line.balance}</span></> : null}</>}
            right={<ChevronRight size={17} aria-hidden="true" />} />;
        })}
      </RowList>
      {isAdmin && openInvites.length + openPersonal.length ? (
        <section className="r-section" aria-labelledby="members-invited">
          <SectionHead id="members-invited" title="Invited" count={openInvites.length + openPersonal.length} />
          <RowList labelledBy="members-invited">{openInvites.map((invite) => <Row key={invite.id} className="c-invited" title={invite.email}
            meta={<>
              <span>{[invite.role === "Admin" ? "As an admin" : "", sender(invite) ? `sent by ${sender(invite)}` : "sent", formatTimestampDay(invite.createdAt)].filter(Boolean).join(" · ")}</span>
              <State text={invite.status === "expired" ? `Expired ${formatTimestampDay(invite.expiresAt)}` : `Runs out ${formatTimestampDay(invite.expiresAt)}`} tone={invite.status === "expired" ? "attention" : "plain"} />
            </>}
            right={<>
              {invite.status === "pending" ? <RowButton disabled={pending} aria-label={`Revoke invitation for ${invite.email}`}
                onClick={() => void run(() => revokeInvite(invite.id), "Invitation revoked.")}>Revoke</RowButton> : null}
              <RowButton disabled={pending} aria-label={`New link for ${invite.email}`} onClick={() => { setError(""); setMessage(""); setReissue(invite); }}>New link</RowButton>
            </>} />)}
            {openPersonal.map((invite) => {
              const name = invite.inviteeName ?? "";
              return <Row key={invite.id} className="c-invited" left={<Face name={name} size={44} />} title={name}
                meta={<>
                  <span>{sentBy(invite)} · {formatTimestampDay(invite.createdAt)}</span>
                  <State text={invite.status === "expired" ? `Expired ${formatTimestampDay(invite.expiresAt)}` : `Works once, until ${formatTimestampDay(invite.expiresAt)}`} tone={invite.status === "expired" ? "attention" : "plain"} />
                </>}
                right={invite.status === "pending" ? <RowButton disabled={pending} aria-label={`Revoke invitation for ${name}`}
                  onClick={() => void run(() => revokeInvite(invite.id), `${name}’s link no longer works.`)}>Revoke</RowButton> : null} />;
            })}</RowList>
        </section>
      ) : null}
      {isAdmin && !wide ? <RowButton variant="primary" size="lg" block onClick={() => go("member-invite")}><UserPlus size={17} aria-hidden="true" />Invite someone</RowButton> : null}
      {isAdmin && pastInvites.length > 0 && (
        <details className="c-form-help c-invite-history">
          <summary>
            {pastInvites.length} past invitation{pastInvites.length === 1 ? "" : "s"}
          </summary>
          <ul>
            {pastInvites.map((invite) => (
              <li key={invite.id}>
                {invitee(invite)} · {invite.role.toLowerCase()} ·{" "}
                {invite.status === "accepted"
                  ? `accepted ${formatTimestampDay(invite.acceptedAt)}`
                  : `revoked ${formatTimestampDay(invite.revokedAt)}`}
                {sender(invite) ? ` · sent by ${sender(invite)}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
      {reissue && (
        <NewInviteLinkDialog
          invite={reissue}
          onClose={() => setReissue(null)}
          onDone={(text) => { setReissue(null); setMessage(text); }}
        />
      )}
      {former.length > 0 && (
        <details className="c-form-help">
          <summary>
            {former.length} former member{former.length === 1 ? "" : "s"} ·
            history retained
          </summary>
          {former.map((member) => (
            <p key={member.userId}>{member.name} · no longer has access</p>
          ))}
        </details>
      )}
      {action ? <MembershipDialog key={`${action.userId}:${action.action}`} {...action} onClose={() => setAction(null)}
        onDone={() => { setAction(null); setMessage("Membership updated."); }} /> : null}
      {opened ? <PersonDialog key={opened.userId} member={opened} act={act} onClose={() => setPerson(null)}
        lastAdmin={opened.role === "admin" && admins.length <= 1} onAsk={(next) => ask(opened, next)} /> : null}
      {act.dialogs}
    </div>
  );
}

/**
 * One person in this commune (apps/native/app/member): who they are, what is
 * between the two of you here, how they take money and what is on them. An
 * admin changes their role or removes them from the foot; you leave from yours.
 */
function PersonDialog({ member, act, lastAdmin, onAsk, onClose }: {
  member: Member; act: MoneyActions; lastAdmin: boolean; onAsk: (action: MemberAction) => void; onClose: () => void;
}) {
  const { hub, session, snapshots } = useApp();
  const now = useStanding();
  const me = member.userId === session?.userId;
  const name = firstName(member.name);
  const between = settlePeople(now.settle, now.recorded).find((item) => item.userId === member.userId && item.currency === hub.currency);
  const owe = between?.owe.filter((item) => item.communeId === hub.id) ?? [];
  const owed = between?.owed.filter((item) => item.waiting.communeId === hub.id) ?? [];
  const links = usePayeeLinks(me ? null : member.userId, hub.id);
  const total = (list: number[]) => money(list.reduce((sum, minor) => sum + minor, 0), hub.currency);
  const oweTotal = total(owe.map((item) => item.amountMinor));
  const owedTotal = total(owed.map((item) => item.debtor.amountMinor));
  const confirm = owed.find((item) => item.debtor.pending);
  const nudge = owed.find((item) => !item.debtor.pending && item.debtor.canNudge);
  const chores = (snapshots[hub.id]?.operations ?? []).filter((item) => item.kind === "task" && item.assigneeId === member.userId && item.status !== "done")
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
  // Paying, confirming or nudging takes this dialog's place.
  const swap = (action: () => void) => { onClose(); action(); };
  const manages = hub.role === "admin";
  return <Dialog title={me ? `${member.name} (you)` : member.name} onClose={onClose} className="c-person">
    <Face userId={member.userId} name={member.name} size={88} communeId={hub.id} />
    <p className="c-person-role">{member.role === "admin" ? "Admin" : "Member"} of {hub.name}</p>
    {me ? null : <section className="c-person-part" aria-labelledby="person-between">
      <h3 className="r-kicker" id="person-between">Between you in {hub.name}</h3>
      <RowList labelledBy="person-between">
        {owe.length ? <Row title={`You owe ${name} ${oweTotal}`} meta={<span>{owe.map((item) => item.title).join(", ")}</span>}
          right={<RowButton variant="primary" disabled={act.busy} aria-label={links?.length ? `Pay ${name} ${oweTotal}` : `I’ve paid ${name} ${oweTotal}`}
            onClick={() => swap(() => links?.length ? void act.pay(owe) : act.tell(owe))}>{links?.length ? "Pay" : "I’ve paid"}</RowButton>} /> : null}
        {owed.length ? <Row title={`${name} owes you ${owedTotal}`} meta={<span>{owed.map((item) => item.waiting.title).join(", ")}</span>}
          right={confirm ? <RowButton aria-label={`Review what ${name} sent`} onClick={() => swap(() => act.confirm(confirm.waiting, confirm.debtor))}>Review</RowButton>
            : nudge ? <RowButton aria-label={`Nudge ${name}`} onClick={() => swap(() => act.nudge(nudge.waiting, nudge.debtor))}>Nudge</RowButton> : null} /> : null}
        {!owe.length && !owed.length ? <Row title="All square" meta={<span>Nothing owed either way here.</span>} /> : null}
      </RowList>
    </section>}
    {links?.length ? <p className="c-takes">{name} takes {links.map((link) => <span key={link.provider}><PayMark provider={link.provider} />{PAY_PROVIDER_NAME[link.provider]}</span>)}</p> : null}
    <section className="c-person-part" aria-labelledby="person-chores">
      <h3 className="r-kicker" id="person-chores">{me ? "On you" : `On ${name}`}</h3>
      <RowList labelledBy="person-chores">
        {chores.length ? chores.map((item) => {
          const status = statusFor(item.date, now.today, "task");
          return <Row key={item.id} title={item.title} meta={<State text={status.text} tone={status.tone} />} />;
        }) : <Row title="No chores at the moment" />}
      </RowList>
    </section>
    {manages || me ? <div className="c-person-manage">
      {lastAdmin ? <p id="person-last-admin">{hub.name} must keep an admin. Make someone else one first.</p> : null}
      <div>
        {manages ? <button className="r-link" type="button" disabled={lastAdmin} aria-describedby={lastAdmin ? "person-last-admin" : undefined}
          onClick={() => onAsk(member.role === "admin" ? "member" : "admin")}>{member.role === "admin" ? "Make a member" : "Make an admin"}</button> : null}
        {me ? <button className="r-link is-danger" type="button" disabled={lastAdmin} aria-describedby={lastAdmin ? "person-last-admin" : undefined} onClick={() => onAsk("leave")}>Leave commune</button>
          : manages ? <button className="r-link is-danger" type="button" disabled={lastAdmin} onClick={() => onAsk("remove")}>Remove from commune</button> : null}
      </div>
    </div> : null}
  </Dialog>;
}
