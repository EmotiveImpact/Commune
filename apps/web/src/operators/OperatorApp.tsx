import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { cx } from "../ui/cx";
import { usePageTitle } from "../shell/pageTitle";
import { useApp } from "../state";
import { callOperator, loadMyInvites, loadOperatorAccount, loadOperatorBilling, loadOperatorWork, type MyInvites, type OperatorAccount, type OperatorBilling, type OperatorWork } from "../live/operators";
import { agoWords, can, daysFrom, logLine, ROLE_WORDS } from "./logic";
import { Actions, Btn, Icon, Initials, Link2, Problem, useCommand, words, type IconName } from "./parts";
import { billingPage, certificatesPage, HomePage, homesPage, isFilter, noticesPage, packsPage, repairsPage, seePage, teamPage, visitsPage, type Filter } from "./pages";
import { OperatorSignUp } from "./SignUp";
import { forgetHomeInvites } from "../ui/HomeInvite";
import { Windows, type Desk, type Shown } from "./windows";
import "./operators.css";

// The operator's account at /operators: for landlords and letting agents who
// pay for Commune in the homes they look after. It shares the sign-in with the
// app and nothing else, and it never loads a commune.

const TABS = ["home", "homes", "repairs", "visits", "notices", "certificates", "packs", "billing", "team", "see"] as const;
type Tab = (typeof TABS)[number];
const NAMES: Record<Tab, string> = { home: "Home", homes: "Homes", repairs: "Repairs", visits: "Visits", notices: "Notices", certificates: "Certificates", packs: "Home packs", billing: "Billing", team: "Team", see: "What you can see" };
const pathOf = (tab: Tab) => tab === "home" ? "/operators" : `/operators/${tab}`;

/** The pages a role has any use for. Billing sees no repairs, visits or home packs, and only money roles see bills. */
function tabsFor(role: OperatorAccount["me"]["role"]): Tab[] {
  return TABS.filter((tab) => tab === "billing" ? can(role, "billing") : role !== "billing" || ["home", "homes", "team", "see"].includes(tab));
}

