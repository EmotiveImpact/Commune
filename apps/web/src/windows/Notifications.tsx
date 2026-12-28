import { useEffect, useState } from "react";
import { BellOff, CreditCard, KeyRound } from "lucide-react";
import { formatMoney } from "@commune/core";
import { useApp } from "../state";
import type { Notification, UnreadNotice } from "../live/model";
import { noticeOn } from "../features";
import { isoFromDate } from "../data/operations";
import { feedTime, firstName } from "../data/words";
import { Face, Row, RowButton, RowList } from "../ui/rows";
import { ConfirmRow, useMoneyActions } from "../ui/MoneyRows";
import { showYourPlan } from "../ui/PlanCard";
import { useStanding } from "../ui/useStanding";

/** Notices about your own plan (0055), rather than something another person did. */
type PlanKind = "trial-ending" | "commune-pausing";
const aboutPlan = (kind: Notification["kind"]): kind is PlanKind => kind === "trial-ending" || kind === "commune-pausing";

/** From the landlord who pays for the commune (0057, 0058): its title and detail say it all too. */
type HomeKind = Extract<Notification["kind"], `home-${string}`>;
const aboutHome = (kind: Notification["kind"]): kind is HomeKind => kind.startsWith("home-");

/** What happened, in a few words under its title, so the button fits on the right. */
const WORDS: Record<Exclude<Notification["kind"], PlanKind | HomeKind>, (name: string, amount: string) => string> = {
  "nudge": (name) => `${name} nudged you`,
  "chase": (name) => `${name} reminded you`,
  "payment-reported": (name, amount) => `Sent by ${name}${amount ? ` · ${amount}` : ""}`,
  "payment-confirmed": (name, amount) => `${name} confirmed your ${amount || "payment"}`,
  "payment-declined": (name, amount) => `${name} hasn’t received ${amount || "it"} yet`,
  "receipt-reversed": (name, amount) => `${name} reversed ${amount || "a payment"}`,
  "expense-corrected": (name, amount) => `${name} corrected it${amount ? ` · your share is ${amount}` : ""}`,
  "expense-voided": (name) => `${name} voided it`,
  "pledge-changed": (name) => `${name} changed your pledge`,
  "pledge-cancelled": (name, amount) => `${name} cancelled your ${amount ? `${amount} ` : ""}pledge`,
};

type Item = { notice: UnreadNotice; communeId: string; place: string; currency: Parameters<typeof formatMoney>[1]; sender: string };

/**
 * Notifications, as the phone app has them (apps/native/app/notifications.tsx):
 * payments waiting for you first, then today and earlier, each with the thing
 * you would do next. This commune's own come with its record; the unread ones
 * from your other communes are asked for when it opens.
 */
