import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useApp } from "../state";
import { initialsOf } from "../data/household";
import type { Tone } from "../data/standing";
import { dateFromIso } from "../data/operations";
import { monthShort, weekdayShort } from "../data/words";
import { Avatar } from "./widgets";
import { cx } from "./cx";
import "./rows.css";

/**
 * The parts every list is made of, on a phone and on a computer alike, drawn
 * as the phone app draws them (apps/native/src/ui/kit.tsx): a white card of
 * rows, a face or a date on the left, a short title with one line under it,
 * and what you can do on the right.
 */

/** A dot and a few words. Red is only ever late. */
export function State({ text, tone = "plain" }: { text: string; tone?: Tone }) {
  return <span className={cx("r-state", `is-${tone}`)}>{text}</span>;
}

/** Someone's face, from whichever commune knows them; their initials where they have no photo. */
export function Face({ userId, name, size = 36, communeId }: { userId?: string | null; name: string; size?: 22 | 28 | 32 | 36 | 44 | 52 | 88; communeId?: string }) {
  const { places, hubId, you, session } = useApp();
  if (userId && userId === (session?.userId ?? you.id)) return <Avatar tone="maya" initials={you.initials || initialsOf(name)} className={cx("r-face", `is-${size}`)} decorative />;
  // Colours are given out within a commune, so without one named the open commune's are used.
  const from = communeId ?? hubId;
  const ordered = [...places].sort((a, b) => Number(b.id === from) - Number(a.id === from));
  const member = userId ? ordered.flatMap((place) => place.members).find((item) => item.userId === userId) : undefined;
  return <Avatar tone={member?.cls ?? "house"} initials={member?.ini ?? (userId ? initialsOf(name) : "?")} className={cx("r-face", `is-${size}`)} decorative />;
}

/** Up to a few faces, overlapping. */
export function FaceStack({ people, size = 28, max = 4, communeId }: { people: Array<{ userId: string; name: string }>; size?: 22 | 28 | 32; max?: number; communeId?: string }) {
  return <span className="r-faces" aria-hidden="true">{people.slice(0, max).map((person) => <Face key={person.userId} userId={person.userId} name={person.name} size={size} communeId={communeId} />)}</span>;
}

/** A list's title, how many are in it, and one plain link on the right. */
export function SectionHead({ title, count, link, onLink, id }: { title: string; count?: number; link?: string; onLink?: () => void; id?: string }) {
  return <div className="r-head">
    <h2 id={id}>{title}</h2>
    {count ? <span className="r-count">{count}</span> : null}
    {link ? <button className="r-link" type="button" onClick={onLink}>{link}</button> : null}
  </div>;
}

export function RowButton({ variant = "secondary", size = "sm", block = false, className, busy = false, disabled, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary"; size?: "sm" | "md" | "lg"; block?: boolean; busy?: boolean;
}) {
  return <button type="button" className={cx("r-btn", `is-${variant}`, `is-${size}`, block && "is-block", className)} aria-busy={busy || undefined} disabled={disabled || busy} {...props} />;
}

/** A white card of rows. */
export function RowList({ children, label, labelledBy, className }: { children: ReactNode; label?: string; labelledBy?: string; className?: string }) {
  return <ul className={cx("r-panel", className)} aria-label={label} aria-labelledby={labelledBy} data-flip-box="">{children}</ul>;
}

/**
 * One row. Pressing anywhere on it opens what it is about; a button on the
 * right acts on it and is pressed on its own.
 */
export function Row({ left, title, meta, right, onOpen, openLabel, late = false, children, className, id, marked = false, chosen = false }: {
  left?: ReactNode; title: ReactNode; meta?: ReactNode; right?: ReactNode;
  onOpen?: () => void;
  /** Said after the title for a screen reader, when the title alone does not say what opens. */
  openLabel?: string;
  late?: boolean;
  /** Something the row asks, under it. */
  children?: ReactNode;
  className?: string;
  /** Where a search result lands, and that it just has. */
  id?: string;
  marked?: boolean;
  /** Showing beside the list. */
  chosen?: boolean;
}) {
  return <li id={id} tabIndex={id ? -1 : undefined} className={cx("r-row", late && "is-late", marked && "is-marked", chosen && "is-chosen", className)} data-row="" data-flip="">
    {left ? <span className="r-row-left">{left}</span> : null}
    <span className="r-row-main">
      {onOpen
        ? <button className="r-row-title is-open" type="button" aria-current={chosen || undefined} onClick={onOpen}>{title}{openLabel ? <span className="c-visually-hidden">{openLabel}</span> : null}</button>
        : <span className="r-row-title">{title}</span>}
      {meta ? <span className="r-row-meta">{meta}</span> : null}
    </span>
    {right ? <span className="r-row-right">{right}</span> : null}
    {children ? <div className="r-row-more">{children}</div> : null}
  </li>;
}

/** The day something falls on, as a small calendar page. */
export function DayPage({ iso, today }: { iso: string; today: string }) {
  return <span className={cx("r-day", iso === today && "is-today")} aria-hidden="true">
    <small>{weekdayShort(iso)}</small><strong>{dateFromIso(iso).getDate()}</strong><em>{iso === today ? "Today" : monthShort(iso)}</em>
  </span>;
}
