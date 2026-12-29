import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CalendarClock, ChevronRight, FileText, Megaphone, ShieldCheck, Wrench } from "lucide-react";
import { formatDay } from "@commune/core";
import { useApp } from "../state";
import { newRequestId } from "../data/requestId";
import { callOperator, loadMyHome, loadMyHomeWork, storeHomeFile, type Certificate, type MyHome, type MyHomeWork, type Notice, type PackSection, type Repair, type Visit } from "../live/operators";
import { keptFile } from "../operators/files";
import { CERTIFICATE_NAMES } from "../operators/logic";
import { addDays, agoWords, daysFrom, longDay, slot, SLOTS } from "../data/ukTime";
import type { Tone } from "../data/standing";
import { Dialog } from "../ui/components";
import { HomeInviteCard, useHomeInvites } from "../ui/HomeInvite";
import { Lead } from "../ui/Lead";
import { Face, Row, RowButton, RowList, SectionHead, State } from "../ui/rows";
import { SheetField } from "../ui/SheetForm";
import { showToast } from "../ui/Toast";
import { useCommand, words, type Command } from "../ui/useCommand";
import { useHomeFile } from "../ui/useHomeFile";
import { useWide } from "../ui/useWide";
import { Switch } from "../ui/widgets";
import "./YourHome.css";

/*
 * What passes between the people in a commune and the landlord or letting
 * agent who pays for it (0057, 0058): repairs, visits, notices, the home pack
 * and certificates, and whose names the landlord sees. Only a commune with a
 * landlord has this page.
 */

type Shown =
  | { window: "report" } | { window: "stop" }
  | { window: "repair"; id: string } | { window: "visit"; id: string }
  | { window: "notice"; notice: Notice } | { window: "pack"; section: PackSection };

export function repairState(repair: Repair, today: string): { text: string; tone: Tone } {
  if (repair.status === "fixed") return { text: `Fixed ${formatDay(repair.fixedOn!, today)}`, tone: "plain" };
  if (repair.status === "new") return { text: repair.urgent ? "Sent as can’t wait" : "Waiting for a reply", tone: "plain" };
  return daysFrom(today, repair.bookedOn!) < 0
    ? { text: `Was booked for ${formatDay(repair.bookedOn!, today)}`, tone: "late" }
    : { text: `Booked ${formatDay(repair.bookedOn!, today)}, ${slot(repair.bookedFrom!)}`, tone: "plain" };
}

export function YourHomeScreen() {
  const { hub, places, landlords, session, go } = useApp();
  const invites = useHomeInvites(session?.userId);
  const here = Boolean(landlords[hub.id]);
  const elsewhere = places.find((place) => landlords[place.id])?.id;
  // An email's link doesn't say which commune, so it opens the one that has a landlord.
  const move = invites !== null && !invites.length && !here ? elsewhere : undefined;
  useEffect(() => { if (move) go("your-home", { hub: move }); }, [go, move]);

  if (invites?.length) {
    return <div className="c-your-home">
      {invites.map((invite) => <HomeInviteCard key={invite.id} invite={invite} />)}
      {here ? <TheHome key={hub.id} communeId={hub.id} /> : null}
    </div>;
  }
  if (here) return <div className="c-your-home"><TheHome key={hub.id} communeId={hub.id} /></div>;
  if (invites === null || move) return <p className="r-note" role="status">Opening your home…</p>;
  return <div className="a-empty">
    <h2>No landlord pays for this commune.</h2>
    <p>If yours would like to, they invite you by email, and you say yes or no here.</p>
    <div className="a-field-row"><button className="a-btn" type="button" onClick={() => go("home")}>Go to Home</button></div>
  </div>;
}