export function Notifications() {
  const { go, hub, places, funds, notifications, noticeCounts, markNotificationRead, loadUnreadNotices, personName } = useApp();
  const now = useStanding();
  const act = useMoneyActions();
  const [error, setError] = useState("");
  const others = places.filter((place) => place.id !== hub.id && (noticeCounts[place.id] ?? 0) > 0);
  // Read again whenever another commune's count changes while this is open.
  const othersKey = others.map((place) => `${place.id}:${noticeCounts[place.id]}`).join(",");
  const [elsewhere, setElsewhere] = useState<UnreadNotice[] | null>(null);
  const [elsewhereError, setElsewhereError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!othersKey) return;
    let live = true;
    setElsewhereError("");
    loadUnreadNotices()
      .then((notices) => { if (live) setElsewhere(notices); })
      .catch((cause: unknown) => {
        if (live) setElsewhereError(cause instanceof Error ? cause.message : "Notifications from your other communes couldn’t be loaded.");
      });
    return () => { live = false; };
  }, [othersKey, attempt, loadUnreadNotices]);

  const sent = now.waiting.filter((entry) => entry.debtors.some((debtor) => debtor.pending));
  // A payment that waits for your answer above is not said again below.
  const answered = (notice: Notification) => notice.kind !== "payment-reported" || !sent.some((entry) => entry.expenseId === notice.expenseId);
  const items: Item[] = [
    ...notifications.map((notice): Item => ({ notice, communeId: hub.id, place: hub.name, currency: hub.currency, sender: personName(notice.senderUserId, "A former member", { left: true }) })),
    ...(othersKey ? others : []).flatMap((place) => (elsewhere ?? []).filter((notice) => notice.communeId === place.id)
      .map((notice): Item => ({ notice, communeId: place.id, place: place.name, currency: place.currency, sender: notice.senderName ?? "A former member" }))),
  ].filter(({ notice }) => noticeOn(notice.kind) && answered(notice))
    .sort((a, b) => b.notice.createdAt.localeCompare(a.notice.createdAt));
  const isToday = (item: Item) => isoFromDate(new Date(item.notice.createdAt)) >= now.today;

  const read = (item: Item, then: () => void) => void markNotificationRead(item.notice.id, item.communeId === hub.id ? undefined : item.communeId)
    .then(then)
    .catch((cause) => setError(cause instanceof Error ? cause.message : "It couldn’t be marked as read. Try again."));
  function open({ notice, communeId }: Item) {
    const there = communeId === hub.id ? {} : { hub: communeId };
    if (notice.kind === "pledge-changed" || notice.kind === "pledge-cancelled" || notice.kind === "chase") {
      const fund = notice.fundId ?? funds.find((item) => !item.archivedAt && item.commitments.some((entry) => entry.id === notice.sourceId))?.id;
      go("funds", fund && notice.kind !== "chase" ? { ...there, record: { kind: "fund", id: fund } } : there);
      return;
    }
    if (aboutPlan(notice.kind)) { go("settings", there); showYourPlan(); return; }
    if (aboutHome(notice.kind)) { go("your-home", there); return; }
    const expenseId = notice.expenseId ?? billOf(notice)?.expenseId;
    if (expenseId) go("expense", { ...there, expense: expenseId });
    else go("settle", there);
  }
  const billOf = (notice: Notification) => now.needs.find((need) => need.kind === "share" && need.shareId === notice.sourceId) as Extract<(typeof now.needs)[number], { kind: "share" }> | undefined;

  function list(group: Item[], label: string) {
    return <section className="r-section is-tight">
      <h3 className="r-kicker" id={`notifications-${label}`}>{label}</h3>
      <RowList labelledBy={`notifications-${label}`}>{group.map((item) => {
        const { notice } = item;
        const need = notice.kind === "nudge" ? billOf(notice) : undefined;
        const amount = notice.amountMinor != null ? formatMoney(notice.amountMinor, item.currency) : "";
        const name = item.sender === "A former member" ? item.sender : `${firstName(item.sender)}${item.sender.endsWith("(left)") ? " (left)" : ""}`;
        const title = notice.title ?? need?.title ?? (notice.kind === "chase" ? "Your pledge" : "A bill you share");
        const plain = aboutPlan(notice.kind) || aboutHome(notice.kind);
        return <Row key={notice.id} className={notice.readAt ? undefined : "is-new"}
          left={<span className="c-note-face">{plain ? <span className="r-icon" aria-hidden="true">{aboutHome(notice.kind) ? <KeyRound size={18} /> : <CreditCard size={18} />}</span> : <Face userId={notice.senderUserId} name={item.sender} communeId={item.communeId} />}{notice.readAt ? null : <i aria-hidden="true" />}</span>}
          title={<>{notice.readAt ? null : <><span className="c-visually-hidden">New:</span>{" "}</>}{title}</>}
          onOpen={() => read(item, () => open(item))}
          meta={<><span className="c-note-words">{aboutPlan(notice.kind) || aboutHome(notice.kind) ? notice.detail : WORDS[notice.kind]?.(name, amount) ?? "Something changed"}</span>
            {notice.detail && !plain ? <span>{notice.detail}</span> : null}
            <span>{item.place} · {feedTime(notice.createdAt, now.today)}</span></>}
          right={need
            ? <RowButton aria-label={`Pay ${name} ${formatMoney(need.amountMinor, need.currency)} for ${need.title}`} disabled={act.busy} onClick={() => read(item, () => void act.pay([need]))}>Pay {formatMoney(need.amountMinor, need.currency)}</RowButton>
            : <RowButton aria-label={`Open ${title}`} onClick={() => read(item, () => open(item))}>Open</RowButton>} />;
      })}</RowList>
    </section>;
  }

  const today = items.filter(isToday);
  const earlier = items.filter((item) => !isToday(item));
  const loading = Boolean(othersKey) && !elsewhere && !elsewhereError;
  return <div className="c-notifications">
    {error || act.error ? <p className="r-error" role="alert">{error || act.error}</p> : null}
    {sent.length ? <section className="r-section is-tight">
      <h3 className="r-kicker" id="notifications-needs">Needs you</h3>
      <RowList labelledBy="notifications-needs">{sent.map((entry, index) => <ConfirmRow key={entry.expenseId} entry={entry} act={act} filled={index === 0}
        place={places.find((place) => place.id === entry.communeId)?.name} />)}</RowList>
    </section> : null}
    {today.length ? list(today, "Today") : null}
    {earlier.length ? list(earlier, "Earlier") : null}
    {loading ? <p className="r-note is-centred" role="status">Looking in your other communes…</p> : null}
    {elsewhereError ? <div className="r-error c-note-retry" role="alert"><span>{elsewhereError}</span>
      <RowButton onClick={() => setAttempt((count) => count + 1)}>Try again</RowButton></div> : null}
    {!sent.length && !items.length && !loading && !elsewhereError ? <div className="r-panel c-note-empty">
      <span className="r-icon" aria-hidden="true"><BellOff size={18} /></span>
      <strong>You’re all caught up</strong>
      <p>Payments to confirm, nudges and changes to your bills show up here.</p>
    </div> : null}
    <p className="r-note is-centred">Turn notices and emails on or off in <button className="r-plain c-note-settings" type="button" onClick={() => go("settings")}>Settings</button>.</p>
    {act.dialogs}
  </div>;
}
