import { useMemo } from "react";
import { useApp } from "../state";
import { todayIso } from "../data/operations";
import { needs, oweTotals, owedTotals, recorded, settle, waiting } from "../data/standing";
import { reminderEligibility } from "../data/reminders";
import type { Snapshot } from "../live/model";

/**
 * Where the signed-in person stands across every commune that has loaded, or
 * in one of them. The same figures as the phone app, from the records the app
 * already holds.
 */
export function useStanding(communeId?: string) {
  const { snapshots, places, session, reminderUsage, sentReminders } = useApp();
  const viewer = session?.userId ?? "";
  const today = todayIso();
  const held = useMemo(() => places.map((place) => snapshots[place.id])
    .filter((snapshot): snapshot is Snapshot => Boolean(snapshot) && (!communeId || snapshot.commune.id === communeId)), [places, snapshots, communeId]);
  return useMemo(() => {
    const toDo = needs(held, viewer, today);
    // Whether each person can be nudged today is the reminder rules' answer.
    const others = waiting(held, viewer, today).map((entry) => {
      const targets = snapshots[entry.communeId]?.reminderTargets ?? [];
      return { ...entry, debtors: entry.debtors.map((debtor) => ({ ...debtor,
        canNudge: !debtor.pending && reminderEligibility({ kind: "nudge", recipientId: debtor.userId, usage: reminderUsage, sent: sentReminders,
          dueOn: entry.dueOn, target: targets.find((target) => target.kind === "nudge" && target.sourceId === debtor.shareId) }).canSend })) };
    });
    return {
      viewer, today, snapshots: held, needs: toDo, waiting: others, recorded: recorded(held, viewer),
      settle: settle(toDo, others), owe: oweTotals(toDo), owed: owedTotals(others),
    };
  }, [held, viewer, today, snapshots, reminderUsage, sentReminders]);
}
export type StandingNow = ReturnType<typeof useStanding>;
