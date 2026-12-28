import { useState, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { ChevronDown } from "lucide-react";
import { formatMoney } from "@commune/core";
import { LIMITS } from "../data/limits";
import { addDays, todayIso } from "../data/operations";
import { formatReminderDay } from "../data/reminders";
import type { CurrencyCode } from "../live/model";
import { cx } from "./cx";
import { Slip } from "./Slip";
import "./BillSlip.css";

export const CATEGORIES = ["Bills", "Groceries", "Household", "Food", "Rent", "Travel", "Other"];

/** The bill's amount, large and first, typed on the phone's own number keyboard. */
export function AmountField({ value, onChange, currency, label = "Amount", hint, inputRef, ...rest }: {
  value: string; onChange: (value: string) => void; currency: CurrencyCode; label?: string; hint?: ReactNode; inputRef?: Ref<HTMLInputElement>;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type">) {
  const symbol = formatMoney(0, currency).replace(/[\d.,\s]/g, "");
  return <div className="c-amount-field">
    <label><span className="c-visually-hidden">{label} ({currency})</span><span aria-hidden="true">{symbol}</span>
      <input ref={inputRef} className="is-large" type="text" inputMode="decimal" autoComplete="off" maxLength={LIMITS.money} placeholder="0.00" value={value}
        style={{ width: `${Math.max(4, value.length) + 0.4}ch` }} onChange={(event) => onChange(event.target.value)} {...rest} /></label>
    {hint ? <p>{hint}</p> : null}
  </div>;
}

/** A small choice on the slip: it reads "Paid by you" and opens the browser's own list. */
export function PillSelect({ label, text, value, onChange, disabled, children }: {
  label: string; text: string; value: string; onChange: (value: string) => void; disabled?: boolean; children: ReactNode;
}) {
  return <span className={cx("c-pill-select", disabled && "is-fixed")}>
    <span aria-hidden="true">{text}</span>{disabled ? null : <ChevronDown size={13} aria-hidden="true" />}
    <select aria-label={label} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>{children}</select>
  </span>;
}

/**
 * A bill as one slip, the same when it is added and when it is edited
 * (apps/native/src/ui/billslip.tsx): its name as the heading, three small
 * choices (who paid, category, due date), then who shares it. The amount sits
 * above the slip, so the slip never says the total again.
 */
export function BillSlip({ title, onTitle, titleProps, titleError, payer, onPayer, payerFixed, people, youId, category, onCategory, due, onDue, receiptDay, repeat, onRepeat, disabled, children }: {
  title: string; onTitle: (value: string) => void;
  titleProps?: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }; titleError?: ReactNode;
  payer: string; onPayer: (userId: string) => void; payerFixed: boolean;
  people: Array<{ userId: string; name: string }>; youId?: string;
  /** A repeating bill has no category; it says how often instead. */
  category?: string; onCategory?: (value: string) => void;
  due: string; onDue: (value: string) => void;
  /** The day on the receipt the bill was read from, offered beside the usual choices. */
  receiptDay?: string | null;
  repeat?: "weekly" | "monthly"; onRepeat?: (value: "weekly" | "monthly") => void;
  disabled: boolean; children: ReactNode;
}) {
  const today = todayIso();
  const week = addDays(today, 7);
  const [picking, setPicking] = useState(false);
  const dueWord = repeat ? "Next" : "Due";
  const payerName = payer === youId ? "you" : (people.find((person) => person.userId === payer)?.name ?? "someone").split(" ")[0];
  const listed = (due === "" && !repeat) || due === today || due === week || due === receiptDay;
  return <Slip className="c-bill-slip">
    <input className="c-slip-title is-large" type="text" aria-label="What was it for?" placeholder="What was it for?" maxLength={LIMITS.expenseTitle} value={title}
      disabled={disabled} onChange={(event) => onTitle(event.target.value)} {...titleProps} />
    {titleError}
    <div className="c-slip-pills">
      <PillSelect label="Paid by" text={`Paid by ${payerName}`} value={payer} onChange={onPayer} disabled={disabled || payerFixed}>
        {payer ? null : <option value="" disabled>Choose who pays</option>}
        {people.map((person) => <option key={person.userId} value={person.userId}>{person.name}</option>)}
      </PillSelect>
      {category !== undefined && onCategory ? <PillSelect label="Category" text={category} value={category} onChange={onCategory} disabled={disabled}>
        {[...new Set([category, ...CATEGORIES])].map((choice) => <option key={choice}>{choice}</option>)}
      </PillSelect> : null}
      {repeat && onRepeat ? <PillSelect label="Repeats" text={repeat === "weekly" ? "Every week" : "Every month"} value={repeat} onChange={(next) => onRepeat(next as "weekly" | "monthly")} disabled={disabled}>
        <option value="monthly">Every month</option>
        <option value="weekly">Every week</option>
      </PillSelect> : null}
      <PillSelect label={repeat ? "Next due" : "Due"} text={!due ? repeat ? "Choose a date" : "No due date" : due === today ? `${dueWord} today` : `${dueWord} ${formatReminderDay(due)}`} value={picking ? "pick" : due} disabled={disabled}
        onChange={(next) => { setPicking(next === "pick"); if (next !== "pick") onDue(next); }}>
        <option value={today}>Today</option>
        <option value={week}>In a week, {formatReminderDay(week)}</option>
        {receiptDay && receiptDay !== today && receiptDay !== week ? <option value={receiptDay}>Receipt date, {formatReminderDay(receiptDay)}</option> : null}
        {repeat ? null : <option value="">No due date</option>}
        {listed || !due ? null : <option value={due}>{formatReminderDay(due)}</option>}
        <option value="pick">Pick a date</option>
      </PillSelect>
    </div>
    {picking ? <label className="c-slip-date">{repeat ? "Next due date" : "Due date"}<input type="date" value={due} disabled={disabled} onChange={(event) => onDue(event.target.value)} /></label> : null}
    <hr />
    {children}
  </Slip>;
}
