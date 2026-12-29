import { useEffect, useState } from "react";
import { Linking, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  Building2, ChevronRight, CreditCard, Eye, FileText, House, LogOut, Megaphone, Plus, Settings, ShieldCheck, UsersRound, Wrench, X,
} from "lucide-react-native";
import { daysBetween, feedTime, longDate, money } from "../lib/format";
import { CERTIFICATE_NAMES, onDay, slot } from "../lib/homes";
import {
  agoWords, buildings, can, comingUp, count, dueTag, groupOf, homeLine, homeTag, inGroup, logLine, monthOf, needs, owed, repairTag, ROLE_NAMES, ROLE_WORDS, said, visitTag, type Need,
} from "../lib/operatorLogic";
import type { OperatorHome } from "../lib/operators";
import { useSignOut } from "../opening/useSignOut";
import { useOperator } from "../operator";
import { useApp } from "../state";
import { Body, Pad } from "../ui/chrome";
import { useConfirm } from "../ui/confirm";
import { Avatar, Button, Cal, ErrorText, Mark, Panel, Row, Section, State, T, TextLink } from "../ui/kit";
import { haptic, PressScale, Still } from "../ui/motion";
import { AlertsOffer } from "../ui/phoneAlerts";
import { StepDots, useStepCard, useSteps } from "../ui/parts";
import { Text, TextInput } from "../ui/text";
import { radius, useTheme } from "../ui/theme";
import { LandlordBar, LandlordBody, Lead, Nothing, openDrawer, PAYS_HERE, Points, Status, useCommand, useDesk, type OpenDesk } from "./parts";

const Chevron = () => { const { c } = useTheme(); return <ChevronRight size={17} color={c.ink2} />; };
const label = (words: string) => <T kind="label" muted>{words}</T>;
const refOf = ({ account }: OpenDesk, id: string) => account.homes.find((home) => home.id === id)?.reference ?? "";

// Home ------------------------------------------------------------------------------------

/** What needs them next on the raised card, then the rest, their buildings and what is coming up. */
export function LandlordHome() {
  const { c } = useTheme();
  const router = useRouter();
  const desk = useDesk();
  if (!desk) return null;
  const { account, work, billing } = desk;
  const { today, operator, homes } = account;
  const list = needs(account, work);
  const yes = inGroup(homes, "on");
  const checking = operator.status !== "approved";
  const coming = comingUp(account, work, billing);
  // Money owed comes before everything else, so nothing on the list is in its place.
  const others = billing?.failed ? list : list.slice(1);
  const head = !homes.length ? checking ? `We’re checking ${operator.name}.` : "You’re checked."
    : `${yes} of ${count(homes.length)} ${yes === 1 ? "has" : "have"} said yes.`;
  const sub = !homes.length ? checking ? "Add your homes while you wait. We’ll email you when it’s done." : "Add your homes and invite a resident in each."
    : checking ? "We’re still checking your business, so invitations haven’t opened yet."
      : !yes ? "You pay nothing until a resident says yes."
        : billing?.next?.homes ? `Your next bill is ${money(billing.next.totalMinor, "GBP")} on ${onDay(billing.next.on, today)}.` : "You pay only for homes that have said yes.";
  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <LandlordBar title="Home" />
    <LandlordBody ground={c.frame}>
      <View style={{ backgroundColor: c.frame, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 66, gap: 10 }}>
        <Text style={{ color: c.onFrame2, fontSize: 13, lineHeight: 18, fontWeight: "500" }}>{longDate(today)}</Text>
        <Text accessibilityRole="header" style={{ color: c.onFrame, fontSize: 31, lineHeight: 35, fontWeight: "500", letterSpacing: -0.7 }}>{head}</Text>
        <Text style={{ color: c.onFrame2, fontSize: 14.5, lineHeight: 21 }}>{sub}</Text>
      </View>
      <Still index={0} style={{ marginTop: -46, marginHorizontal: 16 }}><NextUp desk={desk} list={list} /></Still>
      <View style={{ padding: 16, paddingTop: 28, gap: 28 }}>
        {others.length ? <Still index={1}><Section title="Also needs you" count={others.length}><Panel>{others.slice(0, 5).map((need, index) => <Row key={need.key} first={index === 0} title={need.title}
          meta={need.tone === "late" ? <State text={need.detail} tone="late" /> : label(need.detail)}
          right={<Button size="sm" variant="secondary" label={need.button} accessibilityLabel={`${need.button}: ${need.title}, ${need.detail}`} onPress={() => openNeed(router, need)} />} />)}</Panel></Section></Still> : null}
        {yes && account.me.role !== "billing" ? <AlertsOffer kind="landlord" /> : null}
        {homes.length ? <Still index={2}><Section title="Your buildings"><Panel>{buildings(homes).map((building, index) => {
          const inside = homes.filter((home) => home.building === building);
          return <Row key={building} first={index === 0} left={<Mark icon={Building2} />} title={building} meta={label(`${inGroup(inside, "on")} of ${inside.length} said yes`)} right={<Chevron />}
            onPress={() => router.navigate({ pathname: "/landlord/homes", params: { find: building } })} />;
        })}</Panel></Section></Still> : <Panel pad style={{ gap: 14 }}><Points title="How it works" lines={["Give each home a reference your team knows, grouped by building.", "Invite one resident in each. They choose whether to accept, then invite everyone else.", "You pay for the homes that say yes, and hear from them when something needs fixing."]} /></Panel>}
        {coming.length ? <Still index={3}><Section title="Coming up"><Panel>{coming.map((item, index) => <Row key={item.key} first={index === 0} left={<Cal iso={item.on} today={today} />} title={item.title} meta={label(item.detail)} />)}</Panel></Section></Still> : null}
      </View>
    </LandlordBody>
  </View>;
}
type Go = ReturnType<typeof useRouter>;
const openNeed = (router: Go, { open: { window, id, ...rest } }: Need) => openDrawer(router, { what: window, id, ...rest });

