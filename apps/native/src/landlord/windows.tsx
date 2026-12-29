import { useRef, useState, type ReactNode } from "react";
import { Platform, ScrollView, Share, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";
import { addDays, dayDate, daysBetween, longDate, requestId } from "../lib/format";
import { CERTIFICATE_NAMES, onDay, slot, SLOTS, type PackSection } from "../lib/homes";
import {
  agoWords, buildings, can, count, dueTag, EMAIL, groupOf, homeTag, monthEnd, nextReference, readHomes, repairTag, ROLE_NAMES, ROLE_WORDS, said, visitTag,
} from "../lib/operatorLogic";
import { APP_ORIGIN } from "../lib/share";
import type { CertificateKind, OperatorHome, OperatorRepair, OperatorVisit, StaffRole } from "../lib/operators";
import { useIsLandlord } from "../homes";
import { useApp } from "../state";
import { useConfirm } from "../ui/confirm";
import { Chips, DateChips, Field, SheetGone, SheetHead } from "../ui/form";
import { Button, ErrorText, FITTED, Panel, Row, T, TextLink } from "../ui/kit";
import { useTheme } from "../ui/theme";
import { pickList, type PickedFile } from "../ui/pickFile";
import { Segmented } from "../ui/segmented";
import { KeptPaper, nextDrawer, PaperField, Points, Status, useCommand, useDesk, type OpenDesk, type Opens } from "./parts";

/*
 * Every drawer on the landlord's side, one for each window of the web account
 * (apps/web/src/operators/windows.tsx) and in the same words. The big button
 * at the foot is the likely one; anything rarer sits under it.
 */

type Does = { desk: OpenDesk; close(): void };
type About = Does & { home: OperatorHome };

export function LandlordDrawer({ close }: { close(): void }) {
  const asked = useLocalSearchParams<{ what: Opens["what"]; id?: string; kind?: CertificateKind; building?: string; why?: string; visitId?: string; on?: string; from?: string }>();
  const desk = useDesk();
  const { what, id, kind = "gas", building = "" } = asked;
  const gone = <SheetGone title="That’s changed" body="It isn’t in your list any more." onClose={close} />;
  if (!desk) return gone;
  const does = { desk, close };
  const home = desk.account.homes.find((item) => item.id === id);
  switch (what) {
    case "add": return <AddHomes {...does} />;
    case "bulk": return <InviteMany {...does} building={building} />;
    case "notice": return <NewNotice {...does} />;
    case "notice-seen": return <NoticeSeen {...does} id={id} />;
    case "invite-seen": return <InviteSeen {...does} />;
    case "visit-new": return <NewVisit {...does} id={id} why={asked.why} visitId={asked.visitId} />;
    case "visit-seen": return <VisitSeen {...does} why={asked.why ?? ""} on={asked.on ?? desk.account.today} from={Number(asked.from ?? 9)} />;
    case "pack": return <PackEditor {...does} building={building} />;
    case "pack-seen": return <PackSeen {...does} building={building} />;
    case "person": return <AddPerson {...does} />;
    case "member": return <Member {...does} id={id ?? ""} />;
    case "repair": {
      const repair = desk.work?.repairs.find((item) => item.id === id);
      return repair ? <Repair {...does} repair={repair} /> : gone;
    }
    case "pass": {
      const repair = desk.work?.repairs.find((item) => item.id === id);
      return repair ? <PassOn {...does} repair={repair} /> : gone;
    }
    case "visit": {
      const visit = desk.work?.visits.find((item) => item.id === id);
      return visit ? <Visit {...does} visit={visit} /> : gone;
    }
    case "home": return home ? <Home {...does} home={home} /> : gone;
    case "invite": return home ? <Invite {...does} home={home} /> : gone;
    case "move": return home ? <Move {...does} home={home} /> : gone;
    case "stop": return home ? <Stop {...does} home={home} /> : gone;
    case "certificate": return home ? <Certificate {...does} home={home} kind={kind} /> : gone;
    case "certificate-new": return home ? <NewCertificate {...does} home={home} kind={kind} /> : gone;
    default: return gone;
  }
}

function Drawer({ title, sub, close, children }: { title: string; sub?: string; close(): void; children: ReactNode }) {
  return <ScrollView style={FITTED} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingTop: 12, gap: 18 }}>
    <SheetHead title={title} sub={sub} onClose={close} />
    {children}
  </ScrollView>;
}
const NotYet = ({ close, words = "Invitations open once we’ve checked your business. We’ll email you." }: { close(): void; words?: string }) => <SheetGone title="Not yet" body={words} onClose={close} />;
const Email = ({ label, value, onChange, note }: { label: string; value: string; onChange(value: string): void; note?: string }) =>
  <Field label={label} value={value} onChange={onChange} placeholder="resident@example.com" keyboardType="email-address" plain max={254} note={note} />;
const Hours = ({ from, onPick }: { from: number; onPick(from: number): void }) =>
  <Chips label="Time" chosen={[String(from)]} onPick={(value) => onPick(Number(value))} options={SLOTS.map((hour): [string, string] => [String(hour), slot(hour)])} />;
/** Something that says "tomorrow" where it can. */
const dayChips = (today: string, days: number[]) => days.map((ahead): [string, string] => { const day = addDays(today, ahead); return [day, ahead === 0 ? "Today" : ahead === 1 ? "Tomorrow" : dayDate(day)]; });
/** What a home is sent, as it reads to them. */
function Shown({ children }: { children: ReactNode }) { return <Panel pad style={{ gap: 12 }}>{children}</Panel>; }

