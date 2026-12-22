import type { ReactNode } from "react";
import { cx } from "./cx";
import "./rows.css";

/**
 * A few choices as round pills, one of them filled, as the phone app's forms
 * have them (apps/native/src/ui/form.tsx, Chips). For more choices than fit in
 * a couple of lines, use a select.
 */
export function PillChoice<Value extends string>({ label, hideLabel = false, options, value, onChange, disabled = false, hint }: {
  label: string; hideLabel?: boolean;
  options: ReadonlyArray<readonly [Value, ReactNode]>;
  value: Value | null; onChange: (next: Value) => void; disabled?: boolean; hint?: ReactNode;
}) {
  return <fieldset className="c-pill-choice" disabled={disabled}>
    <legend className={cx(hideLabel && "c-visually-hidden")}>{label}</legend>
    <div className="c-pills">{options.map(([id, text]) => <button key={id} type="button" className={cx("c-pill", value === id && "is-on")}
      aria-pressed={value === id} onClick={() => onChange(id)}>{text}</button>)}</div>
    {hint ? <p className="r-note">{hint}</p> : null}
  </fieldset>;
}