/** The next step card, as on the app's own Home: one thing and its button, with a swipe to the others. */
function NextUp({ desk, list }: { desk: OpenDesk; list: Need[] }) {
  const { account: { operator, homes, me }, billing } = desk;
  const router = useRouter();
  const card = useStepCard();
  const { index, many, pan, slide, allow, actions } = useSteps(list.length);
  if (billing?.failed) return <View style={card} accessibilityLabel="Your next step"><Owed desk={desk} /></View>;
  const need: Need | undefined = list[index];
  if (need) {
    return <GestureDetector gesture={pan}><Animated.View style={[card, slide]} accessibilityLabel="Your next step" {...actions}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <T kind="note" muted style={{ fontWeight: "500" }}>Your next step</T>
        {many ? <T kind="note" muted style={{ fontWeight: "500" }}>{index + 1} of {list.length}</T> : null}
      </View>
      <View style={{ gap: 2 }}>
        <T kind="strong" style={{ fontSize: 17, lineHeight: 23 }}>{need.title}</T>
        {need.tone === "late" ? <State text={need.detail} tone="late" /> : label(need.detail)}
      </View>
      <Button size="lg" block label={need.button} onPress={() => { if (allow()) openNeed(router, need); }} />
      {many ? <StepDots count={list.length} at={index} /> : null}
    </Animated.View></GestureDetector>;
  }
  const waiting = inGroup(homes, "new");
  const mine = can(me.role, "homes");
  const step = !homes.length ? { title: "Add your homes", body: "A few at a time, or from a list", button: mine ? "Add homes" : "", go: () => openDrawer(router, { what: "add" }) }
    : operator.status !== "approved" ? { title: "We’re checking you", body: "Nothing for you to do" }
      : waiting && mine ? { title: "Invite your residents", body: `${count(waiting)} to invite`, button: "Choose homes", go: () => router.navigate({ pathname: "/landlord/homes", params: { show: "new" } }) }
        : { title: "Nothing needs you", body: "We’ll tell you when something does" };
  return <View style={card} accessibilityLabel="Your next step">
    <T kind="note" muted style={{ fontWeight: "500" }}>Your next step</T>
    <View style={{ gap: 2 }}><T kind="strong" style={{ fontSize: 17, lineHeight: 23 }}>{step.title}</T>{label(step.body)}</View>
    {step.button ? <Button size="lg" block label={step.button} onPress={step.go} /> : null}
  </View>;
}

// Homes -----------------------------------------------------------------------------------

const FILTERS = [["all", "All"], ["on", "Said yes"], ["sent", "Invited"], ["new", "To invite"], ["move", "Changing"]] as const;
type Filter = (typeof FILTERS)[number][0];
const changing = (home: OperatorHome) => home.state === "moving" || home.state === "ending";

