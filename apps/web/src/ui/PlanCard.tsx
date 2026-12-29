import { useEffect, useState } from "react";
import { api } from "../live/api";
import { todayIso } from "../data/operations";
import {
  PLAN_LIST, parseCommunePlan, parseHostRecord, peopleLine, planCard, webPurchaseUrl,
  pausedNotice, type CommunePlan, type HostRecord, type PlanId,
} from "../data/plans";
import { cx } from "./cx";

type Loaded = { host: HostRecord; commune: CommunePlan | null };

/** The host's plan and the open commune's cover, or null until both load. */
export function usePlan(userId: string | undefined, communeId: string | undefined) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!userId) return;
    let current = true;
    setLoaded(null);
    setFailed(false);
    Promise.all([
      api<unknown>("/plan").then(parseHostRecord),
      communeId ? api<unknown>(`/communes/${encodeURIComponent(communeId)}/plan`).then(parseCommunePlan) : Promise.resolve(null),
    ]).then(
      ([host, commune]) => { if (current) setLoaded({ host, commune }); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [userId, communeId]);
  return { loaded, failed };
}

const LINKS = {
  withFreeWeek: import.meta.env.VITE_REVENUECAT_WEB_LINK,
  returning: import.meta.env.VITE_REVENUECAT_WEB_LINK_RETURNING,
};

/**
 * Whether plans are sold on the web yet: only once the build has RevenueCat's
 * web purchase link. Until then Settings says early access costs nothing.
 */
export const PLANS_OPEN = Boolean(LINKS.withFreeWeek?.trim());

/** Lands on the plan card once Settings is up: it sits partway down. */
export function showYourPlan() {
  requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById("your-plan")?.scrollIntoView({ block: "center" })));
}

/**
 * Settings' plan card. Commune never takes the payment: "Start" opens
 * RevenueCat's payment page, and the plan shows here once the store's event
 * reaches the database.
 */
export function PlanCard({ userId, email, communeId, people, places }: {
  userId: string | undefined; email: string | null; communeId: string | undefined; people: number; places: number;
}) {
  const { loaded, failed } = usePlan(userId, communeId);
  const [pick, setPick] = useState<PlanId>("standard");
  if (failed) {
    return (
      <div id="your-plan" className="r-panel a-plan">
        <p className="r-kicker">Plan</p>
        <p className="a-plan-lede">Your plan couldn’t be loaded. Reload to try again.</p>
      </div>
    );
  }
  if (!loaded) {
    return (
      <div id="your-plan" className="r-panel a-plan" aria-busy="true">
        <p className="r-kicker">Plan</p>
        <p className="a-plan-lede">Loading your plan…</p>
      </div>
    );
  }
  const card = planCard(loaded.host, loaded.commune, todayIso());
  const paused = pausedNotice(loaded.commune);
  const chosen = PLAN_LIST.find((p) => p.id === pick)!;
  const url = card.canBuy && userId ? webPurchaseUrl(LINKS, userId, email, pick, card.freeWeek) : null;
  return (
    <div id="your-plan" className="r-panel a-plan">
      <p className="r-kicker">{card.kicker}</p>
      <h2 className="a-plan-name">{card.title}</h2>
      <p className="a-plan-lede">{card.lede}</p>
      {card.canBuy ? (
        <>
          <div className="a-plan-pick" role="radiogroup" aria-label="Plan">
            {PLAN_LIST.map((plan) => (
              <button
                key={plan.id}
                type="button"
                role="radio"
                aria-checked={pick === plan.id}
                className={cx("a-plan-opt", pick === plan.id && "is-on")}
                onClick={() => setPick(plan.id)}
              >
                <span className="a-plan-opt-head">
                  <strong>{plan.name}</strong>
                  <span className="a-plan-opt-price">£{plan.gbp}<small> a month</small></span>
                </span>
                <span className="a-plan-opt-line">{plan.line}</span>
              </button>
            ))}
          </div>
          {url ? (
            <a className="r-btn is-primary is-md a-plan-go" href={url} rel="noopener">
              {card.freeWeek ? `Try ${chosen.name} free` : `Start ${chosen.name}`}
            </a>
          ) : (
            <p className="r-note">Plans open on the web soon. You can start one in the Commune phone app.</p>
          )}
        </>
      ) : null}
      <div className="a-plan-meta">
        <span>{peopleLine(loaded.commune, people)}</span>
        <span>{places} {places === 1 ? "commune" : "communes"}</span>
      </div>
      {loaded.commune?.paused === "over" && loaded.commune.youAreHost && paused ? <p className="r-note">{paused.title}. {paused.line}</p> : null}
      {card.note ? <p className="r-note">{card.note}</p> : null}
    </div>
  );
}
