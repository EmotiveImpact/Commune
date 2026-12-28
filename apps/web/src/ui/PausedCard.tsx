import { useApp } from "../state";
import { pausedNotice } from "../data/plans";
import { PLANS_OPEN, showYourPlan, usePlan } from "./PlanCard";
import { RowButton } from "./rows";
import "./paused.css";

/**
 * Home's card for a commune that is paused because nobody pays for it: why,
 * and the host's way to start it again. Asks only once plans are sold on the
 * web, since nothing is paused before then, or when a landlord pays for this
 * commune, whose bills can start earlier.
 */
export function PausedCard({ communeId, open = PLANS_OPEN }: { communeId: string; open?: boolean }) {
  const { session, go, landlords } = useApp();
  const { loaded } = usePlan(open || landlords[communeId] ? session?.userId : undefined, communeId);
  const notice = pausedNotice(loaded?.commune ?? null);
  if (!notice) return null;
  return (
    <section className="r-panel c-paused" aria-labelledby="paused-title">
      <div>
        <h2 id="paused-title">{notice.title}</h2>
        <p>{notice.line}</p>
      </div>
      {loaded?.commune?.youAreHost && loaded.commune.paused !== "sponsor" ? <RowButton onClick={() => { go("settings"); showYourPlan(); }}>See plans</RowButton> : null}
    </section>
  );
}
