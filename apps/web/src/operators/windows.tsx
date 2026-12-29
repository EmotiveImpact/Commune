import { useRef, useState, type ReactNode } from "react";
import { formatDay } from "@commune/core";
import { newRequestId } from "../data/requestId";
import { keptFile } from "./files";
import { callOperator, storeHomeFile, type CertificateKind, type OperatorAccount, type OperatorBilling, type OperatorHome, type OperatorWork, type PackSection, type StaffRole } from "../live/operators";
import {
  addDays, can, CERTIFICATE_NAMES, count, daysFrom, dueTag, EMAIL, groupOf, homeTag, longDay, nextReference, readHomes, repairTag, ROLE_WORDS, said, slot, SLOTS, visitTag, agoWords,
} from "./logic";
import { Actions, Btn, Choice, Field, FileButton, Form, KeptFile, Link2, Problem, Status, typed, useCommand, Window } from "./parts";

export type Shown =
  | { window: "home" | "invite" | "move" | "stop" | "repair" | "pass" | "visit"; id: string }
  | { window: "visit-new"; id: string; why?: string; visitId?: string }
  | { window: "add" | "notice" | "person" }
  | { window: "bulk" | "pack" | "pack-seen"; building: string }
  | { window: "certificate"; id: string; kind: CertificateKind }
  | { window: "certificate-new"; id: string; kind: CertificateKind }
  | { window: "member"; id: string }
  | { window: "seen"; title: string; body: ReactNode };

export type Desk = {
  account: OperatorAccount;
  work: OperatorWork | null;
  /** Null for a role that doesn't deal with money. */
  billing: OperatorBilling | null;
  show: (shown: Shown | null) => void;
  /** Runs a command, loads the account again, and says so in a line at the foot of the page. */
  save: (name: string, args: Record<string, unknown>, done?: string) => Promise<unknown>;
  say: (words: string) => void;
  /** Reads the account again. */
  load: () => Promise<void>;
};

const hours = SLOTS.map((from) => [from, slot(from)] as const);
const Cancel = ({ desk }: { desk: Desk }) => <Btn onClick={() => desk.show(null)}>Cancel</Btn>;

export function Windows({ shown, desk }: { shown: Shown; desk: Desk }) {
  const { account, work, show } = desk;
  const close = () => show(null);
  const home = "id" in shown ? account.homes.find((item) => item.id === shown.id) : undefined;
  const gone = <Window title="That’s changed" close={close}><p>It isn’t in your list any more.</p><Actions><Btn main onClick={close}>OK</Btn></Actions></Window>;
  switch (shown.window) {
    case "add": return <AddHomes desk={desk} />;
    case "notice": return <NewNotice desk={desk} />;
    case "person": return <AddPerson desk={desk} />;
    case "member": return <Member desk={desk} id={shown.id} />;
    case "bulk": return <InviteMany desk={desk} building={shown.building} />;
    case "pack": return <PackEditor desk={desk} building={shown.building} />;
    case "pack-seen": return <Seen desk={desk} title="What the residents see"><PackPreview desk={desk} building={shown.building} /></Seen>;
    case "seen": return <Seen desk={desk} title={shown.title}>{shown.body}</Seen>;
    case "repair": {
      const repair = work?.repairs.find((item) => item.id === shown.id);
      return repair ? <RepairWindow desk={desk} repair={repair} /> : gone;
    }
    case "pass": {
      const repair = work?.repairs.find((item) => item.id === shown.id);
      return repair ? <PassOn desk={desk} repair={repair} /> : gone;
    }
    case "visit": {
      const visit = work?.visits.find((item) => item.id === shown.id);
      return visit ? <VisitWindow desk={desk} visit={visit} /> : gone;
    }
    case "visit-new": return <NewVisit desk={desk} id={shown.id} why={shown.why} visitId={shown.visitId} />;
    case "home": return home ? <HomeWindow desk={desk} home={home} /> : gone;
    case "invite": return home ? <Invite desk={desk} home={home} /> : gone;
    case "move": return home ? <Move desk={desk} home={home} /> : gone;
    case "stop": return home ? <Stop desk={desk} home={home} /> : gone;
    case "certificate": return home ? <CertificateWindow desk={desk} home={home} kind={shown.kind} /> : gone;
    case "certificate-new": return home ? <NewCertificate desk={desk} home={home} kind={shown.kind} /> : gone;
  }
}

function Seen({ desk, title, children }: { desk: Desk; title: string; children: ReactNode }) {
  return <Window title={title} close={() => desk.show(null)}><div className="pv">{children}</div><Actions><Btn main onClick={() => desk.show(null)}>Done</Btn></Actions></Window>;
}

// Homes ------------------------------------------------------------------------------------

