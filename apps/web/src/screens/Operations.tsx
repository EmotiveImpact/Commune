import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import {
  addDays,
  dateFromIso,
  firstNameOf,
  formatTimeLabel,
  isoFromDate,
  nextPerson,
  overdueDays,
  todayIso,
  type OperationItem,
} from "../data/operations";
import { statusFor } from "../data/standing";
import { FORMER_MEMBER, firstName } from "../data/words";
import { useApp } from "../state";
import { PageAction } from "../ui/PageAction";
import { useWide } from "../ui/useWide";
import { Avatar } from "../ui/widgets";
import { cx } from "../ui/cx";
import { DayPage, Row, RowButton, RowList, State } from "../ui/rows";
import { useTaskActions } from "../ui/TaskRow";
import "./Operations.css";

type Cut = "list" | "people" | "month";
const CUTS: Array<[Cut, string]> = [["list", "List"], ["people", "People"], ["month", "Month"]];

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const CATEGORY_LABEL: Record<OperationItem["category"], string> = {
  chore: "Task",
  delivery: "Delivery",
  visit: "Visit",
  appointment: "Appointment",
  other: "Event",
};

const monthFormatter = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
});
const dayFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
});
const shortDateFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
});

/**
 * Chores and tasks, as the phone app has them (apps/native/app/tasks.tsx):
 * one list in date order, with what you can do on the right. A computer has
 * room for two more ways to look at the same list, by person and by month.
 */
