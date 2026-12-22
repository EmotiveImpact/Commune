import { useEffect, useRef, useState } from "react";
import { Calendar } from "lucide-react";
import { createPortal } from "react-dom";
import {
  addDays,
  dateFromIso,
  firstNameOf,
  holdsEdit,
  holdsTurn,
  needsDoneBy,
  nextPerson,
  nextOccurrence,
  todayIso,
  type NewOperation,
  type OperationOccurrence,
  type OperationCategory,
  type OperationItem,
  type OperationKind,
} from "../data/operations";
import { formatDay } from "@commune/core";
import { formatReminderDay } from "../data/reminders";
import { PillChoice } from "../ui/PillChoice";
import { SheetField, SheetFoot } from "../ui/SheetForm";
import { Face } from "../ui/rows";
import { useApp } from "../state";
import { CalendarDate } from "../ui/CalendarDate";
import { Pill } from "../ui/widgets";
import { cx } from "../ui/cx";
import { LIMITS } from "../data/limits";
import { commandFailure, UNCERTAIN_RETRY_SAFE } from "../data/commands";
import { newRequestId } from "../data/requestId";
import { useFormError } from "../ui/components";
import { DoneByChoice } from "../ui/DoneByChoice";
import { WhatsAppShare } from "../ui/WhatsAppShare";
import { appLink, taskMessage } from "../data/whatsapp";
import { addressOf } from "../nav";

const OPERATION_CATEGORIES: Array<[OperationCategory, string]> = [
  ["delivery", "Delivery"],
  ["visit", "Visit"],
  ["appointment", "Appointment"],
  ["other", "Other"],
];

const operationDateFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
});