function HomeWindow({ desk, home }: { desk: Desk; home: OperatorHome }) {
  const { account: { today, me }, work, show, save } = desk;
  const command = useCommand();
  const change = (action: string, done: string) => command.run(async () => { await save("change_operator_home", { p_home_id: home.id, p_action: action }, done); show(null); });
  const mine = can(me.role, "homes");
  const open = work?.repairs.filter((repair) => repair.homeId === home.id && repair.status !== "fixed") ?? [];
  const about: Record<OperatorHome["state"], string> = {
    on: "A resident runs this commune.",
    moving: home.movingOn ? `New residents move in on ${longDay(home.movingOn)}. ${home.nextSaidYes ? "They’ve said yes." : home.invite ? "They’ve been invited." : "Nobody has been invited yet."}` : "",
    ending: home.endsOn ? `You stop paying on ${longDay(home.endsOn)}. The residents keep their commune.` : "",
    invited: "We’ll tell you when they say yes. If they don’t, you won’t be told why.",
    new: "Invite one resident to lead it. It costs nothing until they say yes.",
    back: "The invitation wasn’t accepted. You can invite someone else.",
  };
  return (
    <Window title={home.reference} close={() => show(null)}>
      <p className="s">{home.building}</p>
      <p className="gap"><Status tag={homeTag(home, today)} /></p>
      <p>{about[home.state]}</p>
      {home.invite?.email ? <p className="s gap">Sent to {home.invite.email}</p> : null}
      {home.people ? (
        <div className="box">
          <p className="t">{home.people.length ? `Who lives here (${home.people.length})` : "Nobody is marked as living here"}</p>
          {home.people.length ? <ul className="people">{home.people.map((name, index) => <li key={index}>{name}</li>)}</ul> : null}
          <p className="s">The residents keep this list up to date themselves. It doesn’t replace your right to rent checks.</p>
        </div>
      ) : null}
      {me.role !== "billing" ? (
        <div className="box rows">
          {said(home) ? <div className="r"><div className="g"><p className="t">Repairs</p><p className="s">{open.length ? open[0].title : "None open"}</p></div>{open.length ? <Btn onClick={() => show({ window: "repair", id: open[0].id })}>Open</Btn> : null}</div> : null}
          {(["gas", "electrics"] as const).map((kind) => {
            const held = work?.certificates.find((item) => item.homeId === home.id && item.kind === kind);
            return <div className="r" key={kind}><div className="g"><p className="t">{CERTIFICATE_NAMES[kind]}</p>{held ? <Status tag={dueTag(held.dueOn, today)} /> : <p className="s">No certificate added</p>}</div>
              {held ? <Btn onClick={() => show({ window: "certificate", id: home.id, kind })}>Open</Btn> : can(me.role, "certificates") ? <Btn onClick={() => show({ window: "certificate-new", id: home.id, kind })}>Add</Btn> : null}</div>;
          })}
        </div>
      ) : null}
      <Problem words={command.problem} />
      <Actions>
        {!mine ? <Btn main onClick={() => show(null)}>Done</Btn>
          : home.state === "on" ? <><Btn className="far" onClick={() => show({ window: "stop", id: home.id })}>Stop paying</Btn><Btn onClick={() => show({ window: "visit-new", id: home.id })}>Ask to visit</Btn><Btn main onClick={() => show({ window: "move", id: home.id })}>New residents moving in</Btn></>
            : home.state === "moving" ? <>{home.nextSaidYes ? null : <Btn className="far" disabled={command.busy} onClick={() => change("cancel_move", "Change cancelled.")}>Cancel the change</Btn>}
              {home.nextSaidYes ? <Btn main onClick={() => show(null)}>Done</Btn> : home.invite ? <Btn main disabled={command.busy} onClick={() => show({ window: "invite", id: home.id })}>Send again</Btn> : <Btn main onClick={() => show({ window: "invite", id: home.id })}>Invite the new lead</Btn>}</>
              : home.state === "ending" ? <Btn main disabled={command.busy} onClick={() => change("keep", `You’re still paying for ${home.reference}.`)}>Keep paying</Btn>
                : home.state === "invited" ? <><Btn className="far" disabled={command.busy} onClick={() => change("cancel_invite", "Invitation cancelled.")}>Cancel the invitation</Btn><Btn main onClick={() => show({ window: "invite", id: home.id })}>Send again</Btn></>
                  : <><Btn className="far" disabled={command.busy} onClick={() => command.run(async () => { await save("remove_operator_home", { p_home_id: home.id }, `${home.reference} removed.`); show(null); })}>Remove this home</Btn><Btn main onClick={() => show({ window: "invite", id: home.id })}>Invite a resident</Btn></>}
      </Actions>
    </Window>
  );
}

function NotYet({ desk, words = "Invitations open once we’ve checked your business. We’ll email you." }: { desk: Desk; words?: string }) {
  return <Window title="Not yet" close={() => desk.show(null)}><p className="gap">{words}</p><Actions><Btn main onClick={() => desk.show(null)}>OK</Btn></Actions></Window>;
}

/** What the invited resident reads before answering. The real page is /your-home. */
export function InvitePreview({ operator }: { operator: string }) {
  return (
    <>
      <h3>{operator} would like to pay for your commune.</h3>
      <p className="s">You’d run it. It’s yours, and it stays yours if they stop paying.</p>
      <div className="inn"><p className="t">They will see</p><ul className="k"><li>Who lives here, by name</li><li>Repairs and answers you send them</li></ul></div>
      <div className="inn"><p className="t">They will never see</p><ul className="k no"><li>Your bills, balances and payments</li><li>Your chores, notes and messages</li></ul></div>
    </>
  );
}

