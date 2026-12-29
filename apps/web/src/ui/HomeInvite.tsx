import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatDay } from "@commune/core";
import { useApp } from "../state";
import { LIMITS } from "../data/limits";
import { newRequestId } from "../data/requestId";
import { todayIso } from "../data/operations";
import { callOperator, loadMyInvites, type HomeInvite, type MyInvites } from "../live/operators";
import { dayOf, longDay } from "../data/ukTime";
import { Dialog } from "./components";
import { Face, Row, RowButton, RowList } from "./rows";
import { SheetField } from "./SheetForm";
import { showToast } from "./Toast";
import { useCommand } from "./useCommand";
import { Switch } from "./widgets";
import "./home-invite.css";

/*
 * A landlord or letting agent asking to pay for a home (0057). The person who
 * was invited sees what the landlord will and won't be shown before they say
 * yes, and a no is final.
 */

// Asked once for each sign-in, since hardly anyone ever has one, and again
// after an answer.
let asked: { userId: string; answer: Promise<MyInvites> } | null = null;
const listeners = new Set<() => void>();
function ask(userId: string): Promise<MyInvites> {
  if (asked?.userId !== userId) {
    const next = { userId, answer: loadMyInvites() };
    next.answer.catch(() => { if (asked === next) asked = null; });
    asked = next;
  }
  return asked.answer;
}
export function forgetHomeInvites(): void {
  asked = null;
  for (const listener of [...listeners]) listener();
}

function useMine(userId: string | undefined): MyInvites | null {
  const [mine, setMine] = useState<MyInvites | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    const listener = () => setRound((count) => count + 1);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
  useEffect(() => {
    if (!userId) return undefined;
    let live = true;
    ask(userId).then((answer) => { if (live) setMine(answer); })
      .catch(() => { if (live) setMine({ homes: [], teams: [], operator: false, approver: false }); });
    return () => { live = false; };
  }, [userId, round]);
  return mine;
}

/** Homes this person is invited to, or null until that is known. None is what anyone sees if it can't be read. */
export function useHomeInvites(userId: string | undefined): HomeInvite[] | null {
  const mine = useMine(userId);
  return useMemo(() => mine && mine.homes.filter((home) => Date.parse(home.expiresAt) > Date.now()), [mine]);
}

/** Whether this person has a landlord account, or has been asked to join a landlord's team. The account itself is at /operators. */
export function useLandlordAccount(userId: string | undefined): boolean {
  const mine = useMine(userId);
  return Boolean(mine && (mine.operator || mine.teams.length));
}

/** Home's card for someone who is invited: one line, and the way to the whole of it. */
export function HomeInviteNote() {
  const { session, go } = useApp();
  const invite = useHomeInvites(session?.userId)?.[0];
  if (!invite) return null;
  return <section className="r-panel c-home-invited" aria-labelledby="home-invited-title">
    <div>
      <h2 id="home-invited-title">{invite.operator} would like to pay for your commune</h2>
      <p>For {invite.reference}. Answer by {formatDay(dayOf(invite.expiresAt), todayIso())}.</p>
    </div>
    <RowButton onClick={() => go("your-home")}>Have a look</RowButton>
  </section>;
}