// Homes ------------------------------------------------------------------------------------

function Home({ desk: { account: { today, me }, work }, close, home }: About) {
  const router = useRouter();
  const { send, busy, error } = useCommand();
  const open = (opens: Opens) => nextDrawer(router, opens);
  const change = async (action: string, done: string) => { if (await send(action, "change_operator_home", { p_home_id: home.id, p_action: action }, done)) close(); };
  const mine = can(me.role, "homes");
  const repairs = work?.repairs.filter((repair) => repair.homeId === home.id && repair.status !== "fixed") ?? [];
  const about: Record<OperatorHome["state"], string> = {
    on: "A resident runs this commune.",
    moving: home.movingOn ? `New residents move in on ${longDate(home.movingOn)}. ${home.nextSaidYes ? "They’ve said yes." : home.invite ? "They’ve been invited." : "Nobody has been invited yet."}` : "",
    ending: home.endsOn ? `You stop paying on ${longDate(home.endsOn)}. The residents keep their commune.` : "",
    invited: "We’ll tell you when they say yes. If they don’t, you won’t be told why.",
    new: "Invite one resident to lead it. It costs nothing until they say yes.",
    back: "The invitation wasn’t accepted. You can invite someone else.",
  };
  const small = (words: string, onPress: () => void, about: string) => <Button size="sm" variant="secondary" label={words} accessibilityLabel={about} onPress={onPress} />;
  return <Drawer title={home.reference} sub={home.building} close={close}>
    <View style={{ gap: 6 }}>
      <Status tag={homeTag(home, today)} />
      <T kind="body">{about[home.state]}</T>
      {home.invite?.email ? <T kind="label" muted>Sent to {home.invite.email}</T> : null}
    </View>
    {home.people ? <View style={{ gap: 6 }}>
      <T kind="strong">{home.people.length ? `Who lives here (${home.people.length})` : "Nobody is marked as living here"}</T>
      {home.people.length ? <T kind="body">{home.people.join(", ")}</T> : null}
      <T kind="note" muted>The residents keep this list up to date themselves. It doesn’t replace your right to rent checks.</T>
    </View> : null}
    {me.role !== "billing" ? <Panel>
      {said(home) ? <Row first title="Repairs" meta={<T kind="label" muted>{repairs.length ? repairs[0].title : "None open"}</T>}
        right={repairs.length ? small("Open", () => open({ what: "repair", id: repairs[0].id }), `Open ${repairs[0].title}`) : undefined} /> : null}
      {(["gas", "electrics"] as const).map((kind, index) => {
        const certificate = work?.certificates.find((item) => item.homeId === home.id && item.kind === kind);
        const name = CERTIFICATE_NAMES[kind];
        return <Row key={kind} first={!index && !said(home)} title={name} meta={certificate ? <Status tag={dueTag(certificate.dueOn, today)} /> : <T kind="label" muted>No certificate added</T>}
          right={certificate ? small("Open", () => open({ what: "certificate", id: home.id, kind }), `Open ${name}`) : can(me.role, "certificates") ? small("Add", () => open({ what: "certificate-new", id: home.id, kind }), `Add ${name}`) : undefined} />;
      })}
    </Panel> : null}
    <ErrorText>{error}</ErrorText>
    {!mine ? null : <View style={{ gap: 12 }}>
      {home.state === "on" ? <>
        <Button size="lg" block label="New residents moving in" onPress={() => open({ what: "move", id: home.id })} />
        <Button size="lg" block variant="secondary" label="Ask to visit" onPress={() => open({ what: "visit-new", id: home.id })} />
        <TextLink centred muted label="Stop paying" onPress={() => open({ what: "stop", id: home.id })} />
      </> : home.state === "moving" ? home.nextSaidYes ? null : <>
        <Button size="lg" block label={home.invite ? "Send again" : "Invite the new lead"} onPress={() => open({ what: "invite", id: home.id })} />
        <TextLink centred muted label={busy ? "Cancelling…" : "Cancel the change"} onPress={() => { if (!busy) void change("cancel_move", "Change cancelled."); }} />
      </> : home.state === "ending" ? <Button size="lg" block label="Keep paying" busy={!!busy} onPress={() => void change("keep", `You’re still paying for ${home.reference}.`)} />
        : home.state === "invited" ? <>
          <Button size="lg" block label="Send again" onPress={() => open({ what: "invite", id: home.id })} />
          <TextLink centred muted label={busy ? "Cancelling…" : "Cancel the invitation"} onPress={() => { if (!busy) void change("cancel_invite", "Invitation cancelled."); }} />
        </> : <>
          <Button size="lg" block label="Invite a resident" onPress={() => open({ what: "invite", id: home.id })} />
          <TextLink centred muted label={busy ? "Removing…" : "Remove this home"} onPress={() => { if (!busy) void send("remove", "remove_operator_home", { p_home_id: home.id }, `${home.reference} removed.`).then((done) => { if (done) close(); }); }} />
        </>}
    </View>}
  </Drawer>;
}

/** What the invited resident reads before answering (their page is Your home). */
function InviteSeen({ desk: { account: { operator } }, close }: Does) {
  return <Drawer title="What the resident sees" close={close}>
    <Shown>
      <T kind="strong" style={{ fontSize: 17, lineHeight: 23 }}>{operator.name} would like to pay for your commune.</T>
      <T kind="body" muted>You’d run it. It’s yours, and it stays yours if they stop paying.</T>
      <Points title="They will see" lines={["Who lives here, by name", "Repairs and answers you send them"]} />
      <Points title="They will never see" lines={["Your bills, balances and payments", "Your chores, notes and messages"]} />
    </Shown>
    <Button size="lg" block label="Done" onPress={close} />
  </Drawer>;
}

