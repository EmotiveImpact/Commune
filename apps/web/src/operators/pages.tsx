import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { formatDay, formatMoney } from "@commune/core";
import { pressBilling, type OperatorHome } from "../live/operators";
import {
  agoWords, buildings, can, CERTIFICATE_NAMES, comingUp, count, daysFrom, dueTag, groupOf, homeLine, homeTag, inGroup, longDay, monthOf, needs, owed, repairTag, ROLE_NAMES, ROLE_WORDS, said, slot, visitTag, type Group, type Open,
} from "./logic";
import { Btn, Heading, Icon, Initials, Link2, Problem, Status, useCommand } from "./parts";
import { InvitePreview, NoticePreview, type Desk, type Shown } from "./windows";

// The operator's pages, one function each, after the approved computer mock.

/** What the search box holds, and the page it filters. */
export type Finder = { text: string; clear: () => void };
type Page = { sub: string; action?: ReactNode; body: ReactNode };

const opened = ({ window, id, ...rest }: Open): Shown => window === "certificate" ? { window, id, kind: (rest as { kind?: "gas" | "electrics" }).kind ?? "gas" } : { window, id };

const GROUPS: [Group, string, string][] = [["on", "Said yes", ""], ["sent", "Invited", "b"], ["new", "To invite", "c"]];
function Bar({ homes, small }: { homes: OperatorHome[]; small?: boolean }) {
  return <div className={small ? "bar small" : "bar"} aria-hidden="true">{GROUPS.map(([group, , tone]) => {
    const number = inGroup(homes, group);
    return number ? <i key={group} className={tone} style={{ flex: number }} /> : null;
  })}</div>;
}
function Row({ title, children, open, end }: { title: string; children?: ReactNode; open: () => void; end?: ReactNode }) {
  return <div className="r"><button type="button" className="g" onClick={open}><span className="t">{title}</span>{children}</button>{end}</div>;
}
const Empty = ({ children }: { children: ReactNode }) => <div className="card emp">{children}</div>;
const NextStep = ({ title, detail, children }: { title: string; detail: string; children?: ReactNode }) => (
  <div className="nx"><div className="hd"><span>Your next step</span></div><div className="mid"><div><h3>{title}</h3><p className="s">{detail}</p></div></div>{children}</div>
);