function TheHome({ communeId }: { communeId: string }) {
  const { hub, session, snapshots, refresh, personName } = useApp();
  const wide = useWide();
  const [loaded, setLoaded] = useState<{ home: MyHome; work: MyHomeWork } | null>(null);
  const [problem, setProblem] = useState("");
  const [shown, setShown] = useState<Shown | null>(null);
  const [allNotices, setAllNotices] = useState(false);
  const live = useRef(true);
  const command = useCommand();

  const load = useCallback(async () => {
    try {
      const [home, work] = await Promise.all([loadMyHome(communeId), loadMyHomeWork(communeId)]);
      if (!live.current) return;
      setProblem("");
      if (home && work) setLoaded({ home, work });
      // They stopped paying since the list of communes was read.
      else void refresh();
    } catch (cause) {
      if (live.current) setProblem(words(cause));
    }
  }, [communeId, refresh]);
  useEffect(() => {
    live.current = true;
    void load();
    // A landlord's reply is there when the page is looked at again.
    const again = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", again);
    return () => { live.current = false; document.removeEventListener("visibilitychange", again); };
  }, [load]);

  if (!loaded) {
    return problem
      ? <div className="r-error c-note-retry" role="alert"><span>{problem}</span><RowButton onClick={() => void load()}>Try again</RowButton></div>
      : <p className="r-note" role="status">Opening your home…</p>;
  }
  const { home, work } = loaded;
  const { today } = work;
  const close = () => setShown(null);
  /** Runs a command, brings the page up to date and says what happened. */
  const act = async (with_: Command, work_: () => Promise<unknown>, said: string) => {
    if (!await with_.run(async () => { await work_(); await load(); })) return;
    close();
    showToast({ text: said });
  };
  const people = (snapshots[communeId]?.members ?? []).filter((member) => member.active !== false);
  const repairs = [...work.repairs].sort((a, b) => Number(a.status === "fixed") - Number(b.status === "fixed"));
  const notices = allNotices ? work.notices : work.notices.slice(0, 3);
  const repair = shown?.window === "repair" ? work.repairs.find((item) => item.id === shown.id) : undefined;
  const visit = shown?.window === "visit" ? work.visits.find((item) => item.id === shown.id) : undefined;
  const chevron = <ChevronRight size={17} aria-hidden="true" />;
  const place = home.building && home.building !== "Other homes" ? `${home.reference}, ${home.building}` : home.reference;
  const pays = home.endsOn ? `${home.operator} pays until ${longDay(home.endsOn)}.` : `${home.operator} pays for this commune.`;

  return <>
    {wide ? <Lead tone="house" over={place} head={pays} sub="They see who lives here and what you send them. Your bills, chores and notes stay between you." />
      : <div className="r-panel c-home-payer"><h2>{pays}</h2><p>{place}. They see who lives here and what you send them. Your bills, chores and notes stay between you.</p></div>}
    {problem || command.problem ? <p className="r-error" role="alert">{command.problem || problem}</p> : null}

    {work.visits.length ? <section className="r-section" aria-labelledby="home-visits">
      <SectionHead id="home-visits" title="Visits" />
      <RowList labelledBy="home-visits">{work.visits.map((item) => <Row key={item.id} left={<Mark icon={<CalendarClock size={18} />} />} title={item.why}
        meta={<><span>{longDay(item.on)}, {slot(item.from)}</span>
          {item.status === "yes" ? <State text="You said yes" /> : item.status === "other" ? <State text={`You suggested ${formatDay(item.otherOn!, today)}, ${slot(item.otherFrom!)}`} /> : null}</>}
        right={<>
          <RowButton disabled={command.busy} aria-label={`Suggest another time for ${item.why}`} onClick={() => setShown({ window: "visit", id: item.id })}>Another time</RowButton>
          {item.status === "asked" ? <RowButton variant="primary" disabled={command.busy} aria-label={`Say yes to ${item.why}`}
            onClick={() => void act(command, () => answerVisit(item, null, null), `${home.operator} knows ${longDay(item.on)} is fine.`)}>Yes</RowButton> : null}
        </>} />)}</RowList>
    </section> : null}

    <section className="r-section" aria-labelledby="home-repairs">
      <SectionHead id="home-repairs" title="Repairs" />
      {repairs.length ? <RowList labelledBy="home-repairs">{repairs.map((item) => <Row key={item.id} left={<Mark icon={<Wrench size={18} />} />} title={item.title}
        meta={<State {...repairState(item, today)} />} onOpen={() => setShown({ window: "repair", id: item.id })} right={chevron} />)}</RowList>
        : <div className="r-panel c-home-none"><p>Something broken? Tell {home.operator} here, with a photo if it helps.</p></div>}
      <RowButton variant="primary" size="md" className="c-home-report" onClick={() => setShown({ window: "report" })}>Report a repair</RowButton>
    </section>

    {work.notices.length ? <section className="r-section" aria-labelledby="home-notices">
      <SectionHead id="home-notices" title={`From ${home.operator}`} link={work.notices.length > 3 ? allNotices ? "Show fewer" : `See all ${work.notices.length}` : undefined} onLink={() => setAllNotices(!allNotices)} />
      <RowList labelledBy="home-notices">{notices.map((notice) => <Row key={notice.id} left={<Mark icon={<Megaphone size={18} />} />} title={notice.title}
        meta={<span>{capital(agoWords(notice.sentAt, today))}</span>} onOpen={() => setShown({ window: "notice", notice })} right={chevron} />)}</RowList>
    </section> : null}

    {work.pack?.length ? <section className="r-section" aria-labelledby="home-pack">
      <SectionHead id="home-pack" title="Home pack" />
      <RowList labelledBy="home-pack">{work.pack.map((section, index) => <Row key={index} left={<Mark icon={<FileText size={18} />} />} title={section.title}
        onOpen={() => setShown({ window: "pack", section })} right={chevron} />)}</RowList>
    </section> : null}

    {work.certificates.length ? <section className="r-section" aria-labelledby="home-certificates">
      <SectionHead id="home-certificates" title="Safety certificates" />
      <RowList labelledBy="home-certificates">{work.certificates.map((item) => <CertificateRow key={item.fileId} item={item} today={today} />)}</RowList>
    </section> : null}

    <section className="r-section" aria-labelledby="home-people">
      <SectionHead id="home-people" title="Who lives here" />
      <RowList labelledBy="home-people">{people.map((member) => {
        const me = member.userId === session?.userId;
        const lives = !home.elsewhere.includes(member.userId);
        return <Row key={member.userId} left={<Face userId={member.userId} name={member.name} communeId={communeId} />} title={me ? "You" : member.name}
          meta={lives ? undefined : <span>{home.operator} doesn’t see {me ? "your" : "this"} name</span>}
          right={<Switch label={me ? "You live here" : `${member.name} lives here`} checked={lives} disabled={command.busy || !(me || home.canChange)}
            onChange={(next) => void command.run(async () => {
              await callOperator("set_lives_here", { p_commune_id: communeId, p_user_id: member.userId, p_lives_here: next });
              await load();
            })} />} />;
      })}</RowList>
      <p className="r-note">{home.operator} sees the names switched on, because a landlord has to know who lives in their homes.</p>
    </section>

    {home.canChange ? <button className="r-link is-danger c-home-stop" type="button" onClick={() => setShown({ window: "stop" })}>Stop {home.operator} paying</button> : null}

    {shown?.window === "report" ? <ReportDialog communeId={communeId} home={home} act={act} close={close} /> : null}
    {shown?.window === "stop" ? <StopDialog communeId={communeId} home={home} name={hub.name} close={close} /> : null}
    {repair ? <RepairDialog repair={repair} by={personName(repair.sentBy, "A former member", { left: true })} mine={repair.sentBy === session?.userId} home={home} today={today} act={act} close={close} /> : null}
    {visit ? <VisitDialog visit={visit} home={home} today={today} act={act} close={close} /> : null}
    {shown?.window === "notice" ? <Dialog title={shown.notice.title} onClose={close} className="c-home-dialog">
      <p className="c-home-words">{shown.notice.body}</p>
      <p className="r-note">{home.operator}, {agoWords(shown.notice.sentAt, today)}</p>
    </Dialog> : null}
    {shown?.window === "pack" ? <Dialog title={shown.section.title} onClose={close} className="c-home-dialog"><p className="c-home-words">{shown.section.body}</p></Dialog> : null}
  </>;
}