function Invite({ desk: { account }, close, home }: About) {
  const router = useRouter();
  const { send, busy, error, setError } = useCommand();
  const [ask] = useState(requestId);
  const [email, setEmail] = useState(home.invite?.email ?? "");
  // Asked for once: sending it changes the home behind this drawer.
  const [again] = useState(!!home.invite);
  if (account.operator.status !== "approved") return <NotYet close={close} />;
  const moving = home.state === "moving";
  async function go() {
    if (!EMAIL.test(email.trim())) { setError("Enter an email address."); return; }
    if (await send("send", "invite_to_homes", { p_invites: [{ homeId: home.id, email: email.trim() }], p_request_id: ask }, "Invited. This is what they’ll see.")) nextDrawer(router, { what: "invite-seen" });
  }
  return <Drawer title={again ? `Send ${home.reference}’s invitation again` : moving ? "Who leads the new residents?" : `Who should lead ${home.reference}?`} sub={`Someone who ${moving ? "is moving in" : "lives there"}. They invite everyone else.`} close={close}>
    <Email label="Their email" value={email} onChange={(value) => { setEmail(value); setError(""); }} note="The invitation lasts 7 days." />
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label={again ? "Send again" : "Send invitation"} busy={!!busy} onPress={() => void go()} />
  </Drawer>;
}

function InviteMany({ desk: { account }, close, building }: Does & { building: string }) {
  const { send, busy, error, setError } = useCommand();
  const [ask] = useState(requestId);
  const [homes] = useState(() => account.homes.filter((home) => home.building === building && groupOf(home) === "new"));
  const [emails, setEmails] = useState<Record<string, string>>({});
  if (account.operator.status !== "approved") return <NotYet close={close} />;
  async function go() {
    const invites = homes.map((home) => ({ home, email: (emails[home.id] ?? "").trim() })).filter((item) => item.email);
    const wrong = invites.find((item) => !EMAIL.test(item.email));
    if (!invites.length) { setError("Enter at least one email address."); return; }
    if (wrong) { setError(`Check the email for ${wrong.home.reference}.`); return; }
    if (await send("send", "invite_to_homes", { p_invites: invites.map(({ home, email }) => ({ homeId: home.id, email })), p_request_id: ask }, `${count(invites.length, "invitation")} sent.`)) close();
  }
  return <Drawer title={`Invite ${count(homes.length)}`} sub="One resident in each. Leave any blank to do later." close={close}>
    {homes.map((home) => <Email key={home.id} label={home.reference} value={emails[home.id] ?? ""} onChange={(value) => { setEmails((all) => ({ ...all, [home.id]: value })); setError(""); }} />)}
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label="Send invitations" busy={!!busy} onPress={() => void go()} />
  </Drawer>;
}

function Move({ desk: { account: { today, operator } }, close, home }: About) {
  const { send, busy, error, setError } = useCommand();
  const [ask] = useState(requestId);
  const [day, setDay] = useState(addDays(today, 28));
  const [email, setEmail] = useState("");
  if (operator.status !== "approved") return <NotYet close={close} />;
  async function go() {
    const to = email.trim();
    if (daysBetween(today, day) < 1) { setError("Choose a day from tomorrow."); return; }
    if (to && !EMAIL.test(to)) { setError("Enter an email address, or leave it for later."); return; }
    if (await send("move", "move_operator_home", { p_home_id: home.id, p_moving_on: day, p_email: to || null, p_request_id: ask }, `${home.reference} changes over on ${onDay(day, today)}.`)) close();
  }
  return <Drawer title={`New residents in ${home.reference}`} close={close}>
    <DateChips label="When do they move in?" min={addDays(today, 1)} chosen={day} onPick={(value) => { setDay(value); setError(""); }} options={dayChips(today, [7, 14, 28])} />
    <Email label="Who leads the new residents?" value={email} onChange={(value) => { setEmail(value); setError(""); }} note="You can do this later." />
    <Points title="What happens that day" lines={["The people leaving keep their commune, bills and notes. You stop paying for it.", "The new residents start with an empty one. They never see the old bills.", "Repairs, certificates and the home pack stay with the home."]} />
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label="Set it up" busy={!!busy} onPress={() => void go()} />
  </Drawer>;
}

function Stop({ desk: { account: { today }, billing }, close, home }: About) {
  const { send, busy, error } = useCommand();
  const last = monthEnd(today);
  const firstMonth = !!billing?.started && home.since?.slice(0, 7) === today.slice(0, 7);
  return <Drawer title={`Stop paying for ${home.reference}?`} close={close}>
    <Points lines={[`You stop paying on ${longDate(last)}.`, ...(firstMonth ? ["This month goes on your next bill, as it’s their first."] : []), "The residents keep their commune and everything in it.", "They’re told, and can choose to pay for it themselves."]} />
    <ErrorText>{error}</ErrorText>
    <View style={{ gap: 12 }}>
      <Button size="lg" block label="Keep paying" onPress={close} />
      <Button size="lg" block variant="secondary" label="Stop paying" busy={!!busy} onPress={() => void send("stop", "change_operator_home", { p_home_id: home.id, p_action: "stop" }, `You stop paying for ${home.reference} on ${onDay(last, today)}.`).then((done) => { if (done) close(); })} />
    </View>
  </Drawer>;
}