export function HomePage({ desk, go }: { desk: Desk; go: (path: string) => void }) {
  const { account, work, billing, show } = desk;
  const { today, operator, homes, me } = account;
  const [step, setStep] = useState(0);
  const list = needs(account, work);
  const at = Math.min(step, Math.max(0, list.length - 1));
  const first = list[at];
  // Money owed comes before everything else, so nothing on the list is in its place.
  const others = billing?.failed ? list : list.filter((_, index) => index !== at);
  const yes = inGroup(homes, "on");
  const waiting = inGroup(homes, "new");
  const checking = operator.status !== "approved";
  if (!homes.length) {
    return (
      <>
        <section className="lead h"><div><p className="over">{longDay(today)}</p><h2>{checking ? `We’re checking ${operator.name}. Add your homes while you wait.` : "You’re checked. Add your homes and invite a resident in each."}</h2>
          <p className="sub">{checking ? "We’ll email you when it’s done. Invitations wait until then." : "You pay nothing until a resident says yes."}</p></div>
          <NextStep title="Add your homes" detail="A few at a time, or from a list">{can(me.role, "homes") ? <Btn main onClick={() => show({ window: "add" })}>Add homes</Btn> : null}</NextStep></section>
        <div className="cols">{[["Add your homes", "Give each a reference your team knows, and group them by building."], ["Invite one resident in each", "They choose whether to accept, then invite everyone else."],
          ["The residents run it", "You pay for the homes that say yes, and hear from them when something needs fixing."]].map(([title, words], index) => <div className="card" key={title}><p className="s">{index + 1}</p><h3>{title}</h3><p className="s">{words}</p></div>)}</div>
      </>
    );
  }
  const coming = comingUp(account, work, billing);
  return (
    <>
      <section className="lead"><div><p className="over">{longDay(today)}</p><h2>{yes} of {count(homes.length)} {yes === 1 ? "has" : "have"} said yes.</h2>
        <p className="sub">{checking ? "We’re still checking your business, so invitations haven’t opened yet." : yes ? billing?.next?.homes ? `Your next bill is ${formatMoney(billing.next.totalMinor, "GBP")} on ${formatDay(billing.next.on, today)}.` : "You pay only for homes that have said yes." : "You pay nothing until a resident says yes."}</p></div>
        {billing?.failed ? <Owed desk={desk} /> : first ? (
          <div className="nx"><div className="hd"><span>Your next step</span>{list.length > 1 ? <>
            <button type="button" aria-label="Previous" disabled={at === 0} onClick={() => setStep(at - 1)}><Icon name="back" /></button>{at + 1} of {list.length}<button type="button" aria-label="Next" disabled={at === list.length - 1} onClick={() => setStep(at + 1)}><Icon name="next" /></button></> : null}</div>
            <div className="mid"><div><h3>{first.title}</h3>{first.tone === "re" ? <Status tag={["re", first.detail]} /> : <p className="s">{first.detail}</p>}</div></div>
            <Btn main onClick={() => show(opened(first.open))}>{first.button}</Btn></div>
        ) : checking ? <NextStep title="We’re checking you" detail="Nothing for you to do" />
          : waiting && can(me.role, "homes") ? <NextStep title="Invite your residents" detail={`${count(waiting)} to invite`}><Btn main onClick={() => go("/operators/homes?show=new")}>Choose homes</Btn></NextStep>
            : <NextStep title="Nothing needs you" detail="We’ll tell you when something does" />}</section>
      <div className="cols">
        <section><Heading title="Also needs you" note={others.length || ""} />{others.length ? <div className="card list">{others.slice(0, 5).map((need) => (
          <div className="r" key={need.key}><div className="g"><p className="t">{need.title}</p>{need.tone === "re" ? <Status tag={["re", need.detail]} /> : <p className="s">{need.detail}</p>}</div><Btn onClick={() => show(opened(need.open))}>{need.button}</Btn></div>
        ))}</div> : <Empty>Nothing else.</Empty>}</section>
        <section><Heading title="Your buildings"><Link className="lk" href="/operators/homes">All homes</Link></Heading><div className="card list">{buildings(homes).map((building) => {
          const inside = homes.filter((home) => home.building === building);
          return <Row key={building} title={building} open={() => go(`/operators/homes?find=${encodeURIComponent(building)}`)} end={<Bar homes={inside} small />}><span className="s">{inGroup(inside, "on")} of {inside.length} said yes</span></Row>;
        })}</div></section>
        <section><Heading title="Coming up" />{coming.length ? <div className="card list">{coming.map((item) => <div className="r" key={item.key}><div className="g"><p className="t">{item.title}</p><p className="s">{item.detail}</p></div><span className="s">{formatDay(item.on, today)}</span></div>)}</div> : <Empty>Nothing booked.</Empty>}</section>
      </div>
    </>
  );
}

const FILTERS = [["all", "All"], ["on", "Said yes"], ["sent", "Invited"], ["new", "To invite"], ["move", "Changing"]] as const;
export type Filter = (typeof FILTERS)[number][0];
export const isFilter = (value: string | null): value is Filter => FILTERS.some(([filter]) => filter === value);