function Invite({ desk, home }: { desk: Desk; home: OperatorHome }) {
  const { account, show, save } = desk;
  const command = useCommand();
  const request = useRef(newRequestId());
  if (account.operator.status !== "approved") return <NotYet desk={desk} />;
  const moving = home.state === "moving";
  const again = Boolean(home.invite);
  return (
    <Window title={again ? `Send ${home.reference}’s invitation again` : moving ? "Who leads the new residents?" : `Who should lead ${home.reference}?`} close={() => show(null)}>
      <Form submit={(form) => {
        const email = typed(form, "email");
        if (!EMAIL.test(email)) return command.setProblem("Enter an email address.");
        void command.run(async () => {
          await save("invite_to_homes", { p_invites: [{ homeId: home.id, email }], p_request_id: request.current }, "Invited. This is what they’ll see.");
          show({ window: "seen", title: "What the resident sees", body: <InvitePreview operator={account.operator.name} /> });
        });
      }}>
        <p className="s">Someone who {moving ? "is moving in" : "lives there"}. They invite everyone else.</p>
        <Field label="Their email" name="email" type="email" placeholder="resident@example.com" defaultValue={home.invite?.email ?? ""} />
        <Problem words={command.problem} />
        <p className="s gap">The invitation lasts 7 days.</p>
        <Actions><Cancel desk={desk} /><Btn main type="submit" disabled={command.busy}>{command.busy ? "Sending…" : again ? "Send again" : "Send invitation"}</Btn></Actions>
      </Form>
    </Window>
  );
}

function InviteMany({ desk, building }: { desk: Desk; building: string }) {
  const { account, show, save } = desk;
  const command = useCommand();
  const request = useRef(newRequestId());
  const [homes] = useState(() => account.homes.filter((home) => home.building === building && groupOf(home) === "new"));
  if (account.operator.status !== "approved") return <NotYet desk={desk} />;
  return (
    <Window title={`Invite ${count(homes.length)}`} close={() => show(null)}>
      <Form submit={(form) => {
        const invites = homes.map((home) => ({ home, email: typed(form, home.id) })).filter((item) => item.email);
        const wrong = invites.find((item) => !EMAIL.test(item.email));
        if (!invites.length) return command.setProblem("Enter at least one email address.");
        if (wrong) return command.setProblem(`Check the email for ${wrong.home.reference}.`);
        void command.run(async () => {
          await save("invite_to_homes", { p_invites: invites.map(({ home, email }) => ({ homeId: home.id, email })), p_request_id: request.current }, `${count(invites.length, "invitation")} sent.`);
          show(null);
        });
      }}>
        <p className="s">One resident in each. Leave any blank to do later.</p>
        {homes.map((home) => <Field key={home.id} label={home.reference} name={home.id} type="email" placeholder="resident@example.com" />)}
        <Problem words={command.problem} />
        <Actions><Cancel desk={desk} /><Btn main type="submit" disabled={command.busy}>{command.busy ? "Sending…" : "Send invitations"}</Btn></Actions>
      </Form>
    </Window>
  );
}

function Move({ desk, home }: { desk: Desk; home: OperatorHome }) {
  const { account: { today, operator }, show, save } = desk;
  const command = useCommand();
  const request = useRef(newRequestId());
  if (operator.status !== "approved") return <NotYet desk={desk} />;
  return (
    <Window title={`New residents in ${home.reference}`} close={() => show(null)}>
      <Form submit={(form) => {
        const day = typed(form, "day");
        const email = typed(form, "email");
        if (!day || daysFrom(today, day) < 1) return command.setProblem("Choose a day from tomorrow.");
        if (email && !EMAIL.test(email)) return command.setProblem("Enter an email address, or leave it for later.");
        void command.run(async () => {
          await save("move_operator_home", { p_home_id: home.id, p_moving_on: day, p_email: email || null, p_request_id: request.current }, `${home.reference} changes over on ${formatDay(day, today)}.`);
          show(null);
        });
      }}>
        <Field label="When do they move in?" name="day" type="date" min={addDays(today, 1)} defaultValue={addDays(today, 28)} />
        <Field label="Who leads the new residents?" hint="You can do this later" name="email" type="email" placeholder="resident@example.com" />
        <Problem words={command.problem} />
        <div className="box"><p className="t">What happens that day</p><ul className="k">
          <li>The people leaving keep their commune, bills and notes. You stop paying for it.</li>
          <li>The new residents start with an empty one. They never see the old bills.</li>
          <li>Repairs, certificates and the home pack stay with the home.</li></ul></div>
        <Actions><Cancel desk={desk} /><Btn main type="submit" disabled={command.busy}>Set it up</Btn></Actions>
      </Form>
    </Window>
  );
}