function AddHomes({ desk: { account }, close }: Does) {
  const { send, busy, error, setError } = useCommand();
  const [how, setHow] = useState<"few" | "list">("few");
  const [number, setNumber] = useState("1");
  const groups = buildings(account.homes);
  const [building, setBuilding] = useState(groups[0] ?? "");
  const [text, setText] = useState("");
  const ask = useRef(requestId());
  const checking = account.operator.status !== "approved";
  const { ready, problems } = readHomes(text, account.homes);
  const invited = checking ? 0 : ready.filter((home) => home.email).length;
  const add = async (homes: { reference: string; building: string; email?: string }[], done: string) => { if (await send("add", "add_operator_homes", { p_homes: homes, p_request_id: ask.current }, done)) close(); };
  // Another list is another request, so a second try with it isn't taken for the first.
  const write = (value: string) => { setText(value.slice(0, 200_000)); ask.current = requestId(); setError(""); };
  function addFew() {
    const many = Number(number);
    const into = building.trim() || "Other homes";
    if (!Number.isInteger(many) || many < 1 || many > 50) { setError("Enter a number from 1 to 50. For more, use a list."); return; }
    const first = nextReference(account.homes);
    void add(Array.from({ length: many }, (_, index) => ({ reference: `P-${first + index}`, building: into })), `${count(many)} added to ${into}.`);
  }
  async function choose() {
    try { const list = await pickList(); if (list !== null) write(list); } catch { setError("That file couldn’t be read. Save it as .csv and try again."); }
  }
  return <Drawer title="Add homes" close={close}>
    <Segmented label="How to add them" value={how} onChange={(value) => { setHow(value); setError(""); }} options={[{ value: "few", label: "A few" }, { value: "list", label: "From a list" }]} />
    {how === "few" ? <>
      <Field label="How many?" value={number} onChange={(value) => { setNumber(value.replace(/\D/g, "")); setError(""); }} keyboardType="phone-pad" max={2} />
      <View style={{ gap: 10 }}>
        <Field label="Building or group" value={building} onChange={(value) => { setBuilding(value); setError(""); }} placeholder="North block" max={30} />
        {groups.length > 1 ? <Chips label="" options={groups.slice(0, 6).map((group): [string, string] => [group, group])} chosen={[building]} onPick={setBuilding} /> : null}
      </View>
      <T kind="note" muted>Each home gets a reference, starting at P-{nextReference(account.homes)}. You pay nothing until a resident says yes.</T>
      <ErrorText>{error}</ErrorText>
      <Button size="lg" block label="Add homes" busy={!!busy} onPress={addFew} />
    </> : <>
      <Field label="One home on each line: reference, building, resident’s email" value={text} onChange={write} multiline plain max={200_000} placeholder={"P-1301, West block, resident@example.com\nP-1302, West block"} />
      <TextLink label="Choose a spreadsheet (.csv)" onPress={() => void choose()} />
      {ready.length || problems.length ? <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
        <T kind="strong">{count(ready.length)} ready{invited ? ` and ${count(invited, "resident")} to invite` : ""}</T>
        {problems.slice(0, 5).map((item) => <ErrorText key={item.line}>Line {item.line}: {item.reference || "this"} {item.why}.</ErrorText>)}
        {problems.length > 5 ? <ErrorText>And {problems.length - 5} more.</ErrorText> : null}
        {problems.length ? <T kind="note" muted>Lines with a problem are left out.</T> : null}
        {checking && ready.some((home) => home.email) ? <T kind="note" muted>Invitations wait until we’ve checked you, so the emails aren’t kept.</T> : null}
      </View> : null}
      <ErrorText>{error}</ErrorText>
      <Button size="lg" block label={ready.length ? `Add ${count(ready.length)}${invited ? ` and invite ${invited}` : ""}` : "Add homes"} disabled={!ready.length} busy={!!busy}
        onPress={() => void add(ready.map((home) => ({ reference: home.reference, building: home.building, ...(checking || !home.email ? {} : { email: home.email }) })), `${count(ready.length)} added${invited ? `, ${count(invited, "invitation")} sent` : ""}.`)} />
    </>}
  </Drawer>;
}

// Repairs and visits --------------------------------------------------------------------------