export function HomeInviteCard({ invite }: { invite: HomeInvite }) {
  const { places, landlords, snapshots, session, refresh, go } = useApp();
  const id = useId();
  const command = useCommand();
  const mine = places.filter((place) => place.role === "admin" && place.type !== "Trip" && !landlords[place.id]);
  // Someone moving in starts afresh, so what's in their old commune stays there.
  const [chosen, setChosen] = useState(() => invite.startsOn ? "" : mine[0]?.id ?? "");
  const [name, setName] = useState("");
  const [elsewhere, setElsewhere] = useState<string[]>([]);
  const [refusing, setRefusing] = useState(false);
  const requestId = useRef(newRequestId());
  const place = mine.find((item) => item.id === chosen);
  const people = place ? snapshots[place.id]?.members.filter((member) => member.active !== false) : [];

  const answer = (accept: boolean) => callOperator<{ communeId?: string }>("answer_home_invite", {
    p_invite_id: invite.id, p_accept: accept, p_commune_id: accept ? place?.id ?? null : null, p_name: accept && !place ? name.trim() : null,
    p_elsewhere: accept && place ? elsewhere : [], p_request_id: requestId.current,
  });
  async function yes() {
    if (!place && !name.trim()) { command.setProblem("Give your commune a name."); document.getElementById(`${id}-name`)?.focus(); return; }
    let communeId: string | undefined;
    if (!await command.run(async () => { communeId = (await answer(true)).communeId; await refresh(); })) return;
    forgetHomeInvites();
    showToast({ text: `${invite.operator} pays for ${place?.name ?? name.trim()} now.` });
    go("your-home", communeId ? { hub: communeId } : undefined);
  }
  async function no() {
    if (!await command.run(() => answer(false))) return;
    setRefusing(false);
    forgetHomeInvites();
    showToast({ text: "Turned down." });
    if (!Object.keys(landlords).length) go("home");
  }

  return <section className="r-panel c-home-invite" aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>{invite.operator} would like to pay for your commune</h2>
    <p className="c-home-invite-for">For {invite.reference}{invite.building && invite.building !== "Other homes" ? `, ${invite.building}` : ""}{invite.startsOn ? `, from ${longDay(invite.startsOn)}` : ""}. It’s free for everyone who lives there, and you still run it.</p>
    <div className="c-home-invite-sees">
      <div><h3>They see</h3><ul><li>The names of the people who live there</li><li>Repairs you send, and your answers about visits</li></ul></div>
      <div><h3>They never see</h3><ul><li>Your bills, balances or payments</li><li>Your chores, notes or messages</li></ul></div>
    </div>
    <form noValidate onSubmit={(event) => { event.preventDefault(); void yes(); }}>
      {mine.length ? <SheetField id={`${id}-which`} label="Which commune is it for?">
        <select id={`${id}-which`} value={chosen} disabled={command.busy} onChange={(event) => { setChosen(event.target.value); setElsewhere([]); }}>
          {mine.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          <option value="">Start a new one</option>
        </select>
      </SheetField> : null}
      {place ? null : <SheetField id={`${id}-name`} label="Name your commune">
        <input id={`${id}-name`} type="text" autoComplete="off" maxLength={LIMITS.communeName} placeholder="Park Road" value={name} disabled={command.busy} onChange={(event) => { setName(event.target.value); command.setProblem(""); }} />
      </SheetField>}
      {place && people && people.length > 1 ? <div className="c-home-invite-people">
        <h3 id={`${id}-people`}>Who lives there?</h3>
        <RowList labelledBy={`${id}-people`}>{people.map((member) => {
          const me = member.userId === session?.userId;
          return <Row key={member.userId} left={<Face userId={member.userId} name={member.name} communeId={place.id} />} title={me ? "You" : member.name}
            right={me ? null : <Switch label={`${member.name} lives there`} checked={!elsewhere.includes(member.userId)} disabled={command.busy}
              onChange={(next) => setElsewhere(next ? elsewhere.filter((item) => item !== member.userId) : [...elsewhere, member.userId])} />} />;
        })}</RowList>
        <p className="r-note">{invite.operator} only sees the names switched on. Everyone in {place.name} is told, and can change their own.</p>
      </div> : null}
      {command.problem && !refusing ? <p className="r-error" role="alert">{command.problem}</p> : null}
      <div className="c-home-foot">
        <RowButton size="md" disabled={command.busy} onClick={() => { command.setProblem(""); setRefusing(true); }}>No thanks</RowButton>
        <RowButton size="md" variant="primary" type="submit" busy={command.busy} disabled={!people}>{command.busy ? "Saving…" : "Yes, let them pay"}</RowButton>
      </div>
    </form>
    {refusing ? <Dialog title={`Say no to ${invite.operator}?`} pending={command.busy} onClose={() => setRefusing(false)}>
      <p>They only see that it wasn’t accepted. Nothing changes in your communes.</p>
      {command.problem ? <p className="r-error" role="alert">{command.problem}</p> : null}
      <div className="c-home-foot"><RowButton size="md" disabled={command.busy} onClick={() => setRefusing(false)}>Go back</RowButton>
        <RowButton size="md" variant="primary" busy={command.busy} onClick={() => void no()}>Say no</RowButton></div>
    </Dialog> : null}
  </section>;
}