export function LandlordHomes() {
  const { c, dark } = useTheme();
  const router = useRouter();
  const desk = useDesk();
  const asked = useLocalSearchParams<{ find?: string; show?: string}>();
  const [text, setText] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [all, setAll] = useState<string[]>([]);
  // A building pressed on Home, or "Choose homes".
  useEffect(() => { if (asked.find !== undefined) { setText(asked.find); setFilter("all"); } }, [asked.find]);
  useEffect(() => { const show = FILTERS.find(([key]) => key === asked.show)?.[0]; if (show) { setFilter(show); setText(""); } }, [asked.show]);
  if (!desk) return null;
  const { account: { homes, today, me, operator }, work } = desk;
  const find = text.trim().toLowerCase();
  const list = homes.filter((home) => (filter === "all" || (filter === "move" ? changing(home) : groupOf(home) === filter))
    && (!find || `${home.reference} ${home.building} ${(home.people ?? []).join(" ")}`.toLowerCase().includes(find)));
  const mine = can(me.role, "homes");
  const pick = (next: Filter) => { haptic.select(); setFilter(next); };
  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <LandlordBar title="Homes" />
    <LandlordBody keyboardShouldPersistTaps="handled">
      <Pad gap={18}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", height: 42, borderRadius: radius.pill, borderWidth: 1, borderColor: c.outline, backgroundColor: c.surface, paddingLeft: 16, paddingRight: 4 }}>
            <TextInput accessibilityLabel="Find a home" value={text} onChangeText={setText} placeholder="Find a home" placeholderTextColor={c.ink2} autoCorrect={false} returnKeyType="search" keyboardAppearance={dark ? "dark" : "light"}
              style={{ flex: 1, minWidth: 0, height: 40, fontSize: 16, color: c.ink }} />
            {text ? <PressScale scaleTo={0.9} accessibilityRole="button" accessibilityLabel="Clear" hitSlop={6} onPress={() => setText("")} style={{ width: 34, height: 34, alignItems: "center", justifyContent: "center" }}><X size={16} color={c.ink2} /></PressScale> : null}
          </View>
          {mine ? <Button label="Add" accessibilityLabel="Add homes" icon={<Plus size={16} color={c.onAction} />} onPress={() => openDrawer(router, { what: "add" })} /> : null}
        </View>
        <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{FILTERS.filter(([key]) => key !== "move" || filter === key || homes.some(changing)).map(([key, words]) => {
          const on = filter === key;
          return <PressScale key={key} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => pick(key)} hitSlop={{ top: 5, bottom: 5 }}
            style={{ height: 34, paddingHorizontal: 14, borderRadius: radius.pill, justifyContent: "center", borderWidth: 1, borderColor: on ? c.frame : c.outline, backgroundColor: on ? c.frame : c.surface }}>
            <Text style={{ fontSize: 13, fontWeight: on ? "600" : "500", color: on ? c.onFrame : c.ink }}>{words}</Text>
          </PressScale>;
        })}</View>
        <View style={{ gap: 28 }}>
          {buildings(list).map((building) => {
            const inside = homes.filter((home) => home.building === building);
            const shown = list.filter((home) => home.building === building);
            const some = all.includes(building) || find || filter !== "all" ? shown : shown.slice(0, 8);
            const uninvited = inGroup(inside, "new");
            return <View key={building} style={{ gap: 12 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4 }}>
                <View style={{ flex: 1, minWidth: 0 }}><T kind="section" accessibilityRole="header">{building}</T>{label(`${inGroup(inside, "on")} of ${inside.length} said yes`)}</View>
                {uninvited > 1 && mine && operator.status === "approved" ? <TextLink label={`Invite ${uninvited}`} accessibilityLabel={`Invite ${uninvited} homes in ${building}`} onPress={() => openDrawer(router, { what: "bulk", building })} /> : null}
              </View>
              <Panel>
                {some.map((home, index) => {
                  const invite = groupOf(home) === "new" && mine;
                  return <Row key={home.id} first={index === 0} title={home.reference} accessibilityLabel={`${home.reference}. ${homeTag(home, today)[1]}. Open`}
                    meta={home.state === "on" ? label(homeLine(home, work, today)) : <Status tag={homeTag(home, today)} />} onPress={() => openDrawer(router, { what: "home", id: home.id })}
                    right={invite ? <Button size="sm" variant="secondary" label="Invite" accessibilityLabel={`Invite a resident to ${home.reference}`} onPress={() => openDrawer(router, { what: "invite", id: home.id })} />
                      : home.state === "on" ? <Status tag={homeTag(home, today)} /> : <Chevron />} />;
                })}
                {shown.length > some.length ? <View style={{ paddingHorizontal: 16, paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.outline2, alignItems: "flex-end" }}><TextLink label={`Show all ${shown.length}`} onPress={() => setAll([...all, building])} /></View> : null}
              </Panel>
            </View>;
          })}
          {list.length ? null : <Nothing>{homes.length ? "No homes match." : mine ? "No homes yet. Add a few, or a whole list." : "No homes yet."}</Nothing>}
        </View>
      </Pad>
    </LandlordBody>
  </View>;
}