type Act = (command: Command, work: () => Promise<unknown>, said: string) => Promise<void>;
const Mark = ({ icon }: { icon: ReactNode }) => <span className="r-icon" aria-hidden="true">{icon}</span>;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const answerVisit = (visit: Visit, on: string | null, from: number | null) =>
  callOperator("answer_home_visit", { p_visit_id: visit.id, p_on: on, p_from: from, p_expected_version: visit.version });

function CertificateRow({ item, today }: { item: Certificate; today: string }) {
  const name = CERTIFICATE_NAMES[item.kind];
  const { picture, busy, problem, open } = useHomeFile(item.fileId, `${name} certificate`);
  const late = item.dueOn < today;
  return <Row left={<Mark icon={<ShieldCheck size={18} />} />} title={name}
    meta={<><span>Checked {formatDay(item.checkedOn, today)}</span><State text={late ? `Next check was due ${formatDay(item.dueOn, today)}` : `Next check by ${formatDay(item.dueOn, today)}`} tone={late ? "late" : "plain"} /></>}
    right={picture ? null : <RowButton busy={busy} aria-label={`Open the ${name.toLowerCase()} certificate`} onClick={() => void open()}>{busy ? "Opening…" : "Open"}</RowButton>}>
    {picture ? <img className="c-home-photo" src={picture} alt={`${name} certificate`} /> : problem ? <p className="r-error" role="alert">{problem}</p> : null}
  </Row>;
}

