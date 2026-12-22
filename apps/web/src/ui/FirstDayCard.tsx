import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { useApp } from "../state";
import { forgetFirstDay, readFirstDay } from "../data/firstDay";
import { RowButton, SectionHead } from "./rows";
import { useEmailReminders } from "./useEmailReminders";
import "./first-day.css";

/*
 * Home's card for someone who has just joined: what is done, and the one or
 * two things left. It goes once hidden, or two weeks after joining.
 */
export function FirstDayCard() {
  const { session, places, myPayLinks, loadMyPayLinks, go } = useApp();
  const userId = session?.userId;
  const [record, setRecord] = useState(() => readFirstDay(userId));
  const reminders = useEmailReminders(record ? userId : undefined);
  useEffect(() => { setRecord(readFirstDay(userId)); }, [userId]);
  useEffect(() => { if (record && !myPayLinks) loadMyPayLinks().catch(() => {}); }, [loadMyPayLinks, myPayLinks, record]);

  const house = record && places.find((place) => place.id === record.communeId);
  if (!record || !userId || !house) return null;
  const paid = Boolean(myPayLinks?.length);
  const emailed = reminders.enabled === true;
  const allDone = paid && emailed;
  function hide() {
    forgetFirstDay(userId!);
    setRecord(null);
  }

  return (
    <section className="r-section c-first-day" aria-labelledby="first-day-title" data-flip="">
      <SectionHead id="first-day-title" title={`Your first day in ${house.name}`} link={allDone ? "Done, hide this" : "Hide this"} onLink={hide} />
      <ul className="r-panel">
        <Item done title={`Joined ${house.name}`} />
        <Item done={paid} title={paid ? "How to pay you is set" : "Say how people pay you"}
          note={paid ? undefined : "Monzo, PayPal, Revolut or bank details"}
          action={paid ? null : <RowButton onClick={() => go("pay-method")}>Add</RowButton>} />
        <Item done={emailed} title={emailed ? "Email reminders are on" : "Turn on email reminders"}
          note={emailed ? undefined : "An email when a bill or a chore is yours. Nothing else."}
          action={emailed || reminders.enabled === null ? null
            : <RowButton busy={reminders.saving} onClick={() => void reminders.save(true)}>Turn on</RowButton>} />
      </ul>
      {reminders.error ? <p className="r-error" role="alert">{reminders.error}</p> : null}
    </section>
  );
}

function Item({ done, title, note, action }: { done: boolean; title: string; note?: string; action?: ReactNode }) {
  return (
    <li className={done ? "is-done" : undefined}>
      <span className="c-first-day-tick" aria-hidden="true">{done ? <Check size={14} strokeWidth={3} /> : null}</span>
      <span className="c-first-day-text"><strong>{title}</strong>{note ? <span>{note}</span> : null}</span>
      <span className="sr-only">{done ? "Done" : "Not done yet"}</span>
      {action}
    </li>
  );
}