// Repairs and visits ------------------------------------------------------------------------

export function LandlordRepairs() {
  const { c } = useTheme();
  const router = useRouter();
  const desk = useDesk();
  if (!desk) return null;
  const { account: { today }, work } = desk;
  const all = work?.repairs ?? [];
  const urgent = (repair: typeof all[number]) => Number(repair.status === "new" && repair.urgent);
  const open = all.filter((repair) => repair.status !== "fixed").sort((a, b) => urgent(b) - urgent(a));
  const fixed = all.filter((repair) => repair.status === "fixed");
  const fresh = open.filter((repair) => repair.status === "new").length;
  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <LandlordBar title="Repairs" />
    <LandlordBody><Pad gap={28}>
      <Lead title={open.length ? `${count(open.length, "repair")} open${fresh ? `, ${fresh} waiting for a reply` : ""}.` : "Nothing to fix."} body="You see what residents choose to send: what’s wrong, a photo if they add one, and which home." />
      {open.length ? <Panel>{open.map((repair, index) => <Row key={repair.id} first={index === 0} left={<Mark icon={Wrench} />} title={repair.title} right={<Chevron />} onPress={() => openDrawer(router, { what: "repair", id: repair.id })}
        meta={<>{label(`${refOf(desk, repair.homeId)}, sent ${agoWords(repair.sentAt, today)}`)}<Status tag={repairTag(repair, today)} /></>} />)}</Panel> : null}
      {fixed.length ? <Section title="Fixed"><Panel>{fixed.slice(0, 20).map((repair, index) => <Row key={repair.id} first={index === 0} title={repair.title} meta={label(`${refOf(desk, repair.homeId)}, ${onDay(repair.fixedOn!, today)}`)} right={<Chevron />}
        onPress={() => openDrawer(router, { what: "repair", id: repair.id })} />)}</Panel></Section> : null}
    </Pad></LandlordBody>
  </View>;
}

export function LandlordVisits() {
  const { c } = useTheme();
  const router = useRouter();
  const desk = useDesk();
  if (!desk) return null;
  const { account: { today, me }, work } = desk;
  const visits = [...(work?.visits ?? [])].sort((a, b) => a.on.localeCompare(b.on));
  const other = visits.filter((visit) => visit.status === "other").length;
  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <LandlordBar title="Visits" />
    <LandlordBody><Pad gap={28}>
      <Lead title={!visits.length ? "No visits planned." : other ? `${count(other)} suggested another time.` : "Every visit is agreed or waiting."} body="Residents say yes or suggest another time. You need to give at least 24 hours’ notice." />
      {visits.length ? <Panel>{visits.map((visit, index) => <Row key={visit.id} first={index === 0} left={<Cal iso={visit.on} today={today} />} title={visit.why} right={<Chevron />} onPress={() => openDrawer(router, { what: "visit", id: visit.id })}
        meta={<>{label(`${refOf(desk, visit.homeId)}, ${slot(visit.from)}`)}<Status tag={visitTag(visit, today)} /></>} />)}</Panel> : null}
      {can(me.role, "visits") ? <Right><Button label="Ask to visit" onPress={() => openDrawer(router, { what: "visit-new" })} /></Right> : null}
    </Pad></LandlordBody>
  </View>;
}
const Right = ({ children }: { children: React.ReactNode }) => <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>{children}</View>;

// More, and the pages behind it ----------------------------------------------------------------

