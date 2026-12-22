import { useEffect, useState } from "react";
import { ChevronRight, CircleHelp, LogOut, Mail, Plus, Settings, Star } from "lucide-react";
import { useApp } from "../state";
import { Avatar } from "../ui/widgets";
import { PayMark } from "../ui/PayMark";
import { Row, RowList } from "../ui/rows";
import { showToast } from "../ui/Toast";
import { useStanding } from "../ui/useStanding";
import { commandFailure } from "../data/commands";
import { doneFor, withWhom } from "../data/standing";
import { RELEASE } from "../live/reports";
import { payLinkLabel, PAY_PROVIDER_NAME, PAY_PROVIDERS, type PayProvider } from "../data/payLinks";
import "./Money.css";
import "./Profile.css";

/**
 * Profile, as the phone app has it (apps/native/app/(tabs)/profile.tsx): one
 * card about you, with your photo, who you live with and what you have done
 * for them, then how people pay you, then settings, help and signing out in
 * one short list. Money lives on Settle; communes on the Hub.
 */
export function ProfileScreen() {
  const { go, you, places, myPayLinks, loadMyPayLinks, setPreferredPayLink, signOut } = useApp();
  const [busy, setBusy] = useState(false);
  useEffect(() => { void loadMyPayLinks().catch(() => undefined); }, [loadMyPayLinks]);

  const { snapshots, viewer } = useStanding();
  const done = doneFor(snapshots, viewer);
  // Older bills that have not been read yet are left out of the count, so it says "or more".
  const older = snapshots.some((snapshot) => (snapshot.expenseHistory?.olderCount ?? 0) > 0) ? "+" : "";
  // A number still at nought stays hidden, so nobody sees a row of noughts.
  const chips = ([
    { n: done.billsAdded, label: done.billsAdded === 1 && !older ? "bill added" : "bills added", more: older, go: "expenses" },
    { n: done.paidBack, label: "paid back", more: older, go: "settle" },
    { n: done.choresDone, label: done.choresDone === 1 ? "chore done" : "chores done", more: "", go: "operations" },
  ] as const).filter((chip) => chip.n > 0);
  const ready = places.every((place) => place.activityState === "ready");

  const links = myPayLinks ?? [];
  const missing = PAY_PROVIDERS.filter((provider) => !links.some((link) => link.provider === provider))
    .map((provider) => (provider === "bank" ? "bank details" : PAY_PROVIDER_NAME[provider]));

  async function star(provider: PayProvider) {
    if (busy) return;
    const was = links.find((link) => link.preferred)?.provider ?? null;
    const next = was === provider ? null : provider;
    setBusy(true);
    try {
      await setPreferredPayLink(next);
      showToast({
        text: next
          ? `${PAY_PROVIDER_NAME[next]} is now your favourite. People who owe you see “Pay with ${PAY_PROVIDER_NAME[next]}” first.`
          : `${PAY_PROVIDER_NAME[provider]} is no longer your favourite.`,
        action: { label: "Undo", run: () => void setPreferredPayLink(was).catch(() => undefined) },
      });
    } catch (cause) {
      showToast({ text: commandFailure(cause, "Couldn’t change your favourite. Try again.").message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="c-me">
      <header className="c-me-card">
        <button className="c-me-photo" type="button" aria-label="Edit your photo and name" onClick={() => go("profile")}><Avatar tone="maya" initials={you.initials} decorative /></button>
        <button className="c-me-edit-profile" type="button" onClick={() => go("profile")}>Edit profile</button>
        <div>
          <h2>{you.name}</h2>
          <p>{ready || snapshots.length ? withWhom(snapshots, viewer) : "Loading your communes…"}</p>
        </div>
        {chips.length ? <div className="c-me-chips">
          {chips.map((chip) => <button key={chip.go} type="button" onClick={() => go(chip.go)}><strong>{chip.n}{chip.more}</strong>{" "}{chip.label}</button>)}
        </div> : null}
      </header>

      <section className="r-section" aria-labelledby="me-pay">
        <div className="r-head">
          <h2 id="me-pay">How people pay you</h2>
          <button className="r-link" type="button" onClick={() => go("pay-method")}>Edit{" "}<span className="c-visually-hidden">how people pay you</span></button>
        </div>
        <RowList labelledBy="me-pay">
          {myPayLinks == null ? <Row title="Loading…" /> : null}
          {links.map((link) => <Row key={link.provider} left={<PayMark provider={link.provider} />}
            title={<span className="c-me-provider">{PAY_PROVIDER_NAME[link.provider]}{link.preferred ? <span className="c-me-fav"><Star size={11} aria-hidden="true" /> Favourite</span> : null}</span>}
            meta={<span>{payLinkLabel(link)}</span>}
            right={<button className="c-me-star" type="button" disabled={busy} aria-pressed={Boolean(link.preferred)}
              aria-label={link.preferred ? `${PAY_PROVIDER_NAME[link.provider]} is your favourite` : `Make ${PAY_PROVIDER_NAME[link.provider]} your favourite`}
              onClick={() => void star(link.provider)}>
              <Star size={20} strokeWidth={1.7} aria-hidden="true" />
            </button>} />)}
          {myPayLinks != null && missing.length ? <Row left={<span className="r-icon" aria-hidden="true"><Plus size={17} /></span>}
            title={`Add ${missing.slice(0, 2).join(" or ")}`} onOpen={() => go("pay-method")} right={<ChevronRight size={17} aria-hidden="true" />} /> : null}
        </RowList>
        <p className="r-kicker">People see these when they owe you. Your starred one comes first.</p>
      </section>

      <RowList label="More">
        <Row left={<span className="r-icon" aria-hidden="true"><Settings size={17} /></span>} title="Settings" meta={<span>Light or dark, notifications, password</span>}
          onOpen={() => go("settings")} right={<ChevronRight size={17} aria-hidden="true" />} />
        <Row left={<span className="r-icon" aria-hidden="true"><CircleHelp size={17} /></span>} title="Help and feedback"
          onOpen={() => go("help")} right={<ChevronRight size={17} aria-hidden="true" />} />
        <Row className="is-out" left={<span className="r-icon" aria-hidden="true"><LogOut size={17} /></span>} title="Sign out" onOpen={() => void signOut()} />
      </RowList>
      <p className="r-kicker c-me-version">Commune for the web{RELEASE !== "local" ? ` · ${RELEASE}` : ""}</p>
    </div>
  );
}

const SUPPORT = "support@ourcommune.io";

const STEPS = [
  { title: "Add a bill", body: "Say what it was, who paid and who shares it. Commune works out each share." },
  { title: "Pay in your own app", body: "Press Pay and your bank or PayPal opens with the amount filled in." },
  { title: "They confirm it", body: "The person you paid confirms it arrived, and you’re square." },
];

/** Help, as the phone app has it: what Commune does, how a bill goes, and a way to write to us. */
export function HelpScreen() {
  const write = `mailto:${SUPPORT}?subject=Commune%20on%20the%20web`;
  return (
    <div className="c-me c-help">
      <section className="r-panel c-help-panel">
        <h2>What Commune does</h2>
        <p>Commune records what people in a household, workspace or trip spend and pay each other. It never moves money. You pay in your own app, then record it here, and the person you paid confirms it.</p>
      </section>
      <ol className="r-panel c-help-steps" aria-label="How a bill goes">
        {STEPS.map((step, index) => <li className="r-row" key={step.title}>
          <span className="r-row-left c-help-number" aria-hidden="true">{index + 1}</span>
          <span className="r-row-main"><span className="r-row-title">{step.title}</span><span className="r-row-meta">{step.body}</span></span>
        </li>)}
      </ol>
      <section className="r-panel c-help-panel">
        <h2>Questions or ideas</h2>
        <p>Write to us at {SUPPORT}.</p>
        <a className="r-btn is-secondary is-md" href={write}><Mail size={15} aria-hidden="true" />Email us</a>
      </section>
    </div>
  );
}