function Repair({ desk: { account: { today, me, homes } }, close, repair }: Does & { repair: OperatorRepair }) {
  const router = useRouter();
  const { c } = useTheme();
  const { send, busy, error, setError } = useCommand();
  const reference = homes.find((home) => home.id === repair.homeId)?.reference ?? "";
  const mine = can(me.role, "repairs") && repair.status !== "fixed";
  const [day, setDay] = useState(repair.bookedOn && repair.bookedOn >= today ? repair.bookedOn : addDays(today, 1));
  const [from, setFrom] = useState(repair.bookedFrom ?? 9);
  const [message, setMessage] = useState("");
  const answer = async (key: string, args: Record<string, unknown>, done: string) => {
    if (await send(key, "answer_home_repair", { p_repair_id: repair.id, p_expected_version: repair.version, p_fixed: false, p_on: null, p_from: null, p_message: null, ...args }, done)) close();
  };
  function tell() {
    if (day < today) { setError("Choose today or later."); return; }
    void answer("tell", { p_on: day, p_from: from, p_message: message.trim() || null }, `${reference} has been told: ${longDate(day)}, ${slot(from)}.`);
  }
  return <Drawer title={repair.title} sub={`${reference}, sent ${agoWords(repair.sentAt, today)}`} close={close}>
    <View style={{ gap: 6 }}>
      <Status tag={repairTag(repair, today)} />
      {repair.detail ? <T kind="body">{repair.detail}</T> : null}
      {repair.status === "booked" ? <T kind="body">Booked for {longDate(repair.bookedOn!)}, {slot(repair.bookedFrom!)}.</T> : null}
    </View>
    {repair.fileId ? <KeptPaper id={repair.fileId} name={repair.title} now /> : null}
    {repair.reply ? <View style={{ gap: 2 }}><T kind="label" muted>Your message</T><T kind="body">{repair.reply}</T></View> : null}
    {mine ? <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 14, backgroundColor: c.recessed }}>
      <T kind="body" style={{ flex: 1 }}>{repair.job ? `With ${repair.job.to}` : "Sending someone who isn’t on Commune?"}</T>
      <Button size="sm" variant="secondary" label={repair.job ? "Their link" : "Pass it on"} onPress={() => nextDrawer(router, { what: "pass", id: repair.id })} />
    </View> : null}
    {mine ? <>
      <DateChips label="When will someone look at it?" min={today} chosen={day} onPick={(value) => { setDay(value); setError(""); }} options={dayChips(today, [0, 1, 2])} />
      <Hours from={from} onPick={setFrom} />
      <Field label="Message to the home (optional)" value={message} onChange={setMessage} max={140} placeholder="A plumber is coming." />
      <ErrorText>{error}</ErrorText>
      <View style={{ gap: 12 }}>
        <Button size="lg" block label={repair.status === "new" ? "Tell them" : "Change the date"} busy={busy === "tell"} disabled={!!busy} onPress={tell} />
        <Button size="lg" block variant="secondary" label="Mark as fixed" busy={busy === "fixed"} disabled={!!busy} onPress={() => void answer("fixed", { p_fixed: true }, `Marked as fixed. ${reference} has been told.`)} />
      </View>
    </> : null}
  </Drawer>;
}

/** Passing a repair to a plumber: a link that opens this one job, sent however they like. */
function PassOn({ desk: { account: { today, homes } }, close, repair }: Does & { repair: OperatorRepair }) {
  const router = useRouter();
  const { c } = useTheme();
  const { send, run, busy, error, setError, toast } = useCommand();
  const [ask] = useState(requestId);
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const reference = homes.find((home) => home.id === repair.homeId)?.reference ?? "";
  const { job } = repair;
  if (!job) {
    const make = () => {
      if (to.trim().length < 2) { setError("Say who it’s for."); return; }
      void send("make", "pass_home_repair", { p_repair_id: repair.id, p_to: to.trim(), p_note: note.trim() || null, p_request_id: ask }, "Their link is ready to send.");
    };
    return <Drawer title="Pass it on" sub={`${repair.title}, ${reference}`} close={close}>
      <T kind="body" muted>They get a link to this repair and can say when they’re coming and when it’s fixed. No account needed.</T>
      <Field label="Who’s it for?" value={to} onChange={(value) => { setTo(value); setError(""); }} max={60} placeholder="Dave’s Plumbing" />
      <Field label="What do they need to know? (optional)" value={note} onChange={setNote} max={300} multiline placeholder="The address, where the keys are, who to ring" />
      <T kind="note" muted>They see {reference}, what’s wrong and the photo. They never see who lives there or your other homes.</T>
      <ErrorText>{error}</ErrorText>
      <Button size="lg" block label="Make the link" busy={!!busy} onPress={make} />
    </Drawer>;
  }
  const link = `${APP_ORIGIN}/job/${job.token}`;
  const words = `${repair.title}, ${reference}. See the job and say when you’re coming: ${link}`;
  const hand = () => run("send", async () => {
    if (Platform.OS === "web") { await Clipboard.setStringAsync(words); toast("Copied. Paste it in a message to them."); return; }
    await Share.share({ message: words });
  });
  return <Drawer title={`Send this to ${job.to}`} sub={`${repair.title}, ${reference}`} close={close}>
    <T kind="body" muted>It opens this repair and nothing else. It works until {onDay(job.endsOn, today)}.</T>
    {job.note ? <View style={{ padding: 14, gap: 4, borderRadius: 14, backgroundColor: c.recessed }}><T kind="label" muted>Your note to them</T><T kind="body">{job.note}</T></View> : null}
    <ErrorText>{error}</ErrorText>
    <View style={{ gap: 12 }}>
      <Button size="lg" block label="Send the link" busy={busy === "send"} disabled={!!busy} onPress={() => void hand()} />
      <Button size="lg" block variant="secondary" label="End the link" busy={busy === "end"} disabled={!!busy}
        onPress={() => void send("end", "end_repair_job", { p_job_id: job.id }, `${job.to}’s link has ended.`).then((ended) => { if (ended) nextDrawer(router, { what: "repair", id: repair.id }); })} />
    </View>
  </Drawer>;
}