export function LandlordMore() {
  const { c } = useTheme();
  const router = useRouter();
  const confirm = useConfirm();
  const signOut = useSignOut();
  const { snapshots } = useApp();
  const desk = useDesk();
  if (!desk) return null;
  const { account: { today, me, team, homes, operator }, work, billing } = desk;
  const due = work?.certificates.filter((item) => daysBetween(today, item.dueOn) <= 60).length ?? 0;
  const packs = Object.keys(work?.packs ?? {}).length;
  const go = (what: Page) => router.push(`/landlord-page/${what}`);
  async function leave() {
    if (await confirm({ title: "Sign out of Commune on this phone?", message: "Your homes stay in Commune. You’ll sign in again to see them.", yes: "Sign out", destructive: true })) void signOut();
  }
  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <LandlordBar title="More" />
    <LandlordBody><Pad gap={20}>
      {work ? <Panel>
        <Row first left={<Mark icon={Megaphone} />} title="Notices" meta={label(work.notices.length ? `Last one ${agoWords(work.notices[0].sentAt, today)}` : "Tell residents something once")} right={<Chevron />} onPress={() => go("notices")} />
        <Row left={<Mark icon={ShieldCheck} />} title="Certificates" meta={due ? <State text={`${due} to sort`} tone="attention" /> : label("Gas safety and electrics")} right={<Chevron />} onPress={() => go("certificates")} />
        <Row left={<Mark icon={FileText} />} title="Home packs" meta={label(packs ? `${packs} of ${count(buildings(homes).length, "building")} written` : "What every new resident needs to know")} right={<Chevron />} onPress={() => go("packs")} />
      </Panel> : null}
      <Panel>
        {can(me.role, "billing") && me.role !== "billing" ? <Row first left={<Mark icon={CreditCard} />} title="Billing" right={<Chevron />} onPress={() => go("billing")}
          meta={billing?.failed ? <State text="A payment didn’t go through" tone="late" /> : label(billing?.next?.homes ? `${money(billing.next.totalMinor, "GBP")} on ${onDay(billing.next.on, today)}` : "Nothing to pay yet")} /> : null}
        <Row first={!can(me.role, "billing") || me.role === "billing"} left={<Mark icon={UsersRound} />} title="Team" meta={label(team.length === 1 ? "Just you" : `${team.length} people`)} right={<Chevron />} onPress={() => go("team")} />
        <Row left={<Mark icon={Eye} />} title="What you can see" meta={label("And what stays with the residents")} right={<Chevron />} onPress={() => go("see")} />
      </Panel>
      <Panel>
        <Row first left={<Mark icon={House} />} title={snapshots.length > 1 ? "Your own communes" : "Your own commune"} meta={label(snapshots.length ? snapshots.map((snapshot) => snapshot.commune.name).join(", ") : `Separate from ${operator.name}`)} right={<Chevron />} onPress={() => router.dismissTo("/")} />
        <Row left={<Mark icon={Settings} />} title="Settings" meta={label("Notifications, app lock and appearance")} right={<Chevron />} onPress={() => router.push("/account")} />
        <Row left={<Mark icon={LogOut} />} title="Sign out" onPress={() => void leave()} />
      </Panel>
    </Pad></LandlordBody>
  </View>;
}

export const PAGES = { notices: "Notices", certificates: "Certificates", packs: "Home packs", billing: "Billing", team: "Team", see: "What you can see", log: "Notifications" } as const;
export type Page = keyof typeof PAGES;

export function LandlordPage({ page }: { page: Page }) {
  const desk = useDesk();
  const { load, problem } = useOperator();
  useEffect(() => { if (!desk) void load(); }, [desk, load]);
  if (!desk) return <Body refresh={false}><Pad>{problem ? <ErrorText>{problem}</ErrorText> : <T kind="body" muted>Opening your account…</T>}</Pad></Body>;
  const Shown = { notices: Notices, certificates: Certificates, packs: Packs, billing: Billing, team: Team, see: See, log: Log }[page];
  return <LandlordBody><Pad gap={28}><Shown desk={desk} /></Pad></LandlordBody>;
}
type Shows = { desk: OpenDesk };