function Stop({ desk, home }: { desk: Desk; home: OperatorHome }) {
  const { account: { today }, billing, show, save } = desk;
  const command = useCommand();
  const last = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return (
    <Window title={`Stop paying for ${home.reference}?`} close={() => show(null)}>
      <ul className="k gap"><li>You stop paying on {longDay(last)}.</li>{billing?.started && home.since && home.since.slice(0, 7) === today.slice(0, 7) ? <li>This month goes on your next bill, as it’s their first.</li> : null}<li>The residents keep their commune and everything in it.</li><li>They’re told, and can choose to pay for it themselves.</li></ul>
      <Problem words={command.problem} />
      <Actions><Btn disabled={command.busy} onClick={() => command.run(async () => { await save("change_operator_home", { p_home_id: home.id, p_action: "stop" }, `You stop paying for ${home.reference} on ${formatDay(last, today)}.`); show(null); })}>Stop paying</Btn>
        <Btn main onClick={() => show(null)}>Keep paying</Btn></Actions>
    </Window>
  );
}

function AddHomes({ desk }: { desk: Desk }) {
  const { account, show, save } = desk;
  const [list, setList] = useState(false);
  const [text, setText] = useState("");
  const command = useCommand();
  const request = useRef(newRequestId());
  const input = useRef<HTMLInputElement>(null);
  const checking = account.operator.status !== "approved";
  const groups = [...new Set(account.homes.map((home) => home.building))];
  const { ready, problems } = readHomes(text, account.homes);
  const invited = checking ? 0 : ready.filter((home) => home.email).length;
  const add = (homes: { reference: string; building: string; email?: string }[], done: string) => command.run(async () => {
    await save("add_operator_homes", { p_homes: homes, p_request_id: request.current }, done);
    show(null);
  });
  return (
    <Window title="Add homes" wide={list} close={() => show(null)}>
      <div className="seg"><button type="button" aria-pressed={!list} onClick={() => setList(false)}>A few</button><button type="button" aria-pressed={list} onClick={() => setList(true)}>From a list</button></div>
      {!list ? (
        <Form submit={(form) => {
          const number = Number(typed(form, "number"));
          const building = typed(form, "building") || "Other homes";
          if (!Number.isInteger(number) || number < 1 || number > 50) return command.setProblem("Enter a number from 1 to 50. For more, use a list.");
          const first = nextReference(account.homes);
          void add(Array.from({ length: number }, (_, index) => ({ reference: `P-${first + index}`, building })), `${count(number)} added to ${building}.`);
        }}>
          <div className="two"><Field label="How many?" name="number" type="number" min={1} max={50} defaultValue={1} />
            <Field label="Building or group" name="building" list="op-buildings" maxLength={30} defaultValue={groups[0] ?? ""} placeholder="North block" /></div>
          <datalist id="op-buildings">{groups.map((group) => <option key={group} value={group} />)}</datalist>
          <Problem words={command.problem} />
          <p className="s gap">Each home gets a reference, starting at P-{nextReference(account.homes)}. You pay nothing until a resident says yes.</p>
          <Actions><Cancel desk={desk} /><Btn main type="submit" disabled={command.busy}>Add homes</Btn></Actions>
        </Form>
      ) : (
        <Form submit={() => { if (ready.length) void add(ready.map((home) => ({ reference: home.reference, building: home.building, ...(checking || !home.email ? {} : { email: home.email }) })), `${count(ready.length)} added${invited ? `, ${count(invited, "invitation")} sent` : ""}.`); }}>
          <label className="f">One home on each line: reference, building, resident’s email
            <textarea className="tall" rows={6} value={text} onChange={(event) => { setText(event.target.value.slice(0, 200_000)); request.current = newRequestId(); }} placeholder={"P-1301, West block, resident@example.com\nP-1302, West block"} /></label>
          <p className="gap"><Link2 onClick={() => input.current?.click()}>Choose a spreadsheet (.csv)</Link2></p>
          <input ref={input} type="file" accept=".csv,.txt,text/csv,text/plain" hidden aria-label="Choose a spreadsheet"
            onChange={(event) => { void event.target.files?.[0]?.text().then((value) => { setText(value.slice(0, 200_000)); request.current = newRequestId(); }); event.target.value = ""; }} />
          {ready.length || problems.length ? <div className="box" role="status"><p className="t">{count(ready.length)} ready{invited ? ` and ${count(invited, "resident")} to invite` : ""}</p>
            {problems.slice(0, 5).map((item) => <p className="err" key={item.line}>Line {item.line}: {item.reference || "this"} {item.why}.</p>)}
            {problems.length > 5 ? <p className="err">And {problems.length - 5} more.</p> : null}
            {problems.length ? <p className="s">Lines with a problem are left out.</p> : null}
            {checking && ready.some((home) => home.email) ? <p className="s">Invitations wait until we’ve checked you, so the emails aren’t kept.</p> : null}</div> : null}
          <Problem words={command.problem} />
          <Actions><Cancel desk={desk} /><Btn main type="submit" disabled={command.busy || !ready.length}>{ready.length ? `Add ${count(ready.length)}${invited ? ` and invite ${invited}` : ""}` : "Add homes"}</Btn></Actions>
        </Form>
      )}
    </Window>
  );
}

// Repairs and visits --------------------------------------------------------------------------

