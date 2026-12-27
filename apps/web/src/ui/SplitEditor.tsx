import { useId, type ReactNode } from "react";
import { Check } from "lucide-react";
import { allocateExpense, type SplitMethod } from "@commune/core";
import { firstName } from "../data/words";
import { LIMITS } from "../data/limits";
import { parseMoneyInput } from "../data/moneyInput";
import { money, type LiveHub } from "../live/model";
import { useApp } from "../state";
import { cx } from "./cx";
import { Face } from "./rows";
import "./BillSlip.css";

const METHOD_NAME: Record<SplitMethod, string> = { Equal: "Equally", Exact: "By amount", Percentage: "By percentage", Shares: "By shares" };
const PLACEHOLDER: Record<SplitMethod, string> = { Equal: "", Exact: "0.00", Percentage: "%", Shares: "1" };

/** A bill split by the lines of its receipt: each person's part, how far it has got, and the way into the list. */
export type ByItem = {
  on: boolean; choose: () => void; leave: () => void;
  lines: Array<{ id: string; name: string; label: string; words: string; minor: number | null }>;
  status: string; tone: "todo" | "wrong" | "done";
  open: () => void; openLabel: string;
};

/**
 * Who shares a bill, as lines on the phone app's slip
 * (apps/native/src/ui/billslip.tsx): equally, or by the amount typed beside
 * each. Percentages and shares are the web's own extra, one quiet link away.
 */