function ReportDialog({ communeId, home, act, close }: { communeId: string; home: MyHome; act: Act; close: () => void }) {
  const id = useId();
  const command = useCommand();
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const requestId = useRef(newRequestId());
  // The photo is sent once, however many times the report is tried.
  const sent = useRef<{ photo: File; id: string } | null>(null);

  function send() {
    if (title.trim().length < 3) {
      command.setProblem("Say what’s wrong in a few words.");
      document.getElementById(`${id}-title`)?.focus();
      return;
    }
    void act(command, async () => {
      if (photo && sent.current?.photo !== photo) sent.current = { photo, id: await storeHomeFile("repair", await keptFile(photo)) };
      await callOperator("send_home_repair", { p_commune_id: communeId, p_title: title.trim(), p_detail: detail.trim(), p_urgent: urgent, p_file_id: photo ? sent.current!.id : null, p_request_id: requestId.current });
    }, `Sent to ${home.operator}.`);
  }
  return <Dialog title="Report a repair" pending={command.busy} onClose={close} className="c-home-dialog">
    <form className="c-sheet-form" noValidate onSubmit={(event) => { event.preventDefault(); send(); }}>
      <SheetField id={`${id}-title`} label="What’s wrong?">
        <input id={`${id}-title`} type="text" autoFocus maxLength={80} placeholder="The boiler won’t light" value={title} disabled={command.busy} onChange={(event) => { setTitle(event.target.value); command.setProblem(""); }} />
      </SheetField>
      <SheetField id={`${id}-detail`} label="Anything that helps" optional>
        <textarea id={`${id}-detail`} maxLength={600} rows={3} value={detail} disabled={command.busy} onChange={(event) => setDetail(event.target.value)} />
      </SheetField>
      <div className="c-home-file">
        <input ref={input} type="file" accept="image/*" hidden aria-label="Photo of the repair" onChange={(event) => { setPhoto(event.target.files?.[0] ?? null); event.target.value = ""; }} />
        <RowButton size="md" disabled={command.busy} onClick={() => input.current?.click()}>{photo ? "Change the photo" : "Add a photo"}</RowButton>
        {photo ? <><span>{photo.name}</span><button className="r-link" type="button" disabled={command.busy} onClick={() => setPhoto(null)}>Remove</button></> : null}
      </div>
      <div className="c-home-urgent">
        <span><strong>It can’t wait</strong><small>No heating or water, a leak, or a door that won’t lock. If you smell gas, ring 0800 111 999 first.</small></span>
        <Switch label="It can’t wait" checked={urgent} disabled={command.busy} onChange={setUrgent} />
      </div>
      <p className="r-note">{home.operator} sees your words, the photo and which home it is, and can pass them to whoever fixes it. They aren’t told who sent it.</p>
      {command.problem ? <p className="r-error" role="alert">{command.problem}</p> : null}
      <Foot><RowButton size="md" disabled={command.busy} onClick={close}>Cancel</RowButton>
        <RowButton size="md" variant="primary" type="submit" busy={command.busy}>{command.busy ? "Sending…" : "Send it"}</RowButton></Foot>
    </form>
  </Dialog>;
}

const Foot = ({ children }: { children: ReactNode }) => <div className="c-home-foot">{children}</div>;

function RepairDialog({ repair, by, mine, home, today, act, close }: { repair: MyHomeWork["repairs"][number]; by: string; mine: boolean; home: MyHome; today: string; act: Act; close: () => void }) {
  const command = useCommand();
  const change = (action: "withdraw" | "still_broken", said: string) => void act(command, () =>
    callOperator("change_home_repair", { p_repair_id: repair.id, p_action: action, p_expected_version: repair.version }), said);
  return <Dialog title={repair.title} pending={command.busy} onClose={close} className="c-home-dialog">
    <p className="c-home-state"><State {...repairState(repair, today)} /></p>
    {repair.reply ? <blockquote className="c-home-reply"><p>{repair.reply}</p><cite>{home.operator}</cite></blockquote> : null}
    {repair.detail ? <p className="c-home-words">{repair.detail}</p> : null}
    {repair.fileId ? <Photo id={repair.fileId} /> : null}
    {repair.passedTo && repair.status !== "fixed" ? <p className="r-note">{home.operator} has passed this to {repair.passedTo}.</p> : null}
    <p className="r-note">Sent by {mine ? "you" : by} {agoWords(repair.sentAt, today)}. Only your commune sees who.</p>
    {command.problem ? <p className="r-error" role="alert">{command.problem}</p> : null}
    {repair.status === "new" ? <Foot><RowButton size="md" busy={command.busy} onClick={() => change("withdraw", "Taken back.")}>Take it back</RowButton></Foot>
      : repair.status === "fixed" ? <Foot><RowButton size="md" busy={command.busy} onClick={() => change("still_broken", `${home.operator} knows it’s still broken.`)}>It’s still broken</RowButton></Foot> : null}
  </Dialog>;
}