function RepairWindow({ desk, repair }: { desk: Desk; repair: OperatorWork["repairs"][number] }) {
  const { account: { today, me, homes }, show, save } = desk;
  const command = useCommand();
  const reference = homes.find((home) => home.id === repair.homeId)?.reference ?? "";
  const mine = can(me.role, "repairs") && repair.status !== "fixed";
  const booked = repair.bookedOn && repair.bookedOn >= today ? repair.bookedOn : addDays(today, 1);
  return (
    <Window title={repair.title} close={() => show(null)}>
      <p className="s">{reference}, sent {agoWords(repair.sentAt, today)}</p>
      <p className="gap"><Status tag={repairTag(repair, today)} /></p>
      {repair.detail ? <p className="pre">{repair.detail}</p> : null}
      {repair.fileId ? <KeptFile id={repair.fileId} name={repair.title} photo /> : null}
      {repair.status === "booked" ? <p className="gap">Booked for {longDay(repair.bookedOn!)}, {slot(repair.bookedFrom!)}.</p> : null}
      {repair.reply ? <div className="box"><p className="s">Your message</p><p>{repair.reply}</p></div> : null}
      {mine ? <div className="box pass"><p className="g">{repair.job ? <>With <b>{repair.job.to}</b></> : "Sending someone who isn’t on Commune?"}</p>
        <Btn onClick={() => show({ window: "pass", id: repair.id })}>{repair.job ? "Their link" : "Pass it on"}</Btn></div> : null}
      {!mine ? <Actions><Btn main onClick={() => show(null)}>Done</Btn></Actions> : (
        <Form submit={(form) => {
          const day = typed(form, "day");
          if (!day || daysFrom(today, day) < 0) return command.setProblem("Choose today or later.");
          const from = Number(form.get("from"));
          void command.run(async () => {
            await save("answer_home_repair", { p_repair_id: repair.id, p_expected_version: repair.version, p_fixed: false, p_on: day, p_from: from, p_message: typed(form, "message") || null }, `${reference} has been told: ${longDay(day)}, ${slot(from)}.`);
            show(null);
          });
        }}>
          <div className="two"><Field label="When will someone look at it?" name="day" type="date" min={today} defaultValue={booked} /><Choice label="Time" name="from" options={hours} defaultValue={repair.bookedFrom ?? 9} /></div>
          <Field label="Message to the home" hint="If you like" name="message" maxLength={140} placeholder="A plumber is coming." />
          <Problem words={command.problem} />
          <Actions>
            <Btn className="far" disabled={command.busy} onClick={() => command.run(async () => { await save("answer_home_repair", { p_repair_id: repair.id, p_expected_version: repair.version, p_fixed: true, p_on: null, p_from: null, p_message: null }, `Marked as fixed. ${reference} has been told.`); show(null); })}>Mark as fixed</Btn>
            <Cancel desk={desk} /><Btn main type="submit" disabled={command.busy}>{repair.status === "new" ? "Tell them" : "Change the date"}</Btn></Actions>
        </Form>
      )}
    </Window>
  );
}

/** Passing a repair to a plumber: a link that opens this one job, to send however they like. */
function PassOn({ desk, repair }: { desk: Desk; repair: OperatorWork["repairs"][number] }) {
  const { account: { homes, today }, show, save } = desk;
  const command = useCommand();
  const request = useRef(newRequestId());
  const [copied, setCopied] = useState(false);
  const reference = homes.find((home) => home.id === repair.homeId)?.reference ?? "";
  const back = () => show({ window: "repair", id: repair.id });
  const { job } = repair;
  if (!job) return (
    <Window title="Pass it on" close={back}>
      <p className="s">They get a link to this repair and can say when they’re coming and when it’s fixed. No account needed.</p>
      <Form submit={(form) => {
        if (typed(form, "to").length < 2) return command.setProblem("Say who it’s for.");
        void command.run(() => save("pass_home_repair", { p_repair_id: repair.id, p_to: typed(form, "to"), p_note: typed(form, "note") || null, p_request_id: request.current }));
      }}>
        <Field label="Who’s it for?" name="to" maxLength={60} placeholder="Dave’s Plumbing" />
        <label className="f">What do they need to know? <em>If you like</em><textarea name="note" maxLength={300} placeholder="The address, where the keys are, who to ring" /></label>
        <p className="s gap">They see {reference}, what’s wrong and the photo. They never see who lives there or your other homes.</p>
        <Problem words={command.problem} />
        <Actions><Btn onClick={back}>Back</Btn><Btn main type="submit" disabled={command.busy}>Make the link</Btn></Actions>
      </Form>
    </Window>
  );
  const link = `${window.location.origin}/job/${job.token}`;
  return (
    <Window title={`Send this to ${job.to}`} close={() => show(null)}>
      <p className="s">It opens this repair at {reference} and nothing else. It works until {formatDay(job.endsOn, today)}.</p>
      <div className="box"><p className="link">{link}</p></div>
      {job.note ? <div className="box"><p className="s">Your note to them</p><p className="pre">{job.note}</p></div> : null}
      {copied && !command.problem ? <p className="s gap" role="status">Copied. Paste it in a message to them.</p> : null}
      <Problem words={command.problem} />
      <Actions>
        <Btn className="far" disabled={command.busy} onClick={() => command.run(async () => { await save("end_repair_job", { p_job_id: job.id }, `${job.to}’s link has ended.`); back(); })}>End the link</Btn>
        <Btn onClick={back}>Back</Btn>
        <Btn main onClick={() => command.run(async () => {
          try { await navigator.clipboard.writeText(`${repair.title}, ${reference}. See the job and say when you’re coming: ${link}`); } catch { throw new Error("It couldn’t be copied. Press and hold the link instead."); }
          setCopied(true);
        })}>Copy the link</Btn>
      </Actions>
    </Window>
  );
}

