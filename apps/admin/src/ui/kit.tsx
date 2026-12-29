import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { changed } from "../data/source";

const ICONS = {
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z", work: "M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v12h-4z", map: "M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14", trends: "M4 19V5M4 19h16M7 15l4-5 3 3 5-7",
  landlords: "M4 21V5l8-2v18M12 8h8v13M2 21h20M7 8h2M7 12h2M7 16h2M15 12h2M15 16h2", people: "M9 11a3 3 0 100-6 3 3 0 000 6zM3 20c0-4 3-6 6-6s6 2 6 6M16 5a3 3 0 010 6M18 14c2 1 3 3 3 6",
  money: "M3 6h18v12H3zM3 10h18M7 15h3", local: "M12 21c5-5 7-8 7-11a7 7 0 10-14 0c0 3 2 6 7 11zM12 12a2 2 0 100-4 2 2 0 000 4z", systems: "M3 13h4l2-6 4 11 2-5h6",
  switches: "M8 7h12M4 7h1M4 17h8M19 17h1M8 7a2 2 0 10-3 0 2 2 0 003 0M18 17a2 2 0 10-4 0 2 2 0 004 0", team: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-5 4-7 8-7s8 2 8 7",
  search: "M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4", close: "M6 6l12 12M18 6L6 18", left: "M14 6l-6 6 6 6", right: "M10 6l6 6-6 6", play: "M8 5l11 7-11 7z", pause: "M8 5v14M16 5v14", plus: "M12 5v14M5 12h14", minus: "M5 12h14",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01", menu: "M4 7h16M4 12h16M4 17h16", up: "M5 15l7-7 7 7", down: "M5 9l7 7 7-7", file: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6", out: "M14 4h5v16h-5M4 12h10M10 8l4 4-4 4",
};
export type IconName = keyof typeof ICONS;
export const Icon = ({ name }: { name: IconName }) => <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>;

export function Avatar({ name, small, here }: { name: string; small?: boolean; here?: boolean }) {
  return <span className={`av t${name.length % 4 + 1}${small ? " sm" : ""}${here ? " on" : ""}`} title={name} aria-hidden="true">{name.split(/\s+/).map((word) => word[0]).join("").slice(0, 2)}</span>;
}
export type Tone = "" | "ok" | "am" | "re";
export const State = ({ tone = "", children }: { tone?: Tone; children: ReactNode }) => <span className={`st ${tone}`}>{children}</span>;

type ButtonProps = { children: ReactNode; onClick?: () => void; main?: boolean; small?: boolean; far?: boolean; danger?: boolean; disabled?: boolean; label?: string; submit?: boolean };
export function Button({ children, onClick, main, small, far, danger, disabled, label, submit }: ButtonProps) {
  return <button type={submit ? "submit" : "button"} className={`btn${main ? " p" : ""}${small ? " xs" : ""}${far ? " far" : ""}${danger ? (main ? " dg" : " d") : ""}`} disabled={disabled} aria-label={label} onClick={onClick}>{children}</button>;
}
export const Link = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button type="button" className="lk" onClick={onClick}>{children}</button>;

export function Section({ title, count, side, children, className = "" }: { title: string; count?: ReactNode; side?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`part ${className}`}><div className="sec"><h2>{title}</h2>{count !== undefined && count !== "" && <span className="n">{count}</span>}{side && <span className="side-act">{side}</span>}</div>{children}</section>;
}
export const List = ({ children, empty }: { children: ReactNode; empty?: ReactNode }) => {
  const none = Array.isArray(children) ? children.flat().filter(Boolean).length === 0 : !children;
  return <ul className="card list">{none ? <li className="emp">{empty ?? "Nothing here."}</li> : children}</ul>;
};
export function Row({ title, small, before, after, onOpen, short }: { title: ReactNode; small?: ReactNode; before?: ReactNode; after?: ReactNode; onOpen?: () => void; short?: boolean }) {
  const inside = <><span className="t">{title}</span>{small && <span className="s">{small}</span>}</>;
  return <li className={`r${short ? " sm" : ""}`}>{before}{onOpen ? <button type="button" className="g" onClick={onOpen}>{inside}</button> : <div className="g">{inside}</div>}{after}</li>;
}
export const Facts = ({ of }: { of: [ReactNode, ReactNode][] }) => <ul className="kv">{of.map(([name, value], index) => <li key={index}><span>{name}</span><b>{value}</b></li>)}</ul>;
export const Meter = ({ part, wide }: { part: number; wide?: boolean }) => <span className={`mb1${wide ? " w" : ""}`}><i style={{ width: `${Math.max(0, Math.min(100, part * 100))}%` }} /></span>;