export function OperationView() {
  const {
    selectedOperation: item,
    toggleOperation,
    skipOperation,
    handOverOperation,
    undoOperation,
    removeOperation,
    go,
    closeWindow,
    hub,
    mutationPending,
    you,
    personName,
  } = useApp();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [removeSlot, setRemoveSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setRemoveSlot(document.getElementById("commune-window-lead")); }, []);
  // One small panel at a time: skip with a reason, hand over the turn, or
  // say who did someone else's task.
  const [panel, setPanel] = useState<"" | "skip" | "handover" | "doneby">("");
  const [reason, setReason] = useState("");
  const [handTo, setHandTo] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const run = (action: () => Promise<unknown>, success: string) => {
    setError(""); setMessage("");
    void action().then(() => { setMessage(success); setPanel(""); setReason(""); setHandTo(""); })
      .catch((failure) => setError(failure instanceof Error ? failure.message : "Could not update item"));
  };
  const openPanel = (next: "skip" | "handover" | "doneby") => {
    setError(""); setMessage(""); setReason(""); setHandTo(""); setPanel(next);
  };
  if (!item) {
    return (
      <section className="a-window">
        <p className="a-window-note">That schedule item isn’t here.</p>
        <div className="a-field-row">
          <button className="a-btn" type="button" onClick={closeWindow}>
            Close
          </button>
        </div>
      </section>
    );
  }

  const category =
    item.kind === "task"
      ? "Task"
      : (OPERATION_CATEGORIES.find(([id]) => id === item.category)?.[1] ??
        "Event");
  const when = formatOperationDate(item.date, item.allDay ? undefined : item.time);
  const repeat =
    item.repeat === "weekly"
      ? "Every week"
      : item.repeat === "monthly"
        ? "Every month"
        : "Doesn’t repeat";
  const nextName = item.rotation?.length
    ? firstNameOf(nextPerson(item))
    : "";
  const nextDate =
    item.repeat !== "none"
      ? nextOccurrence(item.date, item.repeat, todayIso(), item.anchorDay)
      : "";
  // Anyone active in the hub except the person who has it now.
  const handTargets = hub.members.filter((member) => member.userId !== item.assigneeId);
  const turnTaking = Boolean(item.rotation?.length) && item.repeat !== "none";
  const handoverLead = turnTaking
    ? `Someone else does this turn. Afterwards it carries on from ${firstNameOf(item.turnOwner ?? item.assignee) || "the rotation"}.`
    : "Someone else takes this task on.";
  // The database lets the person who added it, or an admin, remove it.
  const canRemove = hub.role === "admin" || (Boolean(item.createdBy) && item.createdBy === you.id);

  return (
    <section className="a-window operation-detail">
      <div className="a-fund-hero operation-detail-hero">
        <CalendarDate className="operation-detail-date" date={item.date} />
        <div>
          <strong>{item.title}</strong>
          <p>{hub.name} · {category}{item.status === "done" ? " · done" : ""}</p>
        </div>
        <div className="c-hero-side">
          <Pill
            tone={
              item.status === "done"
                ? "settled"
                : item.kind === "task"
                  ? "sage"
                  : "open"
            }
          >
            {item.status === "done" ? "Done" : category}
          </Pill>
          {item.kind === "task" && item.status === "open" ? (
            <WhatsAppShare
              label={`Share ${item.title} to WhatsApp`}
              text={taskMessage({
                title: item.title,
                communeName: hub.name,
                when: item.date === todayIso() ? "today" : operationDateFormatter.format(dateFromIso(item.date)),
                holderName: item.assignee,
                yours: item.assigneeId === you.id,
                link: appLink(addressOf("operations", { window: "operation", record: item.id, commune: hub.id })),
              })}
            />
          ) : null}
        </div>
      </div>
      <div className="a-note-facts">
        <div className="a-note-fact">
          <span>When</span>
          <strong>{when}</strong>
        </div>
        <div className="a-note-fact">
          <span>{item.kind === "task" ? "Assigned to" : "Type"}</span>
          <strong>
            {item.kind === "task" ? (item.assignee ?? "Unassigned") : category}
            {item.kind === "task" && item.turnOwner ? ` · covering for ${firstNameOf(item.turnOwner)}` : ""}
          </strong>
        </div>
        {item.kind === "task" ? (
          <div className="a-note-fact">
            <span>Repeats</span>
            <strong>{repeat}</strong>
          </div>
        ) : null}
        {item.kind === "task" && item.status === "open" && (nextName || nextDate) ? (
          <div className="a-note-fact">
            <span>Next</span>
            <strong>
              {nextName || "Same person"}
              {nextDate ? ` · ${operationDateFormatter.format(dateFromIso(nextDate))}` : ""}
            </strong>
          </div>
        ) : null}
        {item.kind === "task" && item.lastDone ? (
          <div className="a-note-fact">
            <span>Last done</span>
            <strong>{lastDoneLine(item.lastDone)}</strong>
          </div>
        ) : null}
        <div className="a-note-fact">
          <span>Visible to</span>
          <strong>Everyone in this commune</strong>
        </div>
      </div>
      {item.notes ? (
        <p className="a-window-note operation-notes">{item.notes}</p>
      ) : null}
      {item.rotation?.length ? (
        <div className="ops-rotation" style={{ margin: "0 0 16px" }}>
          {item.rotation.map((name, index) => (
            <span key={index}>
              {index ? <i /> : null}
              <em className={holdsTurn(item, index) ? "is-on" : undefined}>
                {firstNameOf(name)}
              </em>
            </span>
          ))}
        </div>
      ) : null}
      {error ? <p className="a-form-error" role="alert">{error}</p> : null}
      {message ? <p className="a-window-note" role="status">{message}</p> : null}
      <OccurrenceHistory
        history={item.history ?? []}
        undoId={item.undoOccurrenceId ?? null}
        nameOf={(userId) => personName(userId, "A former member")}
        disabled={mutationPending}
        onUndo={(occurrenceId) => run(() => undoOperation(occurrenceId), "Undone. The task is back as it was.")}
      />
      {panel === "doneby" ? (
        <DoneByChoice
          className="operation-panel"
          holder={item.assignee ?? ""}
          title={item.title}
          disabled={mutationPending}
          onChoose={(doneBy) => {
            const holder = firstNameOf(item.assignee) || "them";
            run(() => toggleOperation(item.id, doneBy),
              `${doneBy === "assignee" ? `Marked done for ${holder}` : `Marked done, covering ${holder}`}. You can undo this in History.`);
          }}
          onCancel={() => setPanel("")}
        />
      ) : null}
      {panel === "skip" ? (
        <div className="operation-delete operation-panel">
          <p>Move this on a week? {firstNameOf(item.assignee) || "Whoever has it"} keeps it.</p>
          <div className="a-field">
            <label htmlFor="operation-skip-reason">Reason (optional)</label>
            <input
              id="operation-skip-reason"
              value={reason}
              maxLength={OCCURRENCE_REASON_MAX}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Bins not collected this week"
            />
          </div>
          <div className="a-field-row">
            <button className="a-btn ghost" type="button" onClick={() => setPanel("")}>
              Cancel
            </button>
            <button
              className="a-btn"
              type="button"
              disabled={mutationPending}
              onClick={() => run(() => skipOperation(item.id, reason), "Moved on a week. You can undo this in History.")}
            >
              Skip a week
            </button>
          </div>
        </div>
      ) : null}
      {panel === "handover" ? (
        <div className="operation-delete operation-panel">
          <p>
            {handoverLead}
          </p>
          <div className="a-field">
            <label htmlFor="operation-hand-to">Hand to</label>
            <select id="operation-hand-to" value={handTo} onChange={(event) => setHandTo(event.target.value)}>
              <option value="">Choose someone</option>
              {handTargets.map((member) => (
                <option key={member.userId} value={member.userId}>
                  {member.userId === you.id ? `${member.name} · You` : member.name}
                  {member.userId === item.turnOwnerId ? " · their turn" : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="a-field">
            <label htmlFor="operation-handover-reason">Reason (optional)</label>
            <input
              id="operation-handover-reason"
              value={reason}
              maxLength={OCCURRENCE_REASON_MAX}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Away this weekend"
            />
          </div>
          <div className="a-field-row">
            <button className="a-btn ghost" type="button" onClick={() => setPanel("")}>
              Cancel
            </button>
            <button
              className="a-btn"
              type="button"
              disabled={mutationPending || !handTo}
              onClick={() => {
                const name = firstNameOf(hub.members.find((member) => member.userId === handTo)?.name) || "them";
                run(() => handOverOperation(item.id, handTo, reason), `Handed to ${name}. You can undo this in History.`);
              }}
            >
              Hand over
            </button>
          </div>
        </div>
      ) : null}
      {/* Remove sits at the top left of the window, away from Done and Edit. */}
      {canRemove && !confirmDelete && removeSlot ? createPortal(
        <button className="operation-remove" type="button" onClick={() => setConfirmDelete(true)}>
          Remove
        </button>, removeSlot) : null}
      {confirmDelete ? (
        <div className="operation-delete">
          <p>Remove this from the calendar? It won’t come back.</p>
          <div className="a-field-row">
            <button
              className="a-btn ghost"
              type="button"
              onClick={() => setConfirmDelete(false)}
            >
              Keep it
            </button>
            <button
              className="a-btn danger"
              type="button"
              disabled={mutationPending}
              onClick={() => void removeOperation(item.id).catch((failure) => {
                const result = commandFailure(failure, "Could not remove item");
                // Removing twice is harmless, so trying again is safe.
                setError(result.rejected ? result.message : "We could not confirm whether this was removed. Check your connection and try again.");
              })}
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        <div className="a-field-row operation-actions">
          <button
            className={cx("a-btn", item.kind === "task" && "ghost")}
            type="button"
            onClick={() => go("operation-edit", { operation: item.id })}
          >
            Edit
          </button>
          {item.kind === "task" && item.status === "open" && handTargets.length ? (
            <button
              className="a-btn ghost"
              type="button"
              disabled={mutationPending}
              aria-expanded={panel === "handover"}
              onClick={() => openPanel("handover")}
            >
              Hand over
            </button>
          ) : null}
          {item.kind === "task" && item.status === "open" && item.repeat !== "none" ? (
            <button
              className="a-btn ghost"
              type="button"
              disabled={mutationPending}
              aria-label="Skip a week"
              aria-expanded={panel === "skip"}
              onClick={() => openPanel("skip")}
            >
              <span className="operation-label-long">Skip a week</span>
              <span className="operation-label-short">Skip</span>
            </button>
          ) : null}
          {item.kind === "task" ? (
            <button
              className="a-btn"
              type="button"
              disabled={mutationPending}
              aria-expanded={needsDoneBy(item, you.id) ? panel === "doneby" : undefined}
              onClick={() => needsDoneBy(item, you.id)
                ? openPanel("doneby")
                : run(() => toggleOperation(item.id), item.status === "done" ? "Reopened." : "Marked done. You can undo this in History.")}
            >
              {item.status === "done" ? "Mark open" : "Done"}
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}

const OCCURRENCE_VERB: Record<OperationOccurrence["action"], string> = {
  completed: "Completed", skipped: "Skipped", reopened: "Reopened", handed_over: "Handed over",
};
/** The database keeps a reason to 200 characters. */
const OCCURRENCE_REASON_MAX = 200;

/**
 * Who did it, and who marked it when that was someone else: "Ama, marked by
 * Ben", or "Ben, covering Ama". Entries before 0041 name who pressed it.
 */
function doneByLine(entry: OperationOccurrence, nameOf: (userId: string) => string): string {
  const actor = nameOf(entry.actorId);
  if (entry.action !== "completed" || !entry.doneById) return actor;
  if (entry.doneById !== entry.actorId) return `${nameOf(entry.doneById)}, marked by ${actor}`;
  return entry.assigneeId && entry.assigneeId !== entry.actorId && entry.assignee
    ? `${actor}, covering ${firstNameOf(entry.assignee)}` : actor;
}

/** "Ama Owusu · 4 Oct · marked by Ben", "Ben · 4 Oct · covering Ama". */
function lastDoneLine(lastDone: NonNullable<OperationItem["lastDone"]>): string {
  return [lastDone.by, formatDay(lastDone.date),
    lastDone.markedBy ? `marked by ${firstNameOf(lastDone.markedBy)}` : "",
    lastDone.covering ? `covering ${firstNameOf(lastDone.covering)}` : ""].filter(Boolean).join(" · ");
}

/** What happened to each occurrence, newest first. Only the latest can be undone. */
function OccurrenceHistory({ history, undoId, nameOf, disabled, onUndo }: {
  history: OperationOccurrence[]; undoId: string | null; nameOf: (userId: string) => string;
  disabled: boolean; onUndo: (occurrenceId: string) => void;
}) {
  if (!history.length) return null;
  return (
    <details className="c-contribution-history operation-history" open={Boolean(undoId)}>
      <summary>History · {history.length} {history.length === 1 ? "entry" : "entries"}</summary>
      {history.map((entry) => (
        <div key={entry.id} className={entry.undoneAt ? "is-undone" : undefined}>
          <span>
            <strong>{OCCURRENCE_VERB[entry.action]}</strong> by {doneByLine(entry, nameOf)} on {formatDay(entry.actedOn)}
            {entry.action === "completed" || entry.action === "skipped" ? ` · was due ${formatDay(entry.dueOn)}${entry.assignee ? ` with ${firstNameOf(entry.assignee)}` : ""}` : ""}
            {entry.action === "completed" && entry.nextDate !== entry.dueOn
              ? ` · next ${formatDay(entry.nextDate)}${entry.nextAssignee ? ` with ${firstNameOf(entry.nextAssignee)}` : ""}` : ""}
            {entry.action === "skipped" ? ` · moved to ${formatDay(entry.nextDate)}` : ""}
            {entry.action === "handed_over" && entry.nextAssignee ? ` · to ${firstNameOf(entry.nextAssignee)}` : ""}
            {entry.reason ? ` · “${entry.reason}”` : ""}
            {entry.undoneAt ? <em> · Undone by {nameOf(entry.undoneBy ?? "")}</em> : null}
          </span>
          {entry.id === undoId ? (
            <button className="a-btn ghost" type="button" disabled={disabled} onClick={() => onUndo(entry.id)}>Undo</button>
          ) : null}
        </div>
      ))}
    </details>
  );
}

/** One tap to fill in the chores most homes share, as the phone app offers them. */
const COMMON_CHORES = ["Put the bins out", "Hoover", "Clean the bathroom", "Clean the kitchen", "Take the recycling out", "Food shop"];

export function OperationNew({ onKind }: { onKind: (kind: OperationKind) => void }) {
  const { addOperation, closeWindow, go } = useApp();
  // One id for this form: an add retried after an unconfirmed save returns
  // what it already added rather than a second copy.
  const requestId = useRef(newRequestId());
  return (
    <OperationForm
      onKind={onKind}
      onCancel={closeWindow}
      onSave={async (item) => {
        const id = await addOperation(item, requestId.current);
        go("operation", { operation: id });
      }}
    />
  );
}

export function OperationEdit() {
  const { closeWindow, go, selectedOperation, updateOperation } = useApp();
  // The version this edit builds on. A completion, skip or handover since
  // makes it stale, so it cannot put back an older date or person.
  const [baseVersion, setBaseVersion] = useState(selectedOperation?.version);
  // What this form last sent. A save whose reply was lost still arrives with
  // a later refresh as the next version, and that is this person's own change.
  const [submitted, setSubmitted] = useState<NewOperation | null>(null);
  // Loading the latest starts the form again from what is saved now.
  const [reloads, setReloads] = useState(0);
  if (!selectedOperation) {
    return (
      <section className="a-window">
        <p className="a-window-note">That schedule item isn’t here.</p>
        <div className="a-field-row">
          <button className="a-btn" type="button" onClick={closeWindow}>
            Close
          </button>
        </div>
      </section>
    );
  }
  const changed = baseVersion !== undefined && selectedOperation.version !== baseVersion;
  const ownSave = changed && submitted !== null && holdsEdit(selectedOperation, submitted);
  return (
    <OperationForm
      key={reloads}
      item={selectedOperation}
      submitLabel="Save changes"
      stale={changed && !ownSave}
      saved={ownSave}
      onReload={() => {
        setBaseVersion(selectedOperation.version);
        setSubmitted(null);
        setReloads((count) => count + 1);
      }}
      onCancel={() => go("operation", { operation: selectedOperation.id })}
      onSave={async (next) => {
        // After this person's own save went through, the next one builds on it.
        const expected = ownSave ? selectedOperation.version : baseVersion;
        setBaseVersion(expected);
        setSubmitted(next);
        await updateOperation(selectedOperation.id, next, expected);
        go("operation", { operation: selectedOperation.id });
      }}
    />
  );
}

function OperationForm({
  item,
  submitLabel,
  onKind,
  stale = false,
  saved = false,
  onReload,
  onCancel,
  onSave,
}: {
  item?: OperationItem;
  submitLabel?: string;
  /** Told what is being added, so the sheet's title can say so. */
  onKind?: (kind: OperationKind) => void;
  /** Changed since this form opened, by someone else. */
  stale?: boolean;
  /** The latest saved version is this form's own last save. */
  saved?: boolean;
  onReload?: () => void;
  onCancel: () => void;
  onSave: (item: NewOperation) => Promise<void>;
}) {
  const { hub, operationDate, operationTime, you } = useApp();
  const [kind, setKind] = useState<OperationKind>(item?.kind ?? "task");
  const [category, setCategory] = useState<OperationCategory>(
    item && item.kind === "event" ? item.category : "delivery",
  );
  const [title, setTitle] = useState(item?.title ?? "");
  const [date, setDate] = useState(item?.date ?? (operationDate || todayIso()));
  const [allDay, setAllDay] = useState(
    item ? item.allDay : !operationTime,
  );
  const [time, setTime] = useState(
    item?.time ?? (operationTime || "09:00"),
  );
  // People are chosen by member id, so two members with one name stay apart.
  const [assigneeId, setAssigneeId] = useState(
    item ? item.assigneeId ?? "" : you.id,
  );
  // Something new that repeats is taken in turns by everyone, starting with you, unless you say otherwise.
  const [takingTurns, setTakingTurns] = useState(item ? (item.rotationIds?.length ?? item.rotation?.length ?? 0) > 0 : hub.members.length > 1);
  const [choosingTurns, setChoosingTurns] = useState(false);
  const [picking, setPicking] = useState(false);
  const [rotationIds, setRotationIds] = useState<string[]>(() => {
    if (!item) return hub.members.map((member) => member.userId);
    if (item?.rotationIds?.length) return item.rotationIds;
    // A task saved before ids existed: keep names that match one member.
    return (item?.rotation ?? []).flatMap((name) => {
      const matches = hub.members.filter((member) => member.name === name);
      return matches.length === 1 ? [matches[0].userId] : [];
    });
  });
  // While someone covers a turn, the person whose turn it is stays fixed in
  // the rotation and the cover does not join it. Choosing someone else ends
  // the cover.
  const coveredFor = item?.turnOwnerId && assigneeId === item.assigneeId ? item.turnOwnerId : "";
  const turnHolder = coveredFor || assigneeId;
  // The person whose turn it is always takes a turn; list order is turn order.
  const turns = hub.members
    .map((member) => member.userId)
    .filter((id) => id === turnHolder || rotationIds.includes(id));
  const [repeat, setRepeat] = useState<NewOperation["repeat"]>(
    item ? item.repeat ?? "none" : "weekly",
  );
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const { setError, message } = useFormError();
  const titleMissing = attempted && !title.trim();
  const dateMissing = attempted && !date;

  function chooseKind(next: OperationKind) {
    setKind(next);
    onKind?.(next);
    // An event usually has a time; a chore rarely does.
    if (!operationTime && !item?.time) setAllDay(next === "task");
  }

  function chooseWho(next: string) {
    if (next === "turns") {
      setTakingTurns(true);
      setRotationIds(hub.members.map((member) => member.userId));
      if (!assigneeId) setAssigneeId(item?.assigneeId || you.id);
      return;
    }
    setTakingTurns(false);
    setAssigneeId(next === "anyone" ? "" : next);
  }

  function chooseRepeat(next: "none" | "weekly" | "monthly") {
    setRepeat(next);
    // A one-off can't be taken in turns: it stays with whoever has it now.
    if (next === "none") setTakingTurns(false);
  }

  async function save() {
    setAttempted(true);
    if (!title.trim() || !date) {
      // The first field to fix takes focus.
      if (!title.trim()) document.getElementById("operation-title")?.focus();
      else document.getElementById("operation-date")?.focus();
      return;
    }
    if (stale) return;
    setBusy(true);
    setError("");
    try {
      await onSave({
        kind,
        category: kind === "task" ? "chore" : category,
        title: title.trim(),
        date,
        time: allDay ? undefined : time,
        allDay,
        assigneeId: kind === "task" ? assigneeId || null : null,
        rotationIds:
          kind === "task" && takingTurns && repeat !== "none" && assigneeId && turns.length > 1
            ? turns
            : null,
        repeat: kind === "task" ? repeat : "none",
        notes: notes.trim(),
      });
    } catch (failure) {
      const result = commandFailure(failure, "Could not save item");
      setError(!result.rejected ? UNCERTAIN_RETRY_SAFE
        : /already used for a different/i.test(result.message)
          ? "An earlier attempt may already have been saved. Close this and check Chores before trying again."
          : result.message);
    } finally {
      setBusy(false);
    }
  }

  const today = todayIso();
  const saturday = nextSaturday(today);
  const days: Array<[string, string]> = [[today, "Today"], [addDays(today, 1), "Tomorrow"], [saturday, `Sat ${formatReminderDay(saturday).replace(/^Sat\w* /, "")}`], [addDays(today, 7), "In a week"]];
  const listed = days.some(([day]) => day === date);
  const chore = kind === "task";
  const canTakeTurns = chore && repeat !== "none" && hub.members.length > 1;
  const everyone = canTakeTurns && turns.length === hub.members.length;
  const nameOf = (userId: string) => userId === you.id ? "You" : firstNameOf(hub.members.find((member) => member.userId === userId)?.name ?? "");

  return (
    <form className="c-sheet-form" noValidate onSubmit={(event) => { event.preventDefault(); if (!busy) void save(); }}>
      <SheetField id="operation-title" label={chore ? "What needs doing" : "What’s happening"}
        problem={titleMissing ? <p className="field-error" id="operation-title-error">{chore ? "Say what needs doing." : "Say what’s happening."}</p> : null}>
        <input id="operation-title" type="text" value={title} maxLength={LIMITS.operationTitle} aria-invalid={titleMissing || undefined}
          aria-describedby={titleMissing ? "operation-title-error" : undefined} onChange={(event) => setTitle(event.target.value)}
          placeholder={chore ? "Put the bins out" : "Plumber visit"} />
      </SheetField>
      {chore && !item && !title.trim() ? <div className="c-pill-choice" role="group" aria-label="Common chores"><div className="c-pills">
        {COMMON_CHORES.map((name) => <button key={name} className="c-pill" type="button" onClick={() => setTitle(name)}>{name}</button>)}
      </div></div> : null}

      {chore ? <PillChoice label="Whose job" value={takingTurns ? "turns" : assigneeId || "anyone"} onChange={chooseWho}
        options={[...(canTakeTurns ? [["turns", "Take turns"] as const] : []), ["anyone", "Anyone"] as const,
          ...hub.members.map((member) => [member.userId, nameOf(member.userId)] as const)]}
        hint={takingTurns && everyone && !choosingTurns ? <>{coveredFor || turnHolder !== you.id ? `Everyone takes a turn. ${nameOf(turnHolder)} ${turnHolder === you.id ? "have" : "has"} it now.` : "Everyone takes a turn, starting with you."}{" "}
          <button className="r-link is-quiet" type="button" onClick={() => setChoosingTurns(true)}>Choose who</button></> : undefined} />
        : <PillChoice label="What kind" options={OPERATION_CATEGORIES} value={category} onChange={setCategory} />}
      {takingTurns && (choosingTurns || !everyone) ? (
        <fieldset className="operation-turns r-panel">
          <legend className="c-visually-hidden">Takes turns</legend>
          {hub.members.map((member) => {
            const holder = member.userId === turnHolder;
            const position = turns.indexOf(member.userId);
            return (
              <label className="operation-turn" key={member.userId}>
                <Face userId={member.userId} name={member.name} size={32} />
                <span className="operation-turn-name">{member.userId === you.id ? <>You<span className="c-visually-hidden">, {member.name}</span></> : member.name}</span>
                <span className="operation-turn-note">{holder ? (coveredFor ? "Their turn now, covered" : "Has it now") : position >= 0 ? `Turn ${position + 1}` : ""}</span>
                <input type="checkbox" checked={position >= 0} disabled={holder}
                  onChange={(event) => setRotationIds(event.target.checked ? [...turns, member.userId] : turns.filter((id) => id !== member.userId))} />
              </label>
            );
          })}
        </fieldset>
      ) : null}

      <PillChoice label={chore ? item ? "Next due" : "First due" : "When"} value={picking || !listed ? "pick" : date}
        onChange={(next) => { setPicking(next === "pick"); if (next !== "pick") setDate(next); }}
        options={[...days, ["pick", <><Calendar size={14} aria-hidden="true" /> {listed || !date ? "Pick a date" : formatReminderDay(date)}</>]]} />
      {picking || !listed ? <SheetField id="operation-date" label="Date" half={!allDay} problem={dateMissing ? <p className="field-error" id="operation-date-error">Choose a date.</p> : null}>
        <input id="operation-date" type="date" value={date} aria-invalid={dateMissing || undefined} aria-describedby={dateMissing ? "operation-date-error" : undefined}
          onChange={(event) => { setPicking(true); setDate(event.target.value); }} />
      </SheetField> : null}
      {allDay ? null : <SheetField id="operation-time" label="Time" half={picking || !listed}>
        <input id="operation-time" type="time" value={time} onChange={(event) => setTime(event.target.value)} />
      </SheetField>}

      {chore ? <PillChoice label="Repeats" value={repeat ?? "none"} onChange={chooseRepeat}
        options={[["weekly", "Every week"], ["monthly", "Every month"], ["none", "Just once"]]} /> : null}

      <SheetField id="operation-notes" label="Anything to know" optional>
        <textarea id="operation-notes" rows={3} value={notes} maxLength={LIMITS.operationNotes} onChange={(event) => setNotes(event.target.value)}
          placeholder={chore ? "Recycling goes in the blue bin, flattened." : "Who to let in, and where the stopcock is."} />
      </SheetField>
      <div className="c-sheet-more">
        <button className="r-link is-quiet" type="button" onClick={() => setAllDay(!allDay)}>{allDay ? "Add a time" : "No set time"}</button>
        <button className="r-link is-quiet" type="button" onClick={() => chooseKind(chore ? "event" : "task")}>{chore ? "It’s an event, not a chore" : "It’s a chore, not an event"}</button>
      </div>

      {stale && !busy ? (
        <div className="operation-delete operation-panel" role="alert">
          <p>
            This {item?.kind === "event" ? "event" : "chore"} changed while you were editing, and nothing here has been saved.
            Load the latest details, then make your change again.
          </p>
          <div className="a-field-row">
            <button className="r-btn is-secondary" type="button" onClick={onReload}>
              Load the latest details
            </button>
          </div>
        </div>
      ) : saved && !busy ? (
        // It settles the doubt an unconfirmed save left behind.
        <p className="r-note" role="status">Your last save went through.</p>
      ) : message()}
      <SheetFoot label={submitLabel ?? (chore ? "Add chore" : "Add event")} busy={busy} disabled={stale} onCancel={onCancel} />
    </form>
  );
}

/** The next Saturday after today, never today itself. */
function nextSaturday(today: string): string {
  return addDays(today, (6 - dateFromIso(today).getDay() + 7) % 7 || 7);
}

function formatOperationDate(date: string, time?: string): string {
  const formatted = operationDateFormatter.format(dateFromIso(date));
  return time ? `${formatted} · ${time}` : `${formatted} · All day`;
}