function Notices({ desk: { account: { today, me }, work } }: Shows) {
  const router = useRouter();
  const list = work?.notices ?? [];
  return <>
    <Lead title={list.length ? "Tell residents something once." : "Nothing sent yet."} body="A notice goes to every home that has said yes, or to one building. You won’t see who has read it." />
    {list.length ? <Panel>{list.map((notice, index) => <Row key={notice.id} first={index === 0} left={<Mark icon={Megaphone} />} title={notice.title} meta={label(`${notice.building ?? "Every home"}, sent to ${count(notice.homes)} ${agoWords(notice.sentAt, today)}`)} right={<Chevron />}
      onPress={() => openDrawer(router, { what: "notice-seen", id: notice.id })} />)}</Panel> : null}
    {can(me.role, "notices") ? <Right><Button label="Write a notice" onPress={() => openDrawer(router, { what: "notice" })} /></Right> : null}
  </>;
}

function Certificates({ desk: { account: { today, homes, me }, work } }: Shows) {
  const router = useRouter();
  if (!homes.length) return <Nothing>Add your homes first, then the certificates for each.</Nothing>;
  const held = work?.certificates ?? [];
  const named = (id: string) => homes.find((home) => home.id === id);
  const due = held.filter((item) => daysBetween(today, item.dueOn) <= 60).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const late = due.filter((item) => item.dueOn < today).length;
  const missing = homes.filter((home) => !held.some((item) => item.homeId === home.id));
  const fine = held.filter((item) => daysBetween(today, item.dueOn) > 60);
  const row = (item: typeof held[number], index: number) => <Row key={item.homeId + item.kind} first={index === 0} left={<Mark icon={ShieldCheck} />} title={`${named(item.homeId)?.reference}, ${CERTIFICATE_NAMES[item.kind].toLowerCase()}`}
    meta={<Status tag={dueTag(item.dueOn, today)} />} right={<Chevron />} onPress={() => openDrawer(router, { what: "certificate", id: item.homeId, kind: item.kind })} />;
  return <>
    <Lead title={late ? `${late} ${late === 1 ? "is" : "are"} late${due.length > late ? `, and ${due.length - late} run${due.length - late === 1 ? "s" : ""} out in the next two months` : ""}.` : due.length ? `${due.length} run${due.length === 1 ? "s" : ""} out in the next two months.` : held.length ? "Every certificate you’ve added is up to date." : "Add each home’s certificates."}
      body="Gas is checked every year and electrics at least every 5 years. We remind you 60, 30 and 7 days before." />
    {due.length ? <Section title="Needs a check" count={due.length}><Panel>{due.map(row)}</Panel></Section> : null}
    {missing.length ? <Section title="Nothing added yet" count={missing.length}><Panel>{missing.slice(0, 8).map((home, index) => <Row key={home.id} first={index === 0} title={home.reference} meta={label(home.building)} onPress={() => openDrawer(router, { what: "home", id: home.id })}
      right={can(me.role, "certificates") ? <Button size="sm" variant="secondary" label="Add" accessibilityLabel={`Add a gas safety certificate for ${home.reference}`} onPress={() => openDrawer(router, { what: "certificate-new", id: home.id, kind: "gas" })} /> : <Chevron />} />)}</Panel>
      {missing.length > 8 ? <T kind="note" muted style={{ paddingHorizontal: 4 }}>And {missing.length - 8} more, in Homes.</T> : null}</Section> : null}
    {fine.length ? <Section title="Up to date" count={fine.length}><Panel>{fine.map(row)}</Panel></Section> : null}
  </>;
}

function Packs({ desk: { account: { homes, me }, work } }: Shows) {
  const router = useRouter();
  if (!homes.length) return <Nothing>Add your homes first.</Nothing>;
  const mine = can(me.role, "packs");
  return <>
    <Lead title="Write it once. Every new resident gets it." body="Only residents who have said yes can open it." />
    <Panel>{buildings(homes).map((building, index) => {
      const pack = work?.packs[building];
      return <Row key={building} first={index === 0} left={<Mark icon={FileText} />} title={building} meta={label(pack ? pack.sections.map((part) => part.title).join(", ") : "Nothing written yet")}
        onPress={pack || mine ? () => openDrawer(router, { what: pack ? "pack-seen" : "pack", building }) : undefined}
        right={mine ? <Button size="sm" variant="secondary" label={pack ? "Change" : "Write it"} accessibilityLabel={`${pack ? "Change" : "Write"} the home pack for ${building}`} onPress={() => openDrawer(router, { what: "pack", building })} /> : pack ? <Chevron /> : undefined} />;
    })}</Panel>
  </>;
}