export function Choices<T extends string>({ of, value, onPick, label, round }: { of: [T, ReactNode, ReactNode?][]; value: T; onPick: (value: T) => void; label: string; round?: boolean }) {
  return <div className={round ? "seg" : "chips"} role="group" aria-label={label}>{of.map(([id, name, count]) => <button type="button" key={id} aria-pressed={value === id} onClick={() => onPick(id)}>{name}{count ? <span className="cn"> {count}</span> : null}</button>)}</div>;
}
export function Search({ value, onChange, label, big, focus }: { value: string; onChange: (value: string) => void; label: string; big?: boolean; focus?: boolean }) {
  return <label className={`find ${big ? "bigf" : "in"}`}><Icon name="search" /><input value={value} autoFocus={focus} autoComplete="off" placeholder={label} aria-label={label} onChange={(event) => onChange(event.target.value)} /></label>;
}

/** A page's first look, before its numbers arrive, and what it says when they don't. */
export function Waiting({ error, again }: { error?: Error; again?: () => void }) {
  if (error) return <div className="card emp" role="alert"><p>{error.message}</p>{again && <p className="mt1"><Button onClick={again}>Try again</Button></p>}</div>;
  return <div className="card emp" role="status">Getting this…</div>;
}

// ---- a line at the foot of the page saying what just happened
let said: { text: string; undo?: () => void } | null = null, timer = 0;
const hearing = new Set<() => void>();
const speak = (next: typeof said) => { said = next; for (const listener of hearing) listener(); };
export function say(text: string, undo?: () => void) { clearTimeout(timer); speak({ text, undo }); timer = window.setTimeout(() => speak(null), undo ? 7000 : 3600); }
export function Said() {
  const now = useSyncExternalStore((listener) => { hearing.add(listener); return () => { hearing.delete(listener); }; }, () => said);
  return <div role="status">{now && <div className="toast">{now.text}{now.undo && <button type="button" onClick={() => { now.undo!(); speak(null); }}>Undo</button>}</div>}</div>;
}

/** Runs something that changes Commune, once at a time, and says what went wrong in the database's own words. */
export function useDoing() {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const run = async (what: () => Promise<unknown>, done?: string, after?: () => void) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await what(); if (done) say(done); changed(); after?.(); } catch (problem) { setError((problem as Error).message); }
    setBusy(false);
  };
  return { busy, error, setError, run };
}
export const Wrong = ({ children }: { children: string }) => <p className="err" role="alert">{children}</p>;

/** Windows float over the page. */
export function Window({ title, small, wide, onClose, children }: { title: ReactNode; small?: ReactNode; wide?: boolean; onClose: () => void; children: ReactNode }) {
  const at = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const dialog = at.current!; if (!dialog.open) dialog.showModal(); dialog.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true }); return () => dialog.close(); }, []);
  return (
    <dialog ref={at} className={wide ? "w" : ""} aria-labelledby={id} onCancel={(event) => { event.preventDefault(); onClose(); }} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="win"><header><h2 id={id} tabIndex={-1}>{title}</h2><button type="button" className="cl" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header>{small && <p className="s">{small}</p>}{children}</div>
    </dialog>
  );
}
/** A plain "are you sure", with a reason when one is needed. */
export function Sure({ title, small, button, ask, hint, needed = true, danger, start = "", onClose, onYes, done }: { title: string; small: ReactNode; button: string; ask?: string; hint?: string; needed?: boolean; danger?: boolean; start?: string; onClose: () => void; onYes: (why: string) => Promise<unknown>; done: string }) {
  const [why, setWhy] = useState(start), { busy, error, setError, run } = useDoing();
  const send = (event: FormEvent) => { event.preventDefault(); if (ask && needed && !why.trim()) { setError("Write something first."); return; } void run(() => onYes(why.trim()), done, onClose); };
  return (
    <Window title={title} small={small} onClose={onClose}>
      <form onSubmit={send}>
        {ask && <label className="f">{ask}<textarea value={why} maxLength={500} placeholder={hint} onChange={(event) => setWhy(event.target.value)} /></label>}
        {error && <Wrong>{error}</Wrong>}
        <div className="act"><Button onClick={onClose}>Cancel</Button><Button main submit danger={danger} disabled={busy}>{button}</Button></div>
      </form>
    </Window>
  );
}