function NewVisit({ desk, id, why = "", visitId }: { desk: Desk; id: string; why?: string; visitId?: string }) {
  const { account: { today, homes, operator }, show, save } = desk;
  const command = useCommand();
  const request = useRef(newRequestId());
  const open = homes.filter((home) => said(home));
  if (!open.length || operator.status !== "approved") return <NotYet desk={desk} words="You can ask to visit once a home has said yes." />;
  return (
    <Window title={visitId ? "Pick another day" : "Ask to visit"} close={() => show(null)}>
      <Form submit={(form) => {
        const reason = typed(form, "why");
        const day = typed(form, "day");
        const from = Number(form.get("from"));
        const home = typed(form, "home") || id;
        if (reason.length < 3) return command.setProblem("Say why you’re visiting.");
        if (!day || daysFrom(today, day) < 1) return command.setProblem("Give at least 24 hours’ notice.");
        void command.run(async () => {
          await save("ask_home_visit", { p_home_id: home, p_why: reason, p_on: day, p_from: from, p_visit_id: visitId ?? null, p_request_id: request.current }, "Asked. This is what they’ll see.");
          show({ window: "seen", title: "What the residents see", body: <><h3>Can {operator.name} visit?</h3><p>{reason}</p><div className="inn"><p className="t">{longDay(day)}</p><p className="s">{slot(from)}</p></div><p className="s gap">They can say yes or suggest another time. You see the home’s answer, not who gave it.</p></> });
        });
      }}>
        {visitId ? null : <Choice label="Which home?" name="home" options={open.map((home) => [home.id, `${home.reference}, ${home.building}`] as const)} defaultValue={open.some((home) => home.id === id) ? id : open[0].id} />}
        <Field label="Why?" name="why" maxLength={80} defaultValue={why} placeholder="Check the boiler" />
        <div className="two"><Field label="Day" name="day" type="date" min={addDays(today, 1)} defaultValue={addDays(today, 3)} /><Choice label="Time" name="from" options={hours} defaultValue={10} /></div>
        <Problem words={command.problem} />
        <Actions><Cancel desk={desk} /><Btn main type="submit" disabled={command.busy}>Ask the residents</Btn></Actions>
      </Form>
    </Window>
  );
}

function VisitWindow({ desk, visit }: { desk: Desk; visit: OperatorWork["visits"][number] }) {
  const { account: { today, me, homes }, show, save } = desk;
  const command = useCommand();
  const reference = homes.find((home) => home.id === visit.homeId)?.reference ?? "";
  const change = (action: "agree" | "cancel", done: string) => command.run(async () => { await save("change_home_visit", { p_visit_id: visit.id, p_action: action, p_expected_version: visit.version }, done); show(null); });
  return (
    <Window title={visit.why} close={() => show(null)}>
      <p className="s">{reference}</p>
      <p className="gap"><Status tag={visitTag(visit, today)} /></p>
      <p>{visit.status === "other" ? <>You asked for {longDay(visit.on)}, {slot(visit.from)}. They suggest <b>{longDay(visit.otherOn!)}, {slot(visit.otherFrom!)}</b>.</> : `${longDay(visit.on)}, ${slot(visit.from)}.`}</p>
      <Problem words={command.problem} />
      <Actions>{!can(me.role, "visits") ? <Btn main onClick={() => show(null)}>Done</Btn> : <>
        <Btn className="far" disabled={command.busy} onClick={() => change("cancel", "Visit cancelled. The residents have been told.")}>Cancel the visit</Btn>
        {visit.status === "yes" ? <Btn main onClick={() => show(null)}>Done</Btn> : <Btn main={visit.status === "asked"} onClick={() => show({ window: "visit-new", id: visit.homeId, why: visit.why, visitId: visit.id })}>Pick another day</Btn>}
        {visit.status === "other" ? <Btn main disabled={command.busy} onClick={() => change("agree", `Agreed for ${longDay(visit.otherOn!)}.`)}>Agree</Btn> : null}</>}</Actions>
    </Window>
  );
}

// Notices, certificates, home packs -------------------------------------------------------------