/** Opens the payment service's page for a card, or tries what is owed on the one they have. */
function usePaying({ billing }: OpenDesk) {
  const { backend } = useApp();
  const { load } = useOperator();
  const command = useCommand();
  return {
    ...command,
    card: () => command.run("card", async () => {
      const { url } = await backend.operators.pressBilling("card");
      if (!url?.startsWith("https://")) throw new Error("The payment page didn’t open. Try again.");
      await Linking.openURL(url);
    }),
    pay: () => command.run("pay", async () => {
      const { paid } = await backend.operators.pressBilling("pay");
      // A payment opens the homes at once.
      await load();
      if (!paid) throw new Error(`${billing?.card ? `${billing.card.brand} ending ${billing.card.last4}` : "The card"} was turned down. Try another card, or ask your bank.`);
      command.toast("Paid. Thank you.");
    }),
  };
}
function Owed({ desk }: Shows) {
  const paying = usePaying(desk);
  const due = owed(desk.billing, desk.account.today);
  if (!due) return null;
  return <>
    <T kind="note" muted style={{ fontWeight: "500" }}>Your next step</T>
    <View style={{ gap: 4 }}><T kind="strong" style={{ fontSize: 17, lineHeight: 23 }}>{due.title}</T><State text={due.detail} tone="late" />{label(`${due.until}.`)}</View>
    {PAYS_HERE ? <Button size="lg" block label={due.button} busy={!!paying.busy} onPress={() => void (desk.billing?.card ? paying.pay() : paying.card())} /> : <T kind="body">We’ve emailed you how to put it right.</T>}
    <ErrorText>{paying.error}</ErrorText>
  </>;
}

/** Billing as a tab, for someone who only deals with the money. */
export function LandlordBilling() {
  const { c } = useTheme();
  const desk = useDesk();
  if (!desk) return null;
  return <View style={{ flex: 1, backgroundColor: c.canvas }}><LandlordBar title="Billing" /><LandlordBody><Pad gap={28}><Billing desk={desk} /></Pad></LandlordBody></View>;
}
function Billing({ desk }: Shows) {
  const { c } = useTheme();
  const { account: { homes, today }, billing } = desk;
  const paying = usePaying(desk);
  const next = billing?.next;
  if (!billing || !next) {
    return <>
      <Lead title="Payments haven’t opened yet." body="We’ll tell you the price and the day it starts before anything is taken. You’ll pay only for homes that have said yes." />
      <Panel><Row first title="Homes that have said yes" right={<T kind="strong">{homes.filter(said).length}</T>} /></Panel>
    </>;
  }
  const total = money(next.totalMinor, "GBP");
  return <>
    <Lead title={next.homes ? `${total} for ${count(next.homes)}.` : "Nothing to pay yet."} body={`Your next bill is on ${onDay(next.on, today)}. You pay only for homes that have said yes, and the rest of the month they say yes in is free.`} />
    {billing.failed ? <Panel pad><Owed desk={desk} /></Panel> : null}
    {next.homes ? <Section title="How it adds up"><Panel>
      {next.lines.map((line, index) => <Row key={index} first={index === 0} title={`${index ? "Next " : next.lines.length > 1 ? "First " : ""}${count(line.homes)}`} right={label(`${money(line.eachMinor, "GBP")} each`)} />)}
      <Row title={<T kind="strong">A month</T>} right={<T kind="amount">{total}</T>} />
    </Panel></Section> : null}
    <Section title="How you pay"><Panel><Row first left={<Mark icon={CreditCard} />} title={billing.card ? `${billing.card.brand} ending ${billing.card.last4}` : "No card yet"}
      meta={label(billing.card ? "Taken on the 1st of each month" : PAYS_HERE ? `Add one before ${onDay(next.on, today)}` : "You can’t add a card in the app")}
      right={PAYS_HERE ? <Button size="sm" variant={billing.card || billing.failed ? "secondary" : "primary"} label={billing.card ? "Change" : "Add a card"} busy={paying.busy === "card"} onPress={() => void paying.card()} /> : undefined} /></Panel>
      <ErrorText>{paying.error}</ErrorText></Section>
    {billing.bills.length ? <Section title="Invoices"><Panel>{billing.bills.map((bill, index) => <Row key={bill.id} first={index === 0} title={monthOf(bill.month)}
      meta={<>{label(`${count(bill.homes)}, ${money(bill.totalMinor, "GBP")}`)}{bill.state === "failed" ? <State text="Not paid" tone="late" /> : bill.state === "taking" ? <State text="Being taken" /> : null}</>}
      right={bill.url && (PAYS_HERE || bill.state === "paid") ? <Button size="sm" variant="secondary" label="Open" accessibilityLabel={`Open the invoice for ${monthOf(bill.month)}`} onPress={() => void Linking.openURL(bill.url!).catch(() => undefined)} /> : bill.state === "paid" ? <T kind="note" color={c.action} style={{ fontWeight: "500" }}>Paid</T> : undefined} />)}</Panel></Section> : null}
  </>;
}