export function OperationsScreen() {
  const { go, hub, operations, you } = useApp();
  const today = todayIso();
  const wide = useWide();
  const [cut, setCut] = useState<Cut>("list");
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selectedDate, setSelectedDate] = useState(today);

  const ordered = useMemo(
    () =>
      [...operations].sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          (a.time ?? "").localeCompare(b.time ?? ""),
      ),
    [operations],
  );
  const open = ordered.filter((item) => item.status === "open");
  const weekEnd = addDays(today, 6);
  const calendarDays = useMemo(() => buildMonth(month), [month]);
  const selectedItems = open.filter((item) => item.date === selectedDate);
  const peopleHorizon = open.filter(
    (item) => item.date <= weekEnd || item.lastDone?.date === today,
  );

  function showDate(date: string) {
    setSelectedDate(date);
    setMonth(date.slice(0, 7));
  }

  function moveMonth(delta: number) {
    const date = dateFromIso(`${month}-01`);
    date.setMonth(date.getMonth() + delta);
    showDate(isoFromDate(date));
  }

  const peopleBuckets = [
    ...hub.members.map((member) => ({
      key: member.userId,
      label: firstNameOf(member.name),
      you: member.userId === you.id,
      tone: member.cls,
      initials: member.ini,
      items: peopleHorizon.filter(
        (item) =>
          item.kind === "task" &&
          item.assigneeId === member.userId &&
          (item.date <= weekEnd || item.lastDone?.date === today),
      ),
    })),
    {
      key: "house",
      label: "House",
      you: false,
      tone: "house",
      initials: "",
      // Visits and deliveries, and any task nobody holds (for example
      // after the person who had it left).
      items: peopleHorizon.filter(
        (item) =>
          (item.kind === "event" ||
            !hub.members.some((member) => member.userId === item.assigneeId)) &&
          (item.date <= weekEnd || item.lastDone?.date === today),
      ),
    },
  ];
  const add = () => go("operation-new", { date: cut === "month" ? selectedDate : today });

  return (
    <div className="ops ops-prod">
      <p className="ops-place">{hub.name}</p>
      <PageAction label="Add a chore" onAdd={add} />
      <div className="ops-prod-head">
        <div className="ops-cuts" role="group" aria-label="How chores are shown">
          {CUTS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={cut === id} className={cx(cut === id && "is-on")} onClick={() => setCut(id)}>
              {label}
            </button>
          ))}
        </div>
        {wide ? null : <RowButton variant="primary" size="md" onClick={add}><Plus size={16} aria-hidden="true" />Add a chore</RowButton>}
      </div>

      {cut === "list" ? (
        <div className="ops-list">
          {open.length ? (
            <RowList label="Chores and tasks">
              {open.map((item) => <ChoreRow key={item.id} item={item} today={today} />)}
            </RowList>
          ) : <p className="r-panel ops-nothing">Nothing on the list for {hub.name}.</p>}
          {open.length ? <p className="r-note">Press a chore to change it, hand it over or skip a week.</p> : null}
          <RowButton size="md" block className="ops-add" onClick={add}><Plus size={16} aria-hidden="true" />Add a chore</RowButton>
        </div>
      ) : null}

      {cut === "people" ? (
        <div className="ops-people">
          {peopleBuckets.map((bucket) => (
            <section className="ops-person" key={bucket.key}>
              <header>
                <Avatar tone={bucket.tone} initials={bucket.initials} />
                <h3>
                  {bucket.label}
                  {bucket.you ? <small>You</small> : null}
                </h3>
              </header>
              {bucket.items.length ? (
                bucket.items.map((item) => (
                  <button
                    key={item.id}
                    className={cx("ops-person-task", item.date < today && "is-late")}
                    type="button"
                    onClick={() => go("operation", { operation: item.id })}
                  >
                    <strong>{item.title}</strong>
                    <small>
                      {item.date < today
                        ? `${lateLabel(item.date, today)}${item.rotation?.length ? ` · then ${firstNameOf(nextPerson(item))}` : ""}`
                        : `${shortDateFormatter.format(dateFromIso(item.date))} · ${item.allDay ? "All day" : formatTimeLabel(item.time)}${
                            item.rotation?.length
                              ? ` · then ${firstNameOf(nextPerson(item))}`
                              : ""
                          }`}
                    </small>
                  </button>
                ))
              ) : (
                <p className="ops-note">Clear this week.</p>
              )}
            </section>
          ))}
        </div>
      ) : null}

      {cut === "month" ? (
        <section className="ops-month-shell" aria-label={`${monthFormatter.format(dateFromIso(`${month}-01`))} calendar`}>
          <header className="ops-month-toolbar">
            <div>
              <p className="ops-kicker">Full calendar</p>
              <h2>{monthFormatter.format(dateFromIso(`${month}-01`))}</h2>
            </div>
            <div className="ops-month-actions">
              <button type="button" aria-label="Previous month" onClick={() => moveMonth(-1)}>
                ‹
              </button>
              <button type="button" onClick={() => showDate(today)}>
                Today
              </button>
              <button type="button" aria-label="Next month" onClick={() => moveMonth(1)}>
                ›
              </button>
            </div>
          </header>
          <div className="ops-month-dows" aria-hidden="true">
            {WEEKDAYS.map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
          <div className="ops-month-tiles">
            {calendarDays.map(({ date, inMonth }) => {
              const rows = open.filter((item) => item.date === date);
              return (
                <div
                  key={date}
                  className={cx(
                    "ops-tile",
                    !inMonth && "is-out",
                    date === today && "is-today",
                    date === selectedDate && "is-on",
                  )}
                >
                  <button
                    className="ops-tile-num"
                    type="button"
                    aria-label={dayFormatter.format(dateFromIso(date))}
                    aria-current={date === today ? "date" : undefined}
                    aria-pressed={date === selectedDate}
                    onClick={() => showDate(date)}
                  >
                    {Number(date.slice(-2))}
                  </button>
                  {rows.slice(0, 3).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={cx(
                        "ops-tile-item",
                        item.kind === "task" ? "is-task" : "is-event",
                        item.date < today && "is-warn",
                      )}
                      onClick={() => {
                        showDate(date);
                        go("operation", { operation: item.id });
                      }}
                    >
                      {item.title}{" "}
                      <span className="c-visually-hidden">
                        {item.kind === "task" ? item.date < today ? "(late task)" : "(task)" : "(event)"}
                      </span>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
          <div className="ops-month-selected">
            <div>
              <p className="ops-kicker">Selected day</p>
              <h3>{dayFormatter.format(dateFromIso(selectedDate))}</h3>
              <p>
                {selectedItems.length
                  ? `${selectedItems.length} item${selectedItems.length > 1 ? "s" : ""} on this day.`
                  : "Nothing scheduled."}
              </p>
            </div>
            <div className="ops-month-selected-list">
              {selectedItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => go("operation", { operation: item.id })}
                >
                  <strong>{item.title}</strong>
                  <span>{metaLine(item)}</span>
                </button>
              ))}
              {!selectedItems.length ? (
                <p className="ops-note">Nothing on this day.</p>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

    </div>
  );
}

/** One thing on the list: its day, whose turn it is, and Mark done or I’ll do it when that is yours to press. */
function ChoreRow({ item, today }: { item: OperationItem; today: string }) {
  const { go, hub, snapshots } = useApp();
  const task = useTaskActions();
  const mine = item.assigneeId === task.me;
  const chore = item.kind === "task";
  const unassigned = !item.assigneeId && !item.assignee;
  const holder = item.assigneeId
    ? snapshots[hub.id]?.members.find((member) => member.userId === item.assigneeId)?.name ?? FORMER_MEMBER
    : item.assignee ?? "";
  const time = !item.allDay && item.time ? formatTimeLabel(item.time) : "";
  const who = !chore ? CATEGORY_LABEL[item.category] : unassigned ? "Nobody yet" : mine ? "Your turn" : `${firstName(holder)}’s turn`;
  const repeat = item.repeat === "none" ? "" : `every ${item.repeat === "weekly" ? "week" : "month"}`;
  const status = statusFor(item.date, today, "task");
  const due = chore && mine && item.date <= today;
  return (
    <Row
      left={<DayPage iso={item.date} today={today} />}
      title={item.title}
      openLabel={`, ${dayFormatter.format(dateFromIso(item.date))}`}
      onOpen={() => go("operation", { operation: item.id })}
      meta={<>
        <span>{[who, time, repeat].filter(Boolean).join(" · ")}</span>
        {due ? <State text={status.text} tone={status.tone} /> : null}
        {task.error ? <span className="r-stand is-late" role="alert">{task.error}</span> : null}
      </>}
      right={chore && unassigned
        ? <RowButton busy={task.busy} aria-label={`I’ll do ${item.title}`} onClick={() => void task.take(item, hub.id)}>I’ll do it</RowButton>
        : due ? <RowButton busy={task.busy} data-task-done={item.id} aria-label={`Mark ${item.title} done`} onClick={() => void task.done(item, hub.id)}>Mark done</RowButton> : null}
    />
  );
}

/** "1 day late", "3 days late". */
function lateLabel(date: string, today: string): string {
  const days = overdueDays(date, today);
  return `${days} ${days === 1 ? "day" : "days"} late`;
}

function metaLine(item: OperationItem): string {
  const when = item.allDay || !item.time ? "All day" : formatTimeLabel(item.time);
  const who =
    item.kind === "task"
      ? firstNameOf(item.assignee) || "Unassigned"
      : CATEGORY_LABEL[item.category];
  const next =
    item.kind === "task" && item.rotation?.length
      ? ` · then ${firstNameOf(nextPerson(item))}`
      : "";
  return `${when} · ${who}${next}`;
}

function buildMonth(month: string): Array<{ date: string; inMonth: boolean }> {
  const first = dateFromIso(`${month}-01`);
  const mondayOffset = (first.getDay() + 6) % 7;
  const start = new Date(first);
  start.setDate(first.getDate() - mondayOffset);
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    const iso = isoFromDate(date);
    return { date: iso, inMonth: iso.startsWith(month) };
  });
}
