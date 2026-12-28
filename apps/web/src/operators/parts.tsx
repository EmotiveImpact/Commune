import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { cx } from "../ui/cx";
import { openHomeFile } from "../live/operators";
import type { Tag as TagValue } from "./logic";

// The pieces the operator's screens are made of, after the approved mock
// (28 December 2026): cards on a warm page, floating windows, buttons on the
// right with one filled green, and red only for something late.

const PATHS = {
  home: "M3 11l9-7 9 7v9H3zM9 20v-6h6v6", homes: "M4 21V5l8-2v18M12 8h8v13M2 21h20M7 8h2M7 12h2M7 16h2M15 12h2M15 16h2",
  repairs: "M14.5 6.5a4 4 0 005 5L11 20a2.5 2.5 0 01-4-4zM14.5 6.5L17 4a5 5 0 013 3l-2.5 2.5", visits: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  notices: "M4 10v4l12 5V5zM16 9a3 3 0 010 6M7 15l1 5h3", certificates: "M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4", packs: "M5 4h11l3 3v13H5zM9 9h6M9 13h6M9 17h3",
  billing: "M3 6h18v12H3zM3 10h18M7 15h3", team: "M9 11a3 3 0 100-6 3 3 0 000 6zM3 20c0-4 3-6 6-6s6 2 6 6M16 5a3 3 0 010 6M18 14c2 1 3 3 3 6",
  see: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z", bell: "M6 16V11a6 6 0 0112 0v5l2 2H4zM10 21h4", find: "M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4",
  plus: "M12 5v14M5 12h14", close: "M6 6l12 12M18 6L6 18", back: "M15 6l-6 6 6 6", next: "M9 6l6 6-6 6", upload: "M12 16V4M7 9l5-5 5 5M4 20h16",
} as const;
export type IconName = keyof typeof PATHS;
export const Icon = ({ name }: { name: IconName }) => <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>;

export function Btn({ main, className, type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { main?: boolean }) {
  return <button type={type} className={cx("btn", main && "p", className)} {...rest} />;
}
export const Link2 = ({ className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) => <button type="button" className={cx("lk", className)} {...rest} />;
export const Status = ({ tag: [tone, words] }: { tag: TagValue }) => <span className={cx("st", tone)}>{words}</span>;
export function Heading({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return <div className="sec"><h2>{title}</h2>{note ? <span className="n">{note}</span> : null}{children}</div>;
}
export const Initials = ({ name, index }: { name: string; index: number }) => (
  <span className={`av t${index % 4 + 1}`} aria-hidden="true">{name.split(/\s+/).map((word) => Array.from(word)[0] ?? "").join("").slice(0, 2).toUpperCase()}</span>
);

/** A window over the page. Closes on Escape, its cross, or a press outside it. */
export function Window({ title, wide, close, children }: { title: ReactNode; wide?: boolean; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (typeof element.showModal === "function") element.showModal();
    else element.setAttribute("open", "");
    return () => { if (typeof element.close === "function") element.close(); };
  }, []);
  return (
    <dialog ref={dialog} className={cx(wide && "w")} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); close(); }}
      onMouseDown={(event) => { if (event.target === dialog.current) close(); }}>
      <div className="win">
        <header><h2 id={titleId} tabIndex={-1}>{title}</h2><button type="button" className="cl" aria-label="Close" onClick={close}><Icon name="close" /></button></header>
        {children}
      </div>
    </dialog>
  );
}
export const Actions = ({ children }: { children: ReactNode }) => <div className="act">{children}</div>;

export function Field({ label, hint, ...rest }: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return <label className="f">{label}{hint ? <> <em>{hint}</em></> : null}<input autoComplete="off" {...rest} /></label>;
}
export function Choice({ label, options, ...rest }: { label: string; options: readonly (readonly [string | number, string])[]; name: string; defaultValue?: string | number; onChange?: (event: { target: { value: string } }) => void }) {
  return <label className="f">{label}<select {...rest}>{options.map(([value, words]) => <option key={value} value={value}>{words}</option>)}</select></label>;
}

export const words = (error: unknown) => error instanceof Error && error.message ? error.message : "That didn’t work. Try again.";
/** The value of one field of a form, trimmed. */
export const typed = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/**
 * One command at a time, with what went wrong beside it. `run` answers whether
 * it worked, so a window can stay open when it didn't.
 */
export function useCommand() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const working = useRef(false);
  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    setProblem("");
    try {
      await work();
      return true;
    } catch (error) {
      setProblem(words(error));
      return false;
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  return { busy, problem, run, setProblem };
}
export type Command = ReturnType<typeof useCommand>;
export const Problem = ({ words: text }: { words: string }) => <p className="err" role="alert">{text}</p>;

/** A form whose submit reads its fields. `submit` returns words to show instead of sending, or nothing. */
export function Form({ submit, children }: { submit: (form: FormData) => void; children: ReactNode }) {
  return <form noValidate onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); submit(new FormData(event.currentTarget)); }}>{children}</form>;
}

export function FileButton({ label, accept, file, choose }: { label: string; accept: string; file: File | null; choose: (file: File | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="file">
      <input ref={input} type="file" accept={accept} hidden aria-label={label} onChange={(event) => choose(event.target.files?.[0] ?? null)} />
      <Btn onClick={() => input.current?.click()}><Icon name="upload" />{file ? file.name : label}</Btn>
    </div>
  );
}

/** Opens a kept file: a photo in place, anything else as a download. */
export function KeptFile({ id, name, photo }: { id: string; name: string; photo?: boolean }) {
  const [picture, setPicture] = useState<string | null>(null);
  const { busy, problem, run } = useCommand();
  const open = () => run(async () => {
    const file = await openHomeFile(id);
    if (file.type.startsWith("image/")) {
      // The page's rules allow pictures as data only.
      setPicture(await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("That picture couldn’t be opened. Try again."));
        reader.readAsDataURL(file);
      }));
      return;
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name}.pdf`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });
  useEffect(() => { if (photo) void open(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (picture) return <img className="kept" src={picture} alt={name} />;
  return <div className="file">{photo && !problem ? <p className="s">Opening the photo…</p> : <Btn disabled={busy} onClick={open}>{photo ? "Open the photo" : busy ? "Opening…" : "Open the copy"}</Btn>}<Problem words={problem} /></div>;
}