function NewVisit({ desk: { account: { today, homes, operator } }, close, id, why = "", visitId }: Does & { id?: string; why?: string; visitId?: string }) {
  const router = useRouter();
  const { send, busy, error, setError } = useCommand();
  const [ask] = useState(requestId);
  const open = homes.filter(said);
  const [to, setTo] = useState(() => open.find((home) => home.id === id)?.id ?? (open.length === 1 ? open[0].id : ""));
  const [find, setFind] = useState("");
  const [reason, setReason] = useState(why);
  const [day, setDay] = useState(addDays(today, 3));
  const [from, setFrom] = useState(10);
  if (!open.length || operator.status !== "approved") return <NotYet close={close} words="You can ask to visit once a home has said yes." />;
  const home = open.find((item) => item.id === to);
  if (!home) {
    const wanted = find.trim().toLowerCase();
    const list = open.filter((item) => !wanted || `${item.reference} ${item.building}`.toLowerCase().includes(wanted));
    return <Drawer title="Which home?" close={close}>
      {open.length > 8 ? <Field label="Find a home" value={find} onChange={setFind} plain /> : null}
      {list.length ? <Panel>{list.slice(0, 30).map((item, index) => <Row key={item.id} first={index === 0} title={item.reference} meta={<T kind="label" muted>{item.building}</T>} onPress={() => setTo(item.id)} />)}</Panel> : <T kind="body" muted>No homes match.</T>}
      {list.length > 30 ? <T kind="note" muted>And {list.length - 30} more. Type part of the name to find them.</T> : null}
    </Drawer>;
  }
  async function go() {
    const words = reason.trim();
    if (words.length < 3) { setError("Say why you’re visiting."); return; }
    if (daysBetween(today, day) < 1) { setError("Give at least 24 hours’ notice."); return; }
    if (await send("ask", "ask_home_visit", { p_home_id: to, p_why: words, p_on: day, p_from: from, p_visit_id: visitId ?? null, p_request_id: ask }, "Asked. This is what they’ll see.")) nextDrawer(router, { what: "visit-seen", why: words, on: day, from: String(from) });
  }
  return <Drawer title={visitId ? "Pick another day" : "Ask to visit"} sub={`${home.reference}, ${home.building}`} close={close}>
    <Field label="Why?" value={reason} onChange={(value) => { setReason(value); setError(""); }} max={80} placeholder="Check the boiler" />
    <DateChips label="Day" min={addDays(today, 1)} chosen={day} onPick={(value) => { setDay(value); setError(""); }} options={dayChips(today, [2, 3, 7])} />
    <Hours from={from} onPick={setFrom} />
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label="Ask the residents" busy={!!busy} onPress={() => void go()} />
  </Drawer>;
}

function VisitSeen({ desk: { account: { operator } }, close, why, on, from }: Does & { why: string; on: string; from: number }) {
  return <Drawer title="What the residents see" close={close}>
    <Shown>
      <T kind="strong" style={{ fontSize: 17, lineHeight: 23 }}>Can {operator.name} visit?</T>
      <T kind="body">{why}</T>
      <View><T kind="strong">{longDate(on)}</T><T kind="label" muted>{slot(from)}</T></View>
    </Shown>
    <T kind="note" muted>They can say yes or suggest another time. You see the home’s answer, not who gave it.</T>
    <Button size="lg" block label="Done" onPress={close} />
  </Drawer>;
}

function Visit({ desk: { account: { today, me, homes } }, close, visit }: Does & { visit: OperatorVisit }) {
  const router = useRouter();
  const { send, busy, error } = useCommand();
  const reference = homes.find((home) => home.id === visit.homeId)?.reference ?? "";
  const change = async (action: "agree" | "cancel", done: string) => { if (await send(action, "change_home_visit", { p_visit_id: visit.id, p_action: action, p_expected_version: visit.version }, done)) close(); };
  const other = visit.status === "other";
  const pick = <Button size="lg" block variant={other ? "secondary" : "primary"} label="Pick another day" disabled={!!busy} onPress={() => nextDrawer(router, { what: "visit-new", id: visit.homeId, why: visit.why, visitId: visit.id })} />;
  return <Drawer title={visit.why} sub={reference} close={close}>
    <View style={{ gap: 6 }}>
      <Status tag={visitTag(visit, today)} />
      <T kind="body">{other ? `You asked for ${longDate(visit.on)}, ${slot(visit.from)}. They suggest ${longDate(visit.otherOn!)}, ${slot(visit.otherFrom!)}.` : `${longDate(visit.on)}, ${slot(visit.from)}.`}</T>
    </View>
    <ErrorText>{error}</ErrorText>
    {can(me.role, "visits") ? <View style={{ gap: 12 }}>
      {other ? <Button size="lg" block label={`Agree to ${onDay(visit.otherOn!, today)}`} busy={busy === "agree"} disabled={!!busy} onPress={() => void change("agree", `Agreed for ${longDate(visit.otherOn!)}.`)} /> : null}
      {visit.status === "yes" ? null : pick}
      <TextLink centred muted label={busy === "cancel" ? "Cancelling…" : "Cancel the visit"} onPress={() => { if (!busy) void change("cancel", "Visit cancelled. The residents have been told."); }} />
    </View> : null}
  </Drawer>;
}

// Notices, certificates, home packs -------------------------------------------------------------

function NewNotice({ desk: { account: { homes, operator } }, close }: Does) {
  const router = useRouter();
  const { run, save, toast, busy, error, setError } = useCommand();
  const [ask] = useState(requestId);
  const [to, setTo] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const groups = buildings(homes.filter(said));
  if (!groups.length || operator.status !== "approved") return <NotYet close={close} words="Notices open once a home has said yes." />;
  async function go() {
    if (title.trim().length < 3) { setError("Give it a title."); return; }
    if (body.trim().length < 3) { setError("Write the message."); return; }
    const sent = await run("send", async () => {
      const { homes: number } = await save<{ homes: number }>("send_home_notice", { p_building: to || null, p_title: title.trim(), p_body: body.trim(), p_request_id: ask });
      toast(`Sent to ${count(number)}. This is what they see.`);
    });
    if (sent) nextDrawer(router, { what: "notice-seen" });
  }
  return <Drawer title="Write a notice" close={close}>
    <Chips label="Who is it for?" chosen={[to]} onPick={setTo} options={[["", "Every home"], ...groups.map((group): [string, string] => [group, group])]} />
    <Field label="Title" value={title} onChange={(value) => { setTitle(value); setError(""); }} max={60} placeholder="Water off on Friday morning" />
    <Field label="Message" value={body} onChange={(value) => { setBody(value); setError(""); }} max={600} multiline />
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label="Send" busy={!!busy} onPress={() => void go()} />
  </Drawer>;
}