export function homesPage(desk: Desk, find: Finder, filter: Filter, setFilter: (filter: Filter) => void): Page {
  const { account, show } = desk;
  return { sub: "Every home, by building.", action: can(account.me.role, "homes") ? <Btn onClick={() => show({ window: "add" })}><Icon name="plus" />Add homes</Btn> : null, body: <HomesBody desk={desk} find={find} filter={filter} setFilter={setFilter} /> };
}
function HomesBody({ desk, find, filter, setFilter }: { desk: Desk; find: Finder; filter: Filter; setFilter: (filter: Filter) => void }) {
  const { account: { homes, today, me, operator }, work, show } = desk;
  const [all, setAll] = useState<string[]>([]);
  const text = find.text.trim().toLowerCase();
  const list = homes.filter((home) => (filter === "all" || (filter === "move" ? home.state === "moving" || home.state === "ending" : groupOf(home) === filter))
    && (!text || `${home.reference} ${home.building} ${(home.people ?? []).join(" ")}`.toLowerCase().includes(text)));
  const mine = can(me.role, "homes");
  return (
    <>
      <div className="chips">{FILTERS.map(([key, words]) => <button type="button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{words}</button>)}{text ? <button type="button" onClick={find.clear} aria-label={`Stop looking for ${find.text}`}>“{find.text}” ×</button> : null}<span className="s">{count(list.length)}</span></div>
      <div className="cols two flush"><div className="stack">{buildings(list).map((building) => {
        const inside = homes.filter((home) => home.building === building);
        const shown = list.filter((home) => home.building === building);
        const some = all.includes(building) || text || filter !== "all" ? shown : shown.slice(0, 6);
        const uninvited = inGroup(inside, "new");
        return (
          <section key={building}><Heading title={building} note={`${inGroup(inside, "on")} of ${inside.length} said yes`}>{uninvited && mine && operator.status === "approved" ? <Link2 onClick={() => show({ window: "bulk", building })}>Invite {uninvited}</Link2> : null}</Heading>
            <div className="card list">{some.map((home) => (
              <Row key={home.id} title={home.reference} open={() => show({ window: "home", id: home.id })}
                end={groupOf(home) === "new" && mine ? <Btn onClick={() => show({ window: "invite", id: home.id })}>Invite</Btn> : home.state === "on" ? <Status tag={homeTag(home, today)} /> : <Btn onClick={() => show({ window: "home", id: home.id })}>Open</Btn>}>
                {home.state === "on" ? <span className="s">{homeLine(home, work, today)}</span> : <Status tag={homeTag(home, today)} />}</Row>
            ))}{shown.length > some.length ? <div className="r short"><Link2 onClick={() => setAll((list) => [...list, building])}>Show all {shown.length}</Link2></div> : null}</div></section>
        );
      })}{list.length ? null : <Empty>{homes.length ? "No homes match." : <>No homes yet.{mine ? <p className="gap"><Btn main onClick={() => show({ window: "add" })}>Add homes</Btn></p> : null}</>}</Empty>}</div>
        <aside className="stack"><div className="card"><h3>Where your homes are</h3><Bar homes={homes} />{GROUPS.map(([group, words, tone]) => <p className={`key ${tone}`} key={group}>{words}<b>{inGroup(homes, group)}</b></p>)}</div>
          <div className="card"><h3>Private to the residents</h3><p className="s">Their bills, payments, chores, notes and messages.</p><p className="gap"><Link className="lk" href="/operators/see">What you can and can’t see</Link></p></div></aside></div>
    </>
  );
}

const Loading = () => <Empty>Loading…</Empty>;

export function repairsPage(desk: Desk): Page {
  const { account: { today, homes }, work, show } = desk;
  const named = (id: string) => homes.find((home) => home.id === id)?.reference ?? "";
  const all = work?.repairs ?? [];
  const open = all.filter((repair) => repair.status !== "fixed").sort((a, b) => Number(b.status === "new" && b.urgent) - Number(a.status === "new" && a.urgent));
  const fixed = all.filter((repair) => repair.status === "fixed");
  const fresh = open.filter((repair) => repair.status === "new").length;
  return { sub: "What residents have asked you to fix.", body: !work ? <Loading /> : <>
    <section className="lead one h"><div><h2>{open.length ? `${count(open.length, "repair")} open${fresh ? `, ${fresh} waiting for a reply` : ""}.` : "Nothing to fix."}</h2><p className="sub">You see what residents choose to send: what’s wrong, a photo if they add one, and which home.</p></div></section>
    <div className="cols two"><section><Heading title="Open" note={open.length || ""} />{open.length ? <div className="card list">{open.map((repair) => <Row key={repair.id} title={repair.title} open={() => show({ window: "repair", id: repair.id })} end={<Status tag={repairTag(repair, today)} />}><span className="s">{named(repair.homeId)}, sent {agoWords(repair.sentAt, today)}</span></Row>)}</div> : <Empty>Nothing open.</Empty>}</section>
      <section><Heading title="Fixed" />{fixed.length ? <div className="card list">{fixed.map((repair) => <Row key={repair.id} title={repair.title} open={() => show({ window: "repair", id: repair.id })}><span className="s">{named(repair.homeId)}, {formatDay(repair.fixedOn!, today)}</span></Row>)}</div> : <Empty>Nothing yet.</Empty>}</section></div></> };
}

export function visitsPage(desk: Desk): Page {
  const { account: { today, homes, me }, work, show } = desk;
  const visits = work?.visits ?? [];
  const other = visits.filter((visit) => visit.status === "other").length;
  return { sub: "Ask before you go round.", action: can(me.role, "visits") ? <Btn onClick={() => show({ window: "visit-new", id: "" })}><Icon name="plus" />Ask to visit</Btn> : null, body: !work ? <Loading /> : <>
    <section className="lead one h"><div><h2>{!visits.length ? "No visits planned." : other ? `${count(other)} suggested another time.` : "Every visit is agreed or waiting."}</h2><p className="sub">The residents say yes or suggest another time. You need to give at least 24 hours’ notice.</p></div></section>
    <div className="cols"><section className="all"><Heading title="Coming up" note={visits.length || ""} />{visits.length ? <div className="card list">{visits.map((visit) => <Row key={visit.id} title={visit.why} open={() => show({ window: "visit", id: visit.id })} end={<Status tag={visitTag(visit, today)} />}>
      <span className="s">{homes.find((home) => home.id === visit.homeId)?.reference}, {longDay(visit.on)}, {slot(visit.from)}</span></Row>)}</div> : <Empty>Nothing booked.</Empty>}</section></div></> };
}

export function noticesPage(desk: Desk): Page {
  const { account: { today, operator, me }, work, show } = desk;
  return { sub: "Tell residents something once.", action: can(me.role, "notices") ? <Btn onClick={() => show({ window: "notice" })}><Icon name="plus" />Write a notice</Btn> : null, body: !work ? <Loading />
    : work.notices.length ? <div className="card list">{work.notices.map((notice) => <Row key={notice.id} title={notice.title} open={() => show({ window: "seen", title: "What the residents saw", body: <NoticePreview operator={operator.name} title={notice.title} body={notice.body} /> })} end={<span className="s">{agoWords(notice.sentAt, today)}</span>}>
      <span className="s">{notice.building ?? "Every home"}, sent to {count(notice.homes)}</span></Row>)}</div>
      : <Empty>Nothing sent yet. A notice goes to every home that has said yes, or to one building. You won’t see who has read it.</Empty> };
}

export function certificatesPage(desk: Desk): Page {
  const { account: { today, homes, me }, work, show } = desk;
  const held = work?.certificates ?? [];
  const named = (id: string) => homes.find((home) => home.id === id);
  const due = held.filter((item) => daysFrom(today, item.dueOn) <= 60);
  const late = due.filter((item) => daysFrom(today, item.dueOn) < 0).length;
  const missing = homes.filter((home) => !held.some((item) => item.homeId === home.id));
  return { sub: "Know before one runs out.", body: !work ? <Loading /> : !homes.length ? <Empty>Add your homes first, then the certificates for each.</Empty> : <>
    <section className="lead one h"><div><h2>{late ? `${late} ${late === 1 ? "is" : "are"} late${due.length > late ? `, and ${due.length - late} run${due.length - late === 1 ? "s" : ""} out in the next two months` : ""}.` : due.length ? `${due.length} run${due.length === 1 ? "s" : ""} out in the next two months.` : held.length ? "Every certificate you’ve added is up to date." : "Add each home’s certificates."}</h2>
      <p className="sub">Gas is checked every year and electrics at least every 5 years. We remind you 60, 30 and 7 days before.</p></div></section>
    <div className="cols two"><div className="stack"><section><Heading title="Needs a check" note={due.length || ""} />{due.length ? <div className="card list">{due.map((item) => <Row key={item.homeId + item.kind} title={CERTIFICATE_NAMES[item.kind]} open={() => show({ window: "certificate", id: item.homeId, kind: item.kind })} end={<Status tag={dueTag(item.dueOn, today)} />}>
      <span className="s">{named(item.homeId)?.reference}, {named(item.homeId)?.building}</span></Row>)}</div> : <Empty>Nothing for two months.</Empty>}</section>
      {missing.length ? <section><Heading title="Nothing added yet" note={missing.length} /><div className="card list">{missing.slice(0, 8).map((home) => <Row key={home.id} title={home.reference} open={() => show({ window: "home", id: home.id })} end={can(me.role, "certificates") ? <Btn onClick={() => show({ window: "certificate-new", id: home.id, kind: "gas" })}>Add gas safety</Btn> : null}><span className="s">{home.building}</span></Row>)}
        {missing.length > 8 ? <p className="r short s">And {missing.length - 8} more, in Homes.</p> : null}</div></section> : null}</div>
      <aside className="card"><h3>Your {count(homes.length)}</h3>{(["gas", "electrics"] as const).map((kind) => {
        const some = held.filter((item) => item.kind === kind);
        const sort = some.filter((item) => daysFrom(today, item.dueOn) <= 60).length;
        return <div className="gap" key={kind}><p className="t">{CERTIFICATE_NAMES[kind]}</p><p className="s">{some.length - sort} up to date, {sort} to sort, {homes.length - some.length} not added</p></div>;
      })}<p className="s gap">When you add a new one, the residents get their copy.</p></aside></div></> };
}

export function packsPage(desk: Desk): Page {
  const { account: { homes, me }, work, show } = desk;
  return { sub: "Write it once. Every new resident gets it.", body: !work ? <Loading /> : !homes.length ? <Empty>Add your homes first.</Empty> : <>
    <div className="grid3">{buildings(homes).map((building) => {
      const pack = work.packs[building];
      return <article className="card" key={building}><p className="s">{count(homes.filter((home) => home.building === building).length)}</p><h3>{building}</h3>
        {pack ? <ul className="k">{pack.sections.map((part, index) => <li key={index}>{part.title}</li>)}</ul> : <p className="s">Nothing written yet. Residents have to ask you.</p>}
        <div className="ft">{can(me.role, "packs") ? <Btn onClick={() => show({ window: "pack", building })}>{pack ? "Change" : "Write it"}</Btn> : null}{pack ? <Btn onClick={() => show({ window: "pack-seen", building })}>See it as the resident</Btn> : null}</div></article>;
    })}</div><p className="s foot">Only residents who have said yes can open it.</p></> };
}

/** Opens the payment service's page for a card, or tries what is owed on the one they have. */
function usePaying({ billing, load, say }: Desk) {
  const command = useCommand();
  return {
    ...command,
    card: () => command.run(async () => {
      const { url } = await pressBilling("card");
      if (!url?.startsWith("https://")) throw new Error("The payment page didn’t open. Try again.");
      window.location.assign(url);
    }),
    pay: () => command.run(async () => {
      const { paid } = await pressBilling("pay");
      // A payment opens the homes at once.
      await load();
      if (!paid) throw new Error(`${billing?.card ? `${billing.card.brand} ending ${billing.card.last4}` : "The card"} was turned down. Try another card, or ask your bank.`);
      say("Paid. Thank you.");
    }),
  };
}
function Owed({ desk }: { desk: Desk }) {
  const paying = usePaying(desk);
  const due = owed(desk.billing, desk.account.today);
  if (!due) return null;
  return <div className="nx"><div className="hd"><span>Your next step</span></div><div className="mid"><div><h3>{due.title}</h3><Status tag={["re", due.detail]} /></div></div>
    <Btn main disabled={paying.busy} onClick={desk.billing?.card ? paying.pay : paying.card}>{paying.busy ? "One moment…" : due.button}</Btn><p className="s alt">{due.until}</p><Problem words={paying.problem} /></div>;
}

export function billingPage(desk: Desk): Page {
  return { sub: "One bill for every home that said yes.", body: <BillingBody desk={desk} /> };
}
function BillingBody({ desk }: { desk: Desk }) {
  const { account: { homes, today }, billing } = desk;
  const paying = usePaying(desk);
  const next = billing?.next;
  if (!billing || !next) {
    const yes = homes.filter(said).length;
    return <>
      <section className="lead one"><div><h2>Payments haven’t opened yet.</h2><p className="sub">We’ll tell you the price and the day it starts before anything is taken. You’ll pay only for homes that have said yes.</p></div></section>
      <div className="cols"><section><Heading title="What you’d pay for today" /><div className="card list"><div className="r"><span className="g t">Homes that have said yes</span><span className="t">{yes}</span></div></div></section>
        <section><Heading title="How you pay" /><Empty>We’ll ask for a card when payments open.</Empty></section><section><Heading title="Invoices" /><Empty>None yet.</Empty></section></div></>;
  }
  const total = formatMoney(next.totalMinor, "GBP");
  return <>
    <section className={billing.failed ? "lead" : "lead one"}><div><p className="over">Next bill, {formatDay(next.on, today)}</p><h2>{next.homes ? `${total} for ${count(next.homes)}.` : "Nothing to pay yet."}</h2><p className="sub">You pay only for homes that have said yes. The rest of the month they say yes in is free.</p></div>
      {billing.failed ? <Owed desk={desk} /> : null}</section>
    <div className="cols">
      <section><Heading title="How it adds up" /><div className="card list">{next.lines.map((line, index) => <div className="r" key={index}><span className="g">{index ? "Next " : next.lines.length > 1 ? "First " : ""}{count(line.homes)}</span><span>{formatMoney(line.eachMinor, "GBP")} each</span></div>)}
        <div className="r"><span className="g t">A month</span><span className="t">{total}</span></div></div></section>
      <section><Heading title="How you pay" /><div className="card list"><div className="r"><div className="g"><p className="t">{billing.card ? `${billing.card.brand} ending ${billing.card.last4}` : "No card yet"}</p><p className="s">{billing.card ? "Taken on the 1st of each month" : `Add one before ${formatDay(next.on, today)}`}</p></div>
        <Btn main={!billing.card && !billing.failed} disabled={paying.busy} onClick={paying.card}>{billing.card ? "Change" : "Add a card"}</Btn></div></div><Problem words={paying.problem} /></section>
      <section><Heading title="Invoices" />{billing.bills.length ? <div className="card list">{billing.bills.map((bill) => <div className="r" key={bill.id}><div className="g"><p className="t">{monthOf(bill.month)}</p><p className="s">{count(bill.homes)}, {formatMoney(bill.totalMinor, "GBP")}</p></div>
        {bill.state === "failed" ? <Status tag={["re", "Not paid"]} /> : bill.state === "taking" ? <Status tag={["", "Being taken"]} /> : null}{bill.url ? <a className="btn" href={bill.url} target="_blank" rel="noopener noreferrer" aria-label={`Open the invoice for ${monthOf(bill.month)}`}>Open</a> : null}</div>)}</div> : <Empty>None yet.</Empty>}</section>
    </div></>;
}

export function teamPage(desk: Desk): Page {
  const { account: { team, teamInvites, operator, me }, show, save, say } = desk;
  const owner = me.role === "owner";
  return { sub: `Who can do what at ${operator.name}.`, action: owner ? <Btn onClick={() => show({ window: "person" })}><Icon name="plus" />Add someone</Btn> : null, body: <>
    <div className="grid3">{team.map((member, index) => <article className="card" key={member.id}><div className="person"><Initials name={member.name} index={index} /><div><h3>{member.name}</h3><p className="s">{ROLE_NAMES[member.role]}</p></div></div><p>{ROLE_WORDS[member.role]}</p>
      {owner || member.id === me.id ? <div className="ft"><Btn aria-label={`Change ${member.name}`} onClick={() => show({ window: "member", id: member.id })}>{owner ? "Change" : "Leave"}</Btn></div> : null}</article>)}
      {teamInvites.map((invite) => <article className="card" key={invite.id}><div><h3>{invite.email}</h3><Status tag={["am", "Invited"]} /></div><p>{ROLE_WORDS[invite.role]}</p>
        <div className="ft"><Btn onClick={() => { void save("withdraw_operator_staff_invite", { p_invite_id: invite.id }, "Invitation cancelled.").catch((error: Error) => say(error.message)); }}>Cancel the invitation</Btn></div></article>)}</div>
    <p className="s foot">Nobody on your team can open a commune, whatever their role.</p></> };
}

export function seePage({ account: { operator }, show }: Desk): Page {
  return { sub: "You pay. They live there.", body: <><div className="grid3">
    <div className="card"><h3>You can see</h3><ul className="k"><li>Your homes, by your own reference</li><li>Which have said yes, and who lives there</li><li>What you pay</li><li>Certificates, notices and home packs you add</li></ul><p className="s">The residents keep their own names up to date. They know you can see them.</p></div>
    <div className="card"><h3>Only if they send it</h3><ul className="k"><li>A repair: what’s wrong, a photo, and which home</li><li>Their answer to a visit</li></ul><p className="s">You see which home it’s from, not which person.</p></div>
    <div className="card"><h3>You can never see</h3><ul className="k no"><li>Bills, balances and payments</li><li>Chores, notes and messages</li><li>How often anyone uses Commune</li><li>Who has read a notice, or why an invitation was turned down</li></ul></div></div>
    <p className="foot"><Link2 onClick={() => show({ window: "seen", title: "What the resident sees", body: <InvitePreview operator={operator.name} /> })}>See what residents are told before they say yes</Link2></p></> };
}
