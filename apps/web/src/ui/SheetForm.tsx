import type { ReactNode } from "react";
import { cx } from "./cx";
import "./SheetForm.css";

/** A label over its field, with a hint or a problem under it, as the phone app's sheets have them (apps/native/src/ui/form.tsx). */
export function SheetField({ id, label, optional = false, hideLabel = false, hint, problem, half = false, children }: {
  id: string; label: string; optional?: boolean; hideLabel?: boolean; hint?: ReactNode; problem?: ReactNode; half?: boolean; children: ReactNode;
}) {
  return <div className={cx("c-sheet-field", half && "is-half")}>
    <label htmlFor={id} className={cx(hideLabel && "c-visually-hidden")}>{label}{optional ? " (optional)" : ""}</label>
    {children}
    {hint ? <p className="r-note">{hint}</p> : null}
    {problem}
  </div>;
}

/** The sheet's one main button. Phones close the sheet from the top, so Cancel is for wider screens. */
export function SheetFoot({ label, busyLabel = "Saving…", busy = false, disabled = false, onCancel }: {
  label: string; busyLabel?: string; busy?: boolean; disabled?: boolean; onCancel: () => void;
}) {
  return <div className="c-sheet-foot">
    <button className="r-btn is-md is-secondary is-cancel" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
    <button className="r-btn is-md is-primary" type="submit" disabled={busy || disabled}>{busy ? busyLabel : label}</button>
  </div>;
}
