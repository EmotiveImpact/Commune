import { useState, type FormEvent } from "react";
import { ago, count, day } from "../data/format";
import { ABILITIES, ROLES, ROLE_LIST } from "../data/roles";
import { call, changed, useCall } from "../data/source";
import type { Role, Team } from "../data/types";
import { useSession } from "../session";
import { Avatar, Button, Choices, Icon, List, Row, say, Section, State, Sure, useDoing, Waiting, Window, Wrong } from "../ui/kit";
import { Page } from "../ui/Page";

const DID: Record<string, string> = { joined: "Joined the team", opened_person: "Opened somebody’s record", allowed_mail: "Let emails through again", turned_on: "Turned on", turned_off: "Turned off", local_watching: "Local: watching", local_next: "Local: chosen as next", local_paused: "Local: not now", invited: "Invited", withdrew: "Took back an invitation", removed: "Removed from the team", changed_role: "Changed a role", approved: "Approved a landlord", refused: "Refused a landlord", closed: "Closed a landlord" };
const SWITCH: Record<string, string> = { remind: "the reminder before a free week ends", limits: "plan limits", pause: "pausing unpaid communes" };
const roleName = (value: string | null) => (value && value in ROLES ? ROLES[value as Role].name : value);
type Tab = "who" | "can" | "log";

export function TeamPage() {
  const { me } = useSession(), { data: team, error, again } = useCall<Team>("admin_people"), [tab, setTab] = useState<Tab>("who"), [whose, setWhose] = useState(""), [inviting, setInviting] = useState(false), [changing, setChanging] = useState<Team["team"][number] | null>(null);
  if (!team) return <Page of="team"><Waiting error={error} again={again} /></Page>;
  const log = team.log.filter((item) => !whose || item.by === whose), withdraw = (id: string) => void call("withdraw_admin_invite", { p_invite_id: id }).then(() => say("Taken back"), (problem: Error) => say(problem.message)).finally(changed);
  return (
    <Page of="team" buttons={<Button onClick={() => setInviting(true)}><Icon name="plus" />Add someone</Button>}>
      <Choices label="Part of the page" value={tab} onPick={setTab} of={[["who", "People"], ["can", "What each role can do"], ["log", "Who did what"]]} />
      {tab === "who" && <><div className="grid3 t0">{team.team.map((person) => { const here = !!person.seenAt && Date.now() - Date.parse(person.seenAt) < 600_000; return <div className="card" key={person.id}><div className="tm"><Avatar name={person.name} here={here} /><div className="g"><div className="t">{person.name}</div><div className="s">{ROLES[person.role].name}</div></div></div><p>{ROLES[person.role].what}.</p><p className="s">{here ? <State tone="ok">Here now</State> : person.seenAt ? `Last here ${ago(person.seenAt).toLowerCase()}` : "Hasn’t been here yet"}{person.holds ? `, ${count(person.holds, "thing")} to do` : ""}</p>{person.id !== me.id && <div className="ft"><Button onClick={() => setChanging(person)}>Change</Button></div>}</div>; })}</div>
        {team.invites.length > 0 && <Section className="mt1 wide" title="Invited" count={team.invites.length}><List>{team.invites.map((invite) => <Row key={invite.id} title={invite.email} small={`${ROLES[invite.role].name}, until ${day(invite.expiresAt)}`} after={<Button onClick={() => withdraw(invite.id)}>Take it back</Button>} />)}</List></Section>}</>}
      {tab === "can" && <><div className="card tw"><table className="tb ab"><thead><tr><th>They can</th>{ROLE_LIST.map((role) => <th key={role}>{ROLES[role].name}</th>)}</tr></thead><tbody>{ABILITIES.map(([what, roles]) => <tr key={what}><th scope="row">{what}</th>{ROLE_LIST.map((role) => <td key={role}>{roles.includes(role) ? <span className="yes" role="img" aria-label="Yes">✓</span> : <span className="s" role="img" aria-label="No">–</span>}</td>)}</tr>)}<tr><th scope="row">Open somebody’s bills, notes or chores</th><td colSpan={5} className="s">Nobody, not even an owner</td></tr></tbody></table></div><p className="s ft0">The database holds everyone to this, whatever the screen shows.</p></>}
      {tab === "log" && <><div className="tools"><label className="s pickone">Show <select value={whose} onChange={(event) => setWhose(event.target.value)}><option value="">everyone</option>{[...new Set(team.log.map((item) => item.by))].map((name) => <option key={name}>{name}</option>)}</select></label></div>
        <List empty="Nothing yet.">{log.map((item, index) => <Row key={index} before={<Avatar name={item.by} small />} title={DID[item.action] ?? item.action} small={[item.action.startsWith("turned") ? SWITCH[item.subject ?? ""] ?? item.subject : roleName(item.subject), roleName(item.detail)].filter(Boolean).join(". ")} after={<span className="s tr">{item.by}<br />{ago(item.at)}</span>} />)}</List><p className="s ft0">The latest 200. Nobody can edit or delete this list, owners included.</p></>}
      {inviting && <Invite onClose={() => setInviting(false)} />}{changing && <Change person={changing} onClose={() => setChanging(null)} />}
    </Page>
  );
}
function RoleField({ role, onPick }: { role: Role; onPick: (role: Role) => void }) {
  return <label className="f">What they’ll do<select value={role} onChange={(event) => onPick(event.target.value as Role)}>{ROLE_LIST.map((id) => <option key={id} value={id}>{ROLES[id].name}: {ROLES[id].what.replace(/^./, (letter) => letter.toLowerCase())}</option>)}</select></label>;
}
function Invite({ onClose }: { onClose: () => void }) {
  const [email, setEmail] = useState(""), [role, setRole] = useState<Role>("support"), { busy, error, run } = useDoing();
  return <Window title="Add someone to the team" small="They sign in with this email and are asked to join. It lasts a week. Tell them yourself for now: no email is sent." onClose={onClose}><form onSubmit={(event: FormEvent) => { event.preventDefault(); void run(() => call("invite_admin", { p_email: email.trim(), p_role: role }), `${email.trim()} can join now`, onClose); }}><label className="f">Their email<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label><RoleField role={role} onPick={setRole} />{error && <Wrong>{error}</Wrong>}<div className="act"><Button onClick={onClose}>Cancel</Button><Button main submit disabled={busy}>Invite them</Button></div></form></Window>;
}
function Change({ person, onClose }: { person: Team["team"][number]; onClose: () => void }) {
  const [role, setRole] = useState(person.role), [removing, setRemoving] = useState(false), { busy, error, run } = useDoing();
  if (removing) return <Sure danger title={`Remove ${person.name}?`} small={`They can’t use admin from now on.${person.holds ? " What they had goes back to nobody." : ""}`} button="Remove" onClose={onClose} onYes={() => call("change_admin", { p_user_id: person.id, p_role: null })} done={`${person.name} is off the team`} />;
  return <Window title={person.name} small={person.email} onClose={onClose}><RoleField role={role} onPick={setRole} />{error && <Wrong>{error}</Wrong>}<div className="act"><Button far onClick={() => setRemoving(true)}>Remove from the team</Button><Button main disabled={busy || role === person.role} onClick={() => void run(() => call("change_admin", { p_user_id: person.id, p_role: role }), `${person.name} is now ${ROLES[role].name}`, onClose)}>Save</Button></div></Window>;
}