function NewNotice({ desk }: { desk: Desk }) {
  const { account: { homes, operator }, show, save } = desk;
  const command = useCommand();
  const request = useRef(newRequestId());
  const groups = [...new Set(homes.filter(said).map((home) => home.building))];
  if (!groups.length || operator.status !== "approved") return <NotYet desk={desk} words="Notices open once a home has said yes." />;
  return (
    <Window title="Write a notice" close={() => show(null)}>
      <Form submit={(form) => {
        const [title, body, building] = [typed(form, "title"), typed(form, "body"), typed(form, "to")];
        if (title.length < 3) return command.setProblem("Give it a title.");
        if (body.length < 3) return command.setProblem("Write the message.");
        void command.run(async () => {
          const sent = await save("send_home_notice", { p_building: building || null, p_title: title, p_body: body, p_request_id: request.current }) as { homes: number };
          desk.say(`Sent to ${count(sent.homes)}. This is what they see.`);
          show({ window: "seen", title: "What the residents see", body: <NoticePreview operator={operator.name} title={title} body={body} /> });
        });
      }}>
        <Choice label="Who is it for?" name="to" options={[["", "Every home"], ...groups.map((group) => [group, group] as const)]} />
        <Field label="Title" name="title" maxLength={60} placeholder="Water off on Friday morning" />
        <label className="f">Message<textarea name="body" maxLength={600} /></label>
        <Problem words={command.problem} />
        <Actions><Cancel desk={desk} /><Btn main type="submit" disabled={command.busy}>Send</Btn></Actions>
      </Form>
    </Window>
  );
}
export const NoticePreview = ({ operator, title, body }: { operator: string; title: string; body: string }) => <><p className="s">From {operator}</p><h3>{title}</h3><p className="pre">{body}</p></>;

function CertificateWindow({ desk, home, kind }: { desk: Desk; home: OperatorHome; kind: CertificateKind }) {
  const { account: { today, me }, work, show } = desk;
  const held = work?.certificates.find((item) => item.homeId === home.id && item.kind === kind);
  if (!held) return <NewCertificate desk={desk} home={home} kind={kind} />;
  const left = daysFrom(today, held.dueOn);
  return (
    <Window title={`${CERTIFICATE_NAMES[kind]}, ${home.reference}`} close={() => show(null)}>
      <p className="gap"><Status tag={dueTag(held.dueOn, today)} /></p>
      <p>Checked on {formatDay(held.checkedOn, today)}. {left > 60 ? "Nothing to do yet." : kind === "gas" ? left >= 0 ? `Check it any time before ${formatDay(held.dueOn, today)} and the yearly date stays the same.` : "A Gas Safe engineer needs to check it now." : "A qualified electrician needs to test it."}</p>
      <KeptFile id={held.fileId} name={`${CERTIFICATE_NAMES[kind]} ${home.reference}`} />
      {can(me.role, "certificates") ? <Actions>{said(home) && left <= 60 ? <Btn onClick={() => show({ window: "visit-new", id: home.id, why: kind === "gas" ? "Gas safety check" : "Electrical safety test" })}>Ask to visit</Btn> : null}
        <Btn main onClick={() => show({ window: "certificate-new", id: home.id, kind })}>Add the new certificate</Btn></Actions> : null}
    </Window>
  );
}

function NewCertificate({ desk, home, kind }: { desk: Desk; home: OperatorHome; kind: CertificateKind }) {
  const { account: { today }, show, save } = desk;
  const command = useCommand();
  const request = useRef(newRequestId());
  const [file, setFile] = useState<File | null>(null);
  const stored = useRef<{ file: File; id: string } | null>(null);
  return (
    <Window title={`${CERTIFICATE_NAMES[kind]} certificate for ${home.reference}`} close={() => show(null)}>
      <Form submit={(form) => {
        const day = typed(form, "day");
        const due = typed(form, "due");
        if (!day || daysFrom(today, day) > 0) return command.setProblem("Choose the day it was checked, today or earlier.");
        if (!file) return command.setProblem("Choose the certificate file.");
        void command.run(async () => {
          // Kept from a try that failed later on, so the file isn't sent twice.
          if (stored.current?.file !== file) stored.current = { file, id: await storeHomeFile("certificate", await keptFile(file)) };
          const saved = await save("add_home_certificate", { p_home_id: home.id, p_kind: kind, p_checked_on: day, p_due_on: due || null, p_file_id: stored.current.id, p_request_id: request.current }) as { dueOn: string };
          desk.say(`Saved. Next one due ${formatDay(saved.dueOn, today)}.`);
          show(null);
        });
      }}>
        <div className="two"><Field label="When was it checked?" name="day" type="date" max={today} defaultValue={today} />
          <Field label="Next check by" hint="If it says sooner" name="due" type="date" min={addDays(today, 1)} /></div>
        <p className="f">The certificate</p>
        <FileButton label="Choose a file" accept="application/pdf,image/*" file={file} choose={setFile} />
        <Problem words={command.problem} />
        <div className="box"><p>{kind === "gas" ? "Gas is checked every year." : "Electrics are checked at least every 5 years."} The residents get a copy straight away. The law gives you 28 days.</p></div>
        <Actions><Cancel desk={desk} /><Btn main type="submit" disabled={command.busy}>{command.busy ? "Saving…" : "Save"}</Btn></Actions>
      </Form>
    </Window>
  );
}