function Photo({ id }: { id: string }) {
  const { picture, problem, open } = useHomeFile(id, "Photo", true);
  // Its place is kept while it opens, so the window doesn't grow off the screen.
  if (!problem) return <div className="c-home-picture">{picture ? <img src={picture} alt="What was sent with the repair" /> : <p className="r-note" role="status">Opening the photo…</p>}</div>;
  return <div className="r-error c-note-retry" role="alert"><span>{problem}</span><RowButton onClick={() => void open()}>Try again</RowButton></div>;
}

function VisitDialog({ visit, home, today, act, close }: { visit: Visit; home: MyHome; today: string; act: Act; close: () => void }) {
  const id = useId();
  const command = useCommand();
  const [on, setOn] = useState(visit.otherOn ?? visit.on);
  const [from, setFrom] = useState(visit.otherFrom ?? visit.from);
  function send() {
    if (!on || on < today || on > addDays(today, 90)) { command.setProblem("Choose a day in the next three months."); return; }
    if (on === visit.on && from === visit.from) { command.setProblem("That’s the time they asked for. Choose another one."); return; }
    void act(command, () => answerVisit(visit, on, from), `${home.operator} has your suggestion.`);
  }
  return <Dialog title="Suggest another time" pending={command.busy} onClose={close} className="c-home-dialog">
    <form className="c-sheet-form" noValidate onSubmit={(event) => { event.preventDefault(); send(); }}>
      <p className="c-sheet-intro">{visit.why}. They asked for {longDay(visit.on)}, {slot(visit.from)}.</p>
      <SheetField id={`${id}-on`} label="Day" half><input id={`${id}-on`} type="date" min={today} max={addDays(today, 90)} value={on} disabled={command.busy} onChange={(event) => setOn(event.target.value)} /></SheetField>
      <SheetField id={`${id}-from`} label="Time" half><select id={`${id}-from`} value={from} disabled={command.busy} onChange={(event) => setFrom(Number(event.target.value))}>
        {SLOTS.map((hour) => <option key={hour} value={hour}>{slot(hour)}</option>)}</select></SheetField>
      {command.problem ? <p className="r-error" role="alert">{command.problem}</p> : null}
      <Foot><RowButton size="md" disabled={command.busy} onClick={close}>Cancel</RowButton>
        <RowButton size="md" variant="primary" type="submit" busy={command.busy}>{command.busy ? "Sending…" : "Suggest it"}</RowButton></Foot>
    </form>
  </Dialog>;
}

function StopDialog({ communeId, home, name, close }: { communeId: string; home: MyHome; name: string; close: () => void }) {
  const { refresh, go } = useApp();
  const command = useCommand();
  async function stop() {
    if (!await command.run(() => callOperator("leave_landlord", { p_commune_id: communeId }))) return;
    close();
    showToast({ text: `${home.operator} no longer pays for ${name}.` });
    go("hub", { hub: communeId });
    await refresh();
  }
  return <Dialog title={`Stop ${home.operator} paying?`} pending={command.busy} onClose={close} className="c-home-dialog">
    <p className="c-home-words">It stops today, and they no longer see who lives here. {name} and everything in it stays yours, and will need a plan of its own.</p>
    {command.problem ? <p className="r-error" role="alert">{command.problem}</p> : null}
    <Foot><RowButton size="md" disabled={command.busy} onClick={close}>Keep it</RowButton>
      <button className="r-btn is-md is-danger" type="button" disabled={command.busy} onClick={() => void stop()}>{command.busy ? "Stopping…" : "Stop it"}</button></Foot>
  </Dialog>;
}