function Team({ desk: { account: { team, teamInvites, operator, me } } }: Shows) {
  const router = useRouter();
  const { send, busy, error } = useCommand();
  const owner = me.role === "owner";
  return <>
    <Lead title={`Who can do what at ${operator.name}.`} body="Nobody on your team can open a commune, whatever their role." />
    <Panel>{team.map((member, index) => {
      const opens = owner || member.id === me.id;
      return <Row key={member.id} first={index === 0} left={<Avatar name={member.name} size={40} />} title={member.id === me.id ? `${member.name} (you)` : member.name} meta={<T kind="label" muted>{ROLE_NAMES[member.role]}. {ROLE_WORDS[member.role]}.</T>}
        onPress={opens ? () => openDrawer(router, { what: "member", id: member.id }) : undefined} right={opens ? <Chevron /> : undefined} />;
    })}</Panel>
    {teamInvites.length ? <Section title="Invited"><Panel>{teamInvites.map((invite, index) => <Row key={invite.id} first={index === 0} title={invite.email} meta={label(ROLE_NAMES[invite.role])}
      right={owner ? <Button size="sm" variant="secondary" label="Cancel" accessibilityLabel={`Cancel the invitation to ${invite.email}`} busy={busy === invite.id} onPress={() => void send(invite.id, "withdraw_operator_staff_invite", { p_invite_id: invite.id }, "Invitation cancelled.")} /> : undefined} />)}</Panel><ErrorText>{error}</ErrorText></Section> : null}
    {owner ? <Right><Button label="Add someone" onPress={() => openDrawer(router, { what: "person" })} /></Right> : null}
  </>;
}

function See() {
  const router = useRouter();
  return <>
    <Lead title="You pay. They live there." body="The residents keep their own names up to date. They know you can see them." />
    <Panel pad><Points title="You can see" lines={["Your homes, by your own reference", "Which have said yes, and who lives there", "What you pay", "Certificates, notices and home packs you add"]} /></Panel>
    <Panel pad><Points title="Only if they send it" lines={["A repair: what’s wrong, a photo, and which home", "Their answer to a visit"]} /><T kind="note" muted>You see which home it’s from, not which person.</T></Panel>
    <Panel pad><Points title="You can never see" lines={["Bills, balances and payments", "Chores, notes and messages", "How often anyone uses Commune", "Who has read a notice, or why an invitation was turned down"]} /></Panel>
    <Right><Button variant="secondary" label="See what residents are told" onPress={() => openDrawer(router, { what: "invite-seen" })} /></Right>
  </>;
}

function Log({ desk: { account: { log, today } } }: Shows) {
  const { c } = useTheme();
  const { backend } = useApp();
  // What was new when the page opened keeps its dot until they leave.
  const [fresh] = useState(() => new Set(log.filter((entry) => entry.new).map((entry) => entry.at + entry.kind)));
  const { load } = useOperator();
  useEffect(() => { if (fresh.size) void backend.operators.run("mark_operator_seen").then(load).catch(() => undefined); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!log.length) return <Nothing>Nothing has happened yet.</Nothing>;
  return <Panel>{log.map((entry, index) => <Row key={`${entry.at}${entry.kind}${index}`} first={index === 0}
    title={<View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>{fresh.has(entry.at + entry.kind) ? <View accessibilityLabel="New" style={{ width: 7, height: 7, borderRadius: 4, marginTop: 7, backgroundColor: c.action }} /> : null}<T kind="body" style={{ flex: 1 }}>{logLine(entry)}</T></View>}
    right={<T kind="note" muted>{feedTime(entry.at, today)}</T>} />)}</Panel>;
}