const STARTING_PACK = ["Wi-Fi", "Bins", "Heating and hot water", "If something goes wrong"];
function PackEditor({ desk, building }: { desk: Desk; building: string }) {
  const { work, show, save } = desk;
  const command = useCommand();
  const [held] = useState(() => work?.packs[building]);
  const [parts, setParts] = useState<(PackSection & { key: number })[]>(() => (held?.sections ?? STARTING_PACK.map((title) => ({ title, body: "" }))).map((part, key) => ({ ...part, key })));
  const change = (key: number, next: Partial<PackSection>) => setParts((list) => list.map((part) => part.key === key ? { ...part, ...next } : part));
  return (
    <Window title={`${building} home pack`} wide close={() => show(null)}>
      <Form submit={() => {
        const sections = parts.map(({ title, body }) => ({ title: title.trim(), body: body.trim() })).filter((part) => part.body || (part.title && !STARTING_PACK.includes(part.title) && !held?.sections.some((old) => old.title === part.title)));
        if (!sections.length) return command.setProblem("Write at least one part.");
        const empty = sections.find((part) => !part.title || !part.body);
        if (empty) return command.setProblem(empty.title ? `Write something under ${empty.title}.` : "Give each part a title.");
        void command.run(async () => { await save("save_home_pack", { p_building: building, p_sections: sections, p_expected_version: held?.version ?? 0 }, "Saved. This is what they see."); show({ window: "pack-seen", building }); });
      }}>
        <p className="s">Leave out anything you don’t need. New residents get it the day they move in.</p>
        {parts.map((part) => (
          <div className="part" key={part.key}>
            <Field label="Title" maxLength={40} value={part.title} onChange={(event) => change(part.key, { title: event.target.value })} placeholder="Parking" />
            <label className="f">{part.title.trim() ? `${part.title.trim()}: what they need to know` : "What they need to know"}<textarea maxLength={500} value={part.body} onChange={(event) => change(part.key, { body: event.target.value })} /></label>
          </div>
        ))}
        {parts.length < 12 ? <p className="gap"><Link2 onClick={() => setParts((list) => [...list, { key: Math.max(-1, ...list.map((part) => part.key)) + 1, title: "", body: "" }])}>Add something else</Link2></p> : null}
        <Problem words={command.problem} />
        <Actions><Cancel desk={desk} /><Btn main type="submit" disabled={command.busy}>Save</Btn></Actions>
      </Form>
    </Window>
  );
}
function PackPreview({ desk, building }: { desk: Desk; building: string }) {
  return <><p className="s">From {desk.account.operator.name}</p><h3>Your home</h3>{desk.work?.packs[building]?.sections.map((part, index) => <div className="inn" key={index}><p className="t">{part.title}</p><p className="s pre">{part.body}</p></div>)}</>;
}

// The team ------------------------------------------------------------------------------------------

const roles = (["homes", "repairs", "billing", "owner"] as const).map((role) => [role, ROLE_WORDS[role]] as const);
function AddPerson({ desk }: { desk: Desk }) {
  const { show, save } = desk;
  const command = useCommand();
  const request = useRef(newRequestId());
  return (
    <Window title="Add someone" close={() => show(null)}>
      <Form submit={(form) => {
        const email = typed(form, "email");
        if (!EMAIL.test(email)) return command.setProblem("Enter an email address.");
        void command.run(async () => { await save("invite_operator_staff", { p_email: email, p_role: typed(form, "role"), p_request_id: request.current }, `We’ve emailed ${email}.`); show(null); });
      }}>
        <Field label="Work email" name="email" type="email" placeholder="jo@example.com" />
        <Choice label="What they can do" name="role" options={roles} />
        <Problem words={command.problem} />
        <p className="s gap">They join once they say yes. The invitation lasts 7 days.</p>
        <Actions><Cancel desk={desk} /><Btn main type="submit" disabled={command.busy}>Send invitation</Btn></Actions>
      </Form>
    </Window>
  );
}

function Member({ desk, id }: { desk: Desk; id: string }) {
  const { account: { team, me, operator }, show, save } = desk;
  const command = useCommand();
  const member = team.find((item) => item.id === id);
  if (!member) return <Window title="That’s changed" close={() => show(null)}><p>They aren’t on your team any more.</p></Window>;
  const self = id === me.id;
  return (
    <Window title={member.name} close={() => show(null)}>
      <Form submit={(form) => { void command.run(async () => { await save("change_operator_staff", { p_user_id: id, p_role: typed(form, "role") as StaffRole }, "Saved."); show(null); }); }}>
        {me.role === "owner" ? <Choice label="What they can do" name="role" options={roles} defaultValue={member.role} /> : <p>{ROLE_WORDS[member.role]}</p>}
        <Problem words={command.problem} />
        <Actions>
          {me.role === "owner" || self ? <Btn className="far" disabled={command.busy} onClick={() => command.run(async () => {
            if (self) { await callOperator("change_operator_staff", { p_user_id: id, p_role: null }); window.location.assign("/"); return; }
            await save("change_operator_staff", { p_user_id: id, p_role: null }, `${member.name} is off the team.`); show(null);
          })}>{self ? `Leave ${operator.name}` : "Take off the team"}</Btn> : null}
          <Cancel desk={desk} />{me.role === "owner" ? <Btn main type="submit" disabled={command.busy}>Save</Btn> : null}</Actions>
      </Form>
    </Window>
  );
}