/** One already sent, or the newest when none is named. */
function NoticeSeen({ desk: { account: { operator, today }, work }, close, id }: Does & { id?: string }) {
  const notice = work?.notices.find((item) => !id || item.id === id);
  if (!notice) return <SheetGone title="That’s changed" body="It isn’t in your list any more." onClose={close} />;
  return <Drawer title="What the residents see" sub={`${notice.building ?? "Every home"}, sent ${agoWords(notice.sentAt, today)}`} close={close}>
    <Shown>
      <T kind="label" muted>From {operator.name}</T>
      <T kind="strong" style={{ fontSize: 17, lineHeight: 23 }}>{notice.title}</T>
      <T kind="body">{notice.body}</T>
    </Shown>
    <Button size="lg" block label="Done" onPress={close} />
  </Drawer>;
}

function Certificate({ desk, close, home, kind }: About & { kind: CertificateKind }) {
  const router = useRouter();
  const { account: { today, me }, work } = desk;
  const held = work?.certificates.find((item) => item.homeId === home.id && item.kind === kind);
  if (!held) return <NewCertificate desk={desk} close={close} home={home} kind={kind} />;
  const left = daysBetween(today, held.dueOn);
  const name = CERTIFICATE_NAMES[kind];
  const next = left > 60 ? "Nothing to do yet." : kind === "electrics" ? "A qualified electrician needs to test it."
    : left >= 0 ? `Check it any time before ${onDay(held.dueOn, today)} and the yearly date stays the same.` : "A Gas Safe engineer needs to check it now.";
  return <Drawer title={`${name}, ${home.reference}`} close={close}>
    <View style={{ gap: 6 }}>
      <Status tag={dueTag(held.dueOn, today)} />
      <T kind="body">Checked on {onDay(held.checkedOn, today)}. {next}</T>
    </View>
    <View style={{ alignItems: "flex-start" }}><KeptPaper id={held.fileId} name={`${name} ${home.reference}`} /></View>
    {can(me.role, "certificates") ? <View style={{ gap: 12 }}>
      <Button size="lg" block label="Add the new certificate" onPress={() => nextDrawer(router, { what: "certificate-new", id: home.id, kind })} />
      {said(home) && left <= 60 ? <Button size="lg" block variant="secondary" label="Ask to visit" onPress={() => nextDrawer(router, { what: "visit-new", id: home.id, why: kind === "gas" ? "Gas safety check" : "Electrical safety test" })} /> : null}
    </View> : null}
  </Drawer>;
}

function NewCertificate({ desk: { account: { today } }, close, home, kind }: About & { kind: CertificateKind }) {
  const { backend } = useApp();
  const { run, save, toast, busy, error, setError } = useCommand();
  const [ask] = useState(requestId);
  const [day, setDay] = useState(today);
  const [due, setDue] = useState("");
  const [file, setFile] = useState<PickedFile | null>(null);
  // Kept from a try that failed later on, so the file isn't sent twice.
  const stored = useRef<{ file: PickedFile; id: string } | null>(null);
  async function go() {
    if (day > today) { setError("Choose the day it was checked, today or earlier."); return; }
    if (!file) { setError("Add the certificate."); return; }
    const saved = await run("save", async () => {
      if (stored.current?.file !== file) stored.current = { file, id: await backend.operators.keepFile("certificate", file) };
      const { dueOn } = await save<{ dueOn: string }>("add_home_certificate", { p_home_id: home.id, p_kind: kind, p_checked_on: day, p_due_on: due || null, p_file_id: stored.current.id, p_request_id: ask });
      toast(`Saved. Next one due ${onDay(dueOn, today)}.`);
    });
    if (saved) close();
  }
  return <Drawer title={`${CERTIFICATE_NAMES[kind]} certificate`} sub={home.reference} close={close}>
    <PaperField label="The certificate" file={file} onPick={(picked) => { setFile(picked); setError(""); }} onProblem={setError} disabled={!!busy} />
    <DateChips label="When was it checked?" max={today} chosen={day} onPick={(value) => { setDay(value); setError(""); }} options={[[today, "Today"], [addDays(today, -1), "Yesterday"]]} />
    <DateChips label="Next check by" min={addDays(today, 1)} chosen={due} onPick={setDue} options={[["", kind === "gas" ? "A year later" : "5 years later"]]} />
    <T kind="note" muted>Pick a date if it says sooner. The residents get a copy straight away. The law gives you 28 days.</T>
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label="Save" busy={!!busy} onPress={() => void go()} />
  </Drawer>;
}

