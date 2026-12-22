import { useState } from "react";
import { Check } from "lucide-react";
import { useApp } from "../state";
import { needsDoneBy, taskDoneCopy, type DoneBy, type OperationItem } from "../data/operations";
import { FORMER_MEMBER, firstName } from "../data/words";
import { DoneByChoice } from "./DoneByChoice";
import { showToast } from "./Toast";
import { Face, Row, RowButton, State } from "./rows";

/** Ticking a chore off and taking one nobody has, from any list, in whichever commune it is. */
export function useTaskActions() {
  const { toggleOperation, undoOperation, handOverOperation, you, session } = useApp();
  const me = session?.userId ?? you.id;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run<T>(action: () => Promise<T>, failed: string): Promise<T | undefined> {
    if (busy) return undefined;
    setBusy(true); setError("");
    try {
      return await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : failed);
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return {
    busy, error, me,
    async done(item: OperationItem, communeId: string, doneBy?: DoneBy) {
      const result = await run(() => toggleOperation(item.id, doneBy, { communeId, date: item.date }), "Could not update the task. Please try again.");
      if (result) showToast({ text: taskDoneCopy(item, doneBy, result), action: { label: "Undo", busyLabel: "Undoing…", undo: true, run: () => undo(result.occurrenceId, communeId, item.id) } });
    },
    async take(item: OperationItem, communeId: string) {
      // Taking a task nobody holds is a handover to yourself, checked against the task as it was seen.
      const result = await run(() => handOverOperation(item.id, me, undefined, { communeId, date: item.date, assigneeId: null }), "Could not take this task. Try again.");
      if (result) showToast({ text: `${item.title} is yours now. Open the task to undo this.` });
    },
  };
  async function undo(occurrenceId: string, communeId: string, taskId: string) {
    try {
      await undoOperation(occurrenceId, communeId);
      showToast({ text: "Undone. The task is back as it was." });
      // Undo's own button has gone, so focus goes back to the one that ticked the task off.
      window.setTimeout(() => {
        if (document.activeElement === document.body) document.querySelector<HTMLElement>(`[data-task-done="${CSS.escape(taskId)}"]`)?.focus();
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not undo that. Please try again.");
    }
  }
}

/**
 * A chore: whose it is, when, and a box to tick. Someone else's asks who did
 * it first, and one nobody has can be taken.
 */
export function TaskRow({ communeId, operationId, meta, late = false, tinted = false }: {
  communeId: string; operationId: string;
  /** The words under the title. */
  meta: string; late?: boolean;
  /** The Hub's week tints a late chore; a mixed list only reddens its words. */
  tinted?: boolean;
}) {
  const { go, snapshots } = useApp();
  const task = useTaskActions();
  const [asking, setAsking] = useState(false);
  const snapshot = snapshots[communeId];
  const item = snapshot?.operations?.find((entry) => entry.id === operationId);
  if (!item) return null;
  const holder = item.assigneeId ? snapshot.members.find((member) => member.userId === item.assigneeId)?.name ?? FORMER_MEMBER : item.assignee ?? "";
  const open = item.kind === "task" && item.status === "open";
  return <Row left={<Face userId={item.assigneeId} name={holder} size={36} communeId={communeId} />}
    title={item.title} late={tinted && late} onOpen={() => go("operation", { hub: communeId, operation: item.id })}
    meta={<>{late ? <State text={meta} tone="late" /> : <span>{meta}</span>}{task.error ? <span className="r-stand is-late" role="alert">{task.error}</span> : null}</>}
    right={open ? <label className="r-tick">
      <input type="checkbox" data-task-done={item.id} checked={task.busy} disabled={task.busy} onChange={() => needsDoneBy(item, task.me) ? setAsking((value) => !value) : void task.done(item, communeId)} />
      {task.busy ? <Check size={16} strokeWidth={3} aria-hidden="true" /> : null}
      <span className="c-visually-hidden">Mark {item.title} done</span>
    </label> : null}>
    {asking ? <DoneByChoice holder={firstName(holder)} title={item.title} disabled={task.busy} onCancel={() => setAsking(false)}
      onChoose={(doneBy) => { setAsking(false); void task.done(item, communeId, doneBy); }} />
      : open && !item.assigneeId && !item.assignee ? <RowButton disabled={task.busy} onClick={() => void task.take(item, communeId)} aria-label={`I’ll do ${item.title}`}>I’ll do it</RowButton> : null}
  </Row>;
}
