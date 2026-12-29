import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent } from "react";
import { Router } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { open } from "./data/figures";
import { PAGES, ROLES, sees, type Page } from "./data/roles";
import { call, SAMPLE, signIn, signOut, useCall } from "./data/source";
import type { Me, Role } from "./data/types";
import { Landlords } from "./pages/Landlords";
import { Home } from "./pages/Home";
import { Local } from "./pages/Local";
import { MapPage } from "./pages/MapPage";
import { MoneyPage } from "./pages/Money";
import { People } from "./pages/People";
import { Switches } from "./pages/Switches";
import { Systems } from "./pages/Systems";
import { TeamPage } from "./pages/Team";
import { Trends } from "./pages/Trends";
import { WorkPage } from "./pages/Work";
import { SessionContext, useBoard, useSession, type Session, type Showing } from "./session";
import { Avatar, Button, Icon, Said, Waiting, Wrong, useDoing } from "./ui/kit";
import { Palette } from "./ui/Palette";
import { Windows } from "./ui/windows";

const SampleStrip = lazy(() => import("./ui/SampleStrip"));
const SCREENS: Record<Page, (props: { place: string | null }) => React.ReactNode> = { home: Home, work: WorkPage, map: MapPage, trends: Trends, landlords: Landlords, people: People, money: MoneyPage, local: Local, systems: Systems, switches: Switches, team: TeamPage };

export function App() {
  return <Router hook={useHashLocation}><Door /><Said /></Router>;
}

function Door() {
  const me = useCall<Me | null>("admin_me");
  if (me.data?.role) return <Inside me={me.data as Me & { role: Role }} />;
  if (me.data === undefined && !me.error) return <main className="door"><Waiting /></main>;
  if (me.error && me.error.status !== 401) return <main className="door"><Waiting error={me.error} again={me.again} /></main>;
  if (me.data?.invitedAs) return <Join me={me.data} />;
  return <SignIn unknown={!me.error} />;
}

function SignIn({ unknown }: { unknown: boolean }) {
  const [email, setEmail] = useState(""), [password, setPassword] = useState(""), { busy, error, run } = useDoing();
  if (unknown) return <main className="door"><div className="card"><p className="wm dk">commune.</p><h1>This is for Commune’s own team</h1><p className="s">Your account isn’t on it. An owner can invite the email you signed in with.</p><div className="act"><Button main onClick={() => void run(signOut)}>Sign out</Button></div></div></main>;
  return (
    <main className="door"><form className="card" onSubmit={(event: FormEvent) => { event.preventDefault(); void run(() => signIn(email, password)); }}>
      <p className="wm dk">commune.</p><h1>Sign in to admin</h1>
      <label className="f">Email<input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
      <label className="f">Password<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      {error && <Wrong>{error}</Wrong>}<div className="act"><Button main submit disabled={busy}>Sign in</Button></div>
    </form></main>
  );
}
function Join({ me }: { me: Me }) {
  const { busy, error, run } = useDoing(), role = ROLES[me.invitedAs!];
  return <main className="door"><div className="card"><p className="wm dk">commune.</p><h1>Join Commune’s team</h1><p>You’ve been invited as <b>{role.name}</b>. {role.what}.</p><p className="s">Everything you change is written down with your name.</p>{error && <Wrong>{error}</Wrong>}<div className="act"><Button main disabled={busy} onClick={() => void run(() => call("join_admin_team"))}>Join the team</Button></div></div></main>;
}

function Inside({ me }: { me: Me & { role: Role } }) {
  const [path, setPath] = useHashLocation(), [showing, setShowing] = useState<Showing>(null), [finding, setFinding] = useState(false), [menu, setMenu] = useState(false);
  // A window belongs to the page it was opened on.
  useEffect(() => setShowing(null), [path]);
  const [, first = "", rest] = path.split("/"), wanted = (first || "home") as Page, page = PAGES[wanted] && sees(me.role, wanted) ? wanted : "home", place = rest ? decodeURIComponent(rest) : null;
  const session = useMemo<Session>(() => ({
    me, show: setShowing,
    go: (next, at) => { setShowing(null); setMenu(false); setFinding(false); setPath(`/${next === "home" ? "" : next}${at ? `/${encodeURIComponent(at)}` : ""}`); if (next !== "map") scrollTo(0, 0); },
  }), [me, setPath]);
  useEffect(() => { document.title = `${PAGES[page].name}, Commune admin`; document.body.className = `${SAMPLE ? "sample" : ""} on-${page}`; }, [page]);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const typing = (event.target as HTMLElement).closest?.("input,select,textarea,dialog");
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setFinding((value) => !value); } else if (event.key === "/" && !typing) { event.preventDefault(); setFinding(true); }
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);
  const Screen = SCREENS[page];
  return (
    <SessionContext.Provider value={session}>
      {SAMPLE && <Suspense><SampleStrip role={me.role} /></Suspense>}
      <div className="mob"><button type="button" className="mb" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="menu" /></button><span className="wm">commune.</span><button type="button" className="mb" aria-label="Search" onClick={() => setFinding(true)}><Icon name="search" /></button></div>
      {menu && <button type="button" className="shade" aria-label="Close the menu" onClick={() => setMenu(false)} />}
      <Side page={page} open={menu} />
      <Screen key={`${page} ${me.role}`} place={place} />
      {finding && <Palette onClose={() => setFinding(false)} />}
      {showing && <Windows key={`${showing.kind} ${showing.id}`} showing={showing} />}
    </SessionContext.Provider>
  );
}

function Side({ page: now, open: shown }: { page: Page; open: boolean }) {
  const { me, go } = useSession();
  const { data: board } = useBoard(), waiting = open(board), counts: Partial<Record<Page, number>> = { work: waiting.length, landlords: waiting.filter((item) => item.kind === "landlord").length, money: waiting.filter((item) => item.kind === "payment").length };
  return (
    <aside className={`side${shown ? " open" : ""}`}>
      <div className="wm"><span>commune.</span><small>Admin</small></div>
      <nav aria-label="Admin">{(Object.keys(PAGES) as Page[]).filter((item) => sees(me.role, item)).map((item) => [
        PAGES[item].rule && <hr key={`${item}-rule`} />,
        <a key={item} href={`#/${item === "home" ? "" : item}`} title={PAGES[item].name} aria-current={now === item ? "page" : undefined} onClick={(event) => { event.preventDefault(); go(item); }}><Icon name={PAGES[item].icon} /><span>{PAGES[item].name}</span>{counts[item] ? <b>{counts[item]}</b> : null}</a>,
      ])}</nav>
      <div className="who"><Avatar name={me.name} /><div className="g">{me.name}<small>{ROLES[me.role].name}</small></div>{!SAMPLE && <button type="button" className="mb" aria-label="Sign out" title="Sign out" onClick={() => void signOut()}><Icon name="out" /></button>}</div>
    </aside>
  );
}