const STARTING_PACK = ["Wi-Fi", "Bins", "Heating and hot water", "If something goes wrong"];
function PackEditor({ desk: { work }, close, building }: Does & { building: string }) {
  const router = useRouter();
  const { send, busy, error, setError } = useCommand();
  const [held] = useState(() => work?.packs[building]);
  const [parts, setParts] = useState<(PackSection & { key: number })[]>(() => (held?.sections ?? STARTING_PACK.map((title) => ({ title, body: "" }))).map((part, key) => ({ ...part, key })));
  const change = (key: number, next: Partial<PackSection>) => { setParts((list) => list.map((part) => part.key === key ? { ...part, ...next } : part)); setError(""); };
  async function go() {
    // A suggested part, or one that was there before, is taken out by emptying it.
    const sections = parts.map(({ title, body }) => ({ title: title.trim(), body: body.trim() }))
      .filter((part) => part.body || (part.title && !STARTING_PACK.includes(part.title) && !held?.sections.some((old) => old.title === part.title)));
    if (!sections.length) { setError("Write at least one part."); return; }
    const empty = sections.find((part) => !part.title || !part.body);
    if (empty) { setError(empty.title ? `Write something under ${empty.title}.` : "Give each part a title."); return; }
    if (await send("save", "save_home_pack", { p_building: building, p_sections: sections, p_expected_version: held?.version ?? 0 }, "Saved. This is what they see.")) nextDrawer(router, { what: "pack-seen", building });
  }
  return <Drawer title={`${building} home pack`} sub="Leave out anything you don’t need. New residents get it the day they move in." close={close}>
    {parts.map((part) => <View key={part.key} style={{ gap: 10 }}>
      <Field label="Title" value={part.title} onChange={(title) => change(part.key, { title })} max={40} placeholder="Parking" />
      <Field label={part.title.trim() ? `${part.title.trim()}: what they need to know` : "What they need to know"} value={part.body} onChange={(body) => change(part.key, { body })} max={500} multiline />
    </View>)}
    {parts.length < 12 ? <TextLink label="Add something else" onPress={() => setParts((list) => [...list, { key: Math.max(-1, ...list.map((part) => part.key)) + 1, title: "", body: "" }])} /> : null}
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label="Save" busy={!!busy} onPress={() => void go()} />
  </Drawer>;
}

function PackSeen({ desk: { account: { operator, me }, work }, close, building }: Does & { building: string }) {
  const router = useRouter();
  const sections = work?.packs[building]?.sections ?? [];
  return <Drawer title="What the residents see" sub={building} close={close}>
    <Shown>
      <T kind="label" muted>From {operator.name}</T>
      {sections.map((part, index) => <View key={index} style={{ gap: 2 }}><T kind="strong">{part.title}</T><T kind="body" muted>{part.body}</T></View>)}
    </Shown>
    <View style={{ gap: 12 }}>
      <Button size="lg" block label="Done" onPress={close} />
      {can(me.role, "packs") ? <Button size="lg" block variant="secondary" label="Change it" onPress={() => nextDrawer(router, { what: "pack", building })} /> : null}
    </View>
  </Drawer>;
}

// The team ------------------------------------------------------------------------------------------

const ROLES = ["homes", "repairs", "billing", "owner"] as const;
const Roles = ({ role, onPick }: { role: StaffRole; onPick(role: StaffRole): void }) =>
  <Chips<StaffRole> label="What they can do" chosen={[role]} onPick={onPick} options={ROLES.map((key): [StaffRole, string] => [key, ROLE_NAMES[key]])} note={`${ROLE_WORDS[role]}.`} />;

function AddPerson({ close }: Does) {
  const { send, busy, error, setError } = useCommand();
  const [ask] = useState(requestId);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<StaffRole>("homes");
  async function go() {
    const to = email.trim();
    if (!EMAIL.test(to)) { setError("Enter an email address."); return; }
    if (await send("send", "invite_operator_staff", { p_email: to, p_role: role, p_request_id: ask }, `We’ve emailed ${to}.`)) close();
  }
  return <Drawer title="Add someone" sub="They join once they say yes. The invitation lasts 7 days." close={close}>
    <Field label="Work email" value={email} onChange={(value) => { setEmail(value); setError(""); }} placeholder="jo@example.com" keyboardType="email-address" plain max={254} />
    <Roles role={role} onPick={setRole} />
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label="Send invitation" busy={!!busy} onPress={() => void go()} />
  </Drawer>;
}

function Member({ desk: { account: { team, me, operator } }, close, id }: Does & { id: string }) {
  const router = useRouter();
  const confirm = useConfirm();
  const { send, busy, error } = useCommand();
  const { again } = useIsLandlord();
  const member = team.find((item) => item.id === id);
  const [role, setRole] = useState<StaffRole>(member?.role ?? "homes");
  if (!member) return <SheetGone title="That’s changed" body="They aren’t on your team any more." onClose={close} />;
  const self = id === me.id;
  const owner = me.role === "owner";
  async function off() {
    if (!(await confirm(self ? { title: `Leave ${operator.name}?`, message: "You won’t see its homes any more. An owner can invite you back.", yes: "Leave", destructive: true }
      : { title: `Take ${member!.name} off the team?`, message: `They won’t see ${operator.name}’s homes any more.`, yes: "Take off", destructive: true }))) return;
    if (!(await send("off", "change_operator_staff", { p_user_id: id, p_role: null }, self ? `You’ve left ${operator.name}.` : `${member!.name} is off the team.`))) return;
    if (!self) { close(); return; }
    await again();
    router.dismissTo("/");
  }
  return <Drawer title={member.name} sub={owner ? undefined : `${ROLE_WORDS[member.role]}.`} close={close}>
    {owner ? <Roles role={role} onPick={setRole} /> : null}
    <ErrorText>{error}</ErrorText>
    <View style={{ gap: 12 }}>
      {owner ? <Button size="lg" block label="Save" disabled={!!busy || role === member.role} busy={busy === "save"} onPress={() => void send("save", "change_operator_staff", { p_user_id: id, p_role: role }, "Saved.").then((done) => { if (done) close(); })} /> : null}
      {owner || self ? <TextLink centred muted label={busy === "off" ? "Saving…" : self ? `Leave ${operator.name}` : "Take off the team"} onPress={() => { if (!busy) void off(); }} /> : null}
    </View>
  </Drawer>;
}