export function SplitEditor({ members, includedIds, onIncludedIds, method, onMethod, values, onValues, amountMinor, currency, disabled = false, paidByUserId, byItem, children }: {
  members: LiveHub["members"];
  includedIds: string[];
  onIncludedIds: (ids: string[]) => void;
  method: SplitMethod;
  onMethod: (method: SplitMethod) => void;
  values: Record<string, string>;
  onValues: (values: Record<string, string>) => void;
  amountMinor?: number | null;
  currency: LiveHub["currency"];
  disabled?: boolean;
  /** Who paid, so each line can say whom that person owes. */
  paidByUserId?: string;
  /** Offered when the bill's receipt was read line by line. */
  byItem?: ByItem;
  children?: ReactNode;
}) {
  const { you } = useApp();
  const group = useId();
  let allocations: ReturnType<typeof allocateExpense> = [];
  let error = "";
  if (amountMinor) {
    try {
      allocations = allocateExpense(amountMinor, includedIds, method, values, currency);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Check the split.";
    }
  }
  const nameOf = (member: { userId: string; name: string }) => member.userId === you?.id ? "You" : firstName(member.name);
  const payer = members.find((member) => member.userId === paidByUserId);
  const payerName = payer ? payer.userId === you?.id ? "you" : firstName(payer.name) : "";
  const words = (userId: string, on: boolean) => !on ? "Not sharing" : !payerName ? "" : userId === paidByUserId ? "Paid the bill" : `Owes ${payerName}`;

  function choose(next: SplitMethod) {
    byItem?.leave();
    if (next === method) return;
    onMethod(next);
    if (next === "Shares") onValues(Object.fromEntries(includedIds.map((id) => [id, values[id] || "1"])));
    // From an equal split, so the amounts already add up and only the ones that differ need typing.
    if (next === "Exact" && method === "Equal" && allocations.length)
      onValues({ ...values, ...Object.fromEntries(allocations.map((share) => [share.userId, (share.amountMinor / 100).toFixed(2)])) });
  }

  // What is left to share out while amounts are typed, as the phone says it.
  const typedMinor = includedIds.reduce((sum, id) => sum + (parseMoneyInput(values[id] ?? "", currency) ?? 0), 0);
  const leftMinor = (amountMinor ?? 0) - typedMinor;
  const hint = method === "Exact" && amountMinor
    ? leftMinor === 0 && !error ? "Adds up to the total." : leftMinor > 0 ? `${money(leftMinor, currency)} still to share out.` : leftMinor < 0 ? `${money(-leftMinor, currency)} more than the total.` : error
    : error || (method === "Percentage" ? "Percentages must total 100%."
      : method === "Shares" ? "Use whole numbers, such as 2 shares and 1 share."
        : method === "Exact" ? "Type each person’s amount. They must add up to the total."
          : "Tap someone to leave them out or put them back.");
  const tone = method === "Exact" && amountMinor ? leftMinor === 0 && !error ? "is-paid" : leftMinor < 0 ? "is-late" : "is-sent" : error ? "is-late" : undefined;
  const shown: SplitMethod[] = method === "Percentage" || method === "Shares" ? ["Equal", "Exact", method] : ["Equal", "Exact"];
  const more = (["Percentage", "Shares"] as const).filter((choice) => choice !== method);

  return (
    <fieldset className="c-split" disabled={disabled}>
      <legend className="c-visually-hidden">Who shares it</legend>
      <div className="c-split-head">
        <strong aria-hidden="true">Who shares it</strong>
        <div className="c-split-methods" role="group" aria-label="How to split it">
          {shown.map((choice) => <button key={choice} type="button" aria-pressed={!byItem?.on && method === choice} onClick={() => choose(choice)}>{METHOD_NAME[choice]}</button>)}
          {byItem ? <button type="button" aria-pressed={byItem.on} onClick={byItem.choose}>By item</button> : null}
        </div>
      </div>
      <hr />
      {byItem?.on ? byItem.lines.map((line) => <div className={cx("c-split-person", "is-fixed", line.minor === null && "is-off")} key={line.id}>
        <Face userId={line.id} name={line.name} size={36} />
        <span className="c-slip-who"><strong>{line.label}</strong><span>{line.words}</span></span>
        <span className="r-amount c-split-amount">{line.minor === null ? "–" : money(line.minor, currency)}</span>
      </div>) : members.map((member) => {
        const on = includedIds.includes(member.userId);
        const allocation = allocations.find((item) => item.userId === member.userId);
        const about = words(member.userId, on);
        return (
          <div className={cx("c-split-person", !on && "is-off")} key={member.userId}>
            <input type="checkbox" aria-label={`Include ${member.name}`} aria-describedby={about ? `${group}-${member.userId}` : undefined} checked={on}
              onChange={(event) => onIncludedIds(event.target.checked ? [...includedIds, member.userId] : includedIds.filter((id) => id !== member.userId))} />
            <Face userId={member.userId} name={member.name} size={36} />
            <span className="c-slip-who"><strong>{nameOf(member)}</strong>{about ? <span id={`${group}-${member.userId}`}>{about}</span> : null}</span>
            {method !== "Equal" && on ? (
              <input
                className="c-split-value"
                aria-label={`${member.name} ${METHOD_NAME[method].toLowerCase()}`}
                inputMode="decimal"
                value={values[member.userId] ?? ""}
                maxLength={LIMITS.money}
                placeholder={PLACEHOLDER[method]}
                onChange={(event) => onValues({ ...values, [member.userId]: event.target.value })}
              />
            ) : null}
            {/* A typed amount is its own answer; every other way shows what each comes to. */}
            {method === "Exact" && on ? null : <span className="r-amount c-split-amount">{on && allocation ? money(allocation.amountMinor, currency) : "–"}</span>}
            <i className="c-split-tick" aria-hidden="true">{on ? <Check size={13} strokeWidth={3} /> : null}</i>
          </div>
        );
      })}
      <hr />
      {byItem?.on ? <div className="c-split-foot">
        <p className={cx("c-split-hint", byItem.tone === "done" ? "is-paid" : byItem.tone === "todo" ? "is-sent" : "is-late")} role="status">{byItem.status}</p>
        <p className="c-split-more"><button className="r-link is-quiet" type="button" data-who-had="" onClick={byItem.open}>{byItem.openLabel}</button></p>
      </div> : <div className="c-split-foot">
        <p className={cx("c-split-hint", tone)} role={tone === "is-late" ? "status" : undefined}>{hint}</p>
        <p className="c-split-more">{more.map((choice) => <button key={choice} className="r-link is-quiet" type="button" onClick={() => choose(choice)}>{METHOD_NAME[choice]}</button>)}</p>
      </div>}
      {children}
    </fieldset>
  );
}