export function OperatorApp() {
  const [account, setAccount] = useState<OperatorAccount | null | undefined>(undefined);
  const [work, setWork] = useState<OperatorWork | null>(null);
  const [billing, setBilling] = useState<OperatorBilling | null>(null);
  const [invites, setInvites] = useState<MyInvites | null>(null);
  const [problem, setProblem] = useState("");
  const { dark } = useApp();
  const load = useCallback(async () => {
    try {
      const next = await loadOperatorAccount();
      const [jobs, money, mine] = await Promise.all([
        next && next.me.role !== "billing" ? loadOperatorWork() : null,
        next && can(next.me.role, "billing") ? loadOperatorBilling() : null,
        next ? null : loadMyInvites(),
      ]);
      setWork(jobs);
      setBilling(money);
      setInvites(mine);
      setAccount(next);
      setProblem("");
    } catch (error) {
      setProblem(words(error));
      throw error;
    }
  }, []);
  useEffect(() => { void load().catch(() => {}); }, [load]);
  // Somebody else on the team, or a home, may have changed something meanwhile.
  useEffect(() => {
    let last = Date.now();
    const back = () => { if (document.visibilityState === "visible" && Date.now() - last > 30_000) { last = Date.now(); void load().catch(() => {}); } };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [load]);
  return (
    <div className={cx("op", dark && "is-dark")}>
      {account === undefined ? <main className="plain" aria-busy={!problem}>{problem ? <><h1>That didn’t load.</h1><p>{problem}</p><Actions><Btn main onClick={() => { setProblem(""); void load().catch(() => {}); }}>Try again</Btn></Actions></> : <p role="status">Loading your account…</p>}</main>
        : account === null ? invites?.teams.length ? <JoinTeam invites={invites} done={load} /> : <OperatorSignUp done={load} />
          : account.operator.status === "closed" ? <main className="plain"><p className="wm">commune.</p><h1>{account.operator.name}’s account is closed.</h1>{account.operator.note ? <p>{account.operator.note}</p> : null}<p>The homes you paid for keep everything in their communes. Write to support@ourcommune.io if you think this is wrong.</p><Actions><Link className="btn p" href="/">Back to Commune</Link></Actions></main>
            : account.operator.status === "refused" ? account.me.role === "owner" ? <OperatorSignUp note={account.operator.note} name={account.operator.name} kind={account.operator.kind} done={load} />
              : <main className="plain"><h1>We couldn’t check {account.operator.name} yet.</h1><p>An owner needs to send the details again.</p></main>
              : <Account account={account} work={work} billing={billing} load={load} />}
    </div>
  );
}

function JoinTeam({ invites, done }: { invites: MyInvites; done: () => Promise<unknown> }) {
  const command = useCommand();
  const invite = invites.teams[0];
  usePageTitle("Join a team");
  const answer = (accept: boolean) => command.run(async () => { await callOperator("answer_operator_staff_invite", { p_invite_id: invite.id, p_accept: accept }); forgetHomeInvites(); await done(); });
  return (
    <main className="plain"><p className="wm">commune.</p><h1>Join {invite.operator}’s team?</h1><p>You’d look after: {ROLE_WORDS[invite.role].charAt(0).toLowerCase() + ROLE_WORDS[invite.role].slice(1)}.</p>
      <p className="s gap">While you’re on the team you can’t be a member of a commune that {invite.operator} pays for.</p>
      <Problem words={command.problem} /><Actions><Btn disabled={command.busy} onClick={() => answer(false)}>No thanks</Btn><Btn main disabled={command.busy} onClick={() => answer(true)}>Join the team</Btn></Actions></main>
  );
}

function Account({ account, work, billing, load }: { account: OperatorAccount; work: OperatorWork | null; billing: OperatorBilling | null; load: () => Promise<void> }) {
  const { signOut } = useApp();
  const [path, go] = useLocation();
  const search = new URLSearchParams(useSearch());
  const [shown, show] = useState<Shown | null>(null);
  const [line, setLine] = useState("");
  const [bell, setBell] = useState(false);
  const [more, setMore] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const finder = useRef<HTMLInputElement>(null);
  const tabs = tabsFor(account.me.role);
  const asked = path.split("/")[2] ?? "home";
  const tab: Tab = tabs.find((item) => item === asked) ?? "home";
  const text = search.get("find") ?? "";
  const filter: Filter = isFilter(search.get("show")) ? search.get("show") as Filter : "all";
  usePageTitle(NAMES[tab], account.operator.name);

  const say = useCallback((sentence: string) => setLine(sentence), []);
  useEffect(() => {
    if (!line) return;
    const timer = setTimeout(() => setLine(""), 6000);
    return () => clearTimeout(timer);
  }, [line]);
  // A new page starts at its top, with its name read out.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    window.scrollTo?.(0, 0);
    title.current?.focus({ preventScroll: true });
  }, [tab]);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setBell(false); setMore(false); }
      if (event.key === "k" && (event.metaKey || event.ctrlKey) && !document.querySelector("dialog[open]")) { event.preventDefault(); finder.current?.focus(); }
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, []);

  // Back from the payment service's page. Its word reaches us a moment after they do.
  const added = tab === "billing" && search.get("card") === "added";
  useEffect(() => {
    if (!added) return;
    setLine("Thank you. Your card is saved.");
    go("/operators/billing", { replace: true });
    for (const wait of [2_000, 6_000]) setTimeout(() => { void load().catch(() => {}); }, wait);
  }, [added, go, load]);

  const desk: Desk = {
    account, work, billing, show, say, load,
    save: async (name, args, done) => {
      const value = await callOperator(name, args);
      // Saved, whether or not the page can be read again straight away.
      await load().catch(() => {});
      if (done) setLine(done);
      return value;
    },
  };
  const find = (value: string, next: Filter = "all") => {
    const query = new URLSearchParams({ ...(value ? { find: value } : {}), ...(next !== "all" ? { show: next } : {}) }).toString();
    go(`/operators/homes${query ? `?${query}` : ""}`, { replace: tab === "homes" });
  };
  const page = tab === "homes" ? homesPage(desk, { text, clear: () => find("", filter) }, filter, (next) => find(text, next))
    : tab === "repairs" ? repairsPage(desk) : tab === "visits" ? visitsPage(desk) : tab === "notices" ? noticesPage(desk) : tab === "certificates" ? certificatesPage(desk)
      : tab === "packs" ? packsPage(desk) : tab === "billing" ? billingPage(desk) : tab === "team" ? teamPage(desk) : tab === "see" ? seePage(desk)
        : { sub: "What needs you next.", body: <HomePage desk={desk} go={go} /> };
  const waiting: Partial<Record<Tab, number>> = {
    repairs: work?.repairs.filter((repair) => repair.status === "new").length, visits: work?.visits.filter((visit) => visit.status === "other").length,
    billing: billing?.failed ? 1 : 0,
    certificates: work?.certificates.filter((item) => daysFrom(account.today, item.dueOn) <= 60).length,
  };
  const fresh = account.log.some((entry) => entry.new);
  const openBell = () => {
    setBell((open) => !open);
    if (fresh && !bell) void callOperator("mark_operator_seen").catch(() => {});
  };
  const closeBell = () => { setBell(false); if (fresh) void load().catch(() => {}); };
  // On a phone the first few sit along the bottom and the rest under More.
  const near = tabs.slice(0, tabs.length > 5 ? 4 : 5);
  const rest = tabs.slice(near.length);
  const link = (item: Tab) => <><Icon name={item as IconName} />{NAMES[item]}{waiting[item] ? <b aria-label={`${waiting[item]} waiting`}>{waiting[item]}</b> : null}</>;
  return (
    <>
      <aside className="side"><p className="wm">commune.<small>Operators</small></p>
        <nav aria-label="Main">{tabs.map((item) => <Link key={item} href={pathOf(item)} className={cx((item === "repairs" || item === "billing") && "rule")} aria-current={item === tab ? "page" : undefined} onClick={() => setBell(false)}>{link(item)}</Link>)}</nav>
        <div className="who"><Initials name={account.me.name} index={0} /><span>{account.me.name}<small>{account.operator.name}</small></span></div>
        <p className="out"><Link className="lk" href="/">Your own commune</Link><Link2 onClick={() => { void signOut(); }}>Sign out</Link2></p></aside>
      <header className={cx("top", tab === "homes" && "has-find")}><div><h1 ref={title} tabIndex={-1}>{NAMES[tab]}</h1><p>{page.sub}</p></div>
        <label className="find"><Icon name="find" /><input ref={finder} type="text" placeholder="Find a home" aria-label="Find a home" autoComplete="off" value={tab === "homes" ? text : ""} onChange={(event) => find(event.target.value)} /><kbd aria-hidden="true">⌘ K</kbd></label>
        {"action" in page ? page.action : null}
        <button type="button" className="btn ic" aria-label="Notifications" aria-expanded={bell} onClick={bell ? closeBell : openBell}><Icon name="bell" />{fresh && !bell ? <i className="dot" /> : null}</button>
        {bell ? <><button type="button" className="veil" tabIndex={-1} aria-hidden="true" onClick={closeBell} /><div className="pop" role="region" aria-label="Notifications">{account.log.length ? account.log.map((entry, index) => <div className="r" key={index}><span className="g">{logLine(entry).replace(/(\w)-(\w)/g, "$1\u2011$2")}</span><span className="s">{agoWords(entry.at, account.today)}</span></div>) : <p className="emp">Nothing yet.</p>}</div></> : null}
      </header>
      <main>{page.body}</main>
      <nav className="tabs" aria-label="Pages">{near.map((item) => <Link key={item} href={pathOf(item)} aria-current={item === tab ? "page" : undefined} onClick={() => setMore(false)}>{NAMES[item]}{waiting[item] ? <i className="dot"><span className="sr-only">, {waiting[item]} waiting</span></i> : null}</Link>)}
        {rest.length ? <button type="button" aria-expanded={more} aria-current={rest.includes(tab) ? "page" : undefined} onClick={() => setMore((open) => !open)}>More{rest.some((item) => waiting[item]) ? <i className="dot" /> : null}</button> : null}</nav>
      {more ? <><button type="button" className="veil" tabIndex={-1} aria-hidden="true" onClick={() => setMore(false)} /><div className="more">{rest.map((item) => <Link key={item} href={pathOf(item)} onClick={() => setMore(false)}>{link(item)}</Link>)}
        <Link href="/">Your own commune</Link><button type="button" onClick={() => { void signOut(); }}>Sign out</button></div></> : null}
      {shown ? <Windows key={JSON.stringify([shown.window, "id" in shown ? shown.id : ""])} shown={shown} desk={desk} /> : null}
      <div role="status">{line ? <p className="toast">{line}</p> : null}</div>
    </>
  );
}
