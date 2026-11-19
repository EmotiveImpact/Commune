import { useEffect, useState } from "react";
import { Bell, ChevronRight, CircleHelp, LogOut, Mail, Pencil, Plus, Settings, Star } from "lucide-react";
import { useApp, type CurrencyCode } from "../state";
import { money } from "../live/model";
import { Avatar } from "../ui/widgets";
import { cx } from "../ui/cx";
import { showToast } from "../ui/Toast";
import { commandFailure } from "../data/commands";
import { RELEASE } from "../live/reports";
import { payLinkLabel, PAY_PROVIDER_NAME, PAY_PROVIDERS, type PayProvider } from "../data/payLinks";
import "./Money.css";
import "./Profile.css";

const CURRENCY_WORD: Record<CurrencyCode, string> = { GBP: "Pounds", EUR: "Euros", USD: "Dollars" };
const CURRENCY_MARK: Record<CurrencyCode, string> = { GBP: "£", EUR: "€", USD: "$" };
const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/**
 * Profile, as the phone app has it: the person, three shortcuts, this month at
 * a glance, where they stand in each currency across their communes, how
 * people pay them, and signing out.
 */
export function ProfileScreen() {
  const { go, you, places, myPayLinks, loadMyPayLinks, setPreferredPayLink, signOut } = useApp();
  const [busy, setBusy] = useState(false);
  useEffect(() => { void loadMyPayLinks().catch(() => undefined); }, [loadMyPayLinks]);

  // One line per currency. Pounds and euros are never added together.
  const ready = places.filter((hub) => hub.activityState === "ready");
  const owe = new Map<CurrencyCode, number>();
  const owed = new Map<CurrencyCode, number>();
  for (const hub of ready) {
    owe.set(hub.currency, (owe.get(hub.currency) ?? 0) + hub.youOweMinor);
    owed.set(hub.currency, (owed.get(hub.currency) ?? 0) + hub.owedToYouMinor);
  }
  // What you owe in comes first; otherwise the order your communes come in.
  const currencies = [...owe.keys()].filter((currency) => (owe.get(currency) ?? 0) > 0 || (owed.get(currency) ?? 0) > 0)
    .sort((a, b) => Number((owe.get(b) ?? 0) > 0) - Number((owe.get(a) ?? 0) > 0));
  const loading = places.length > ready.length && places.some((hub) => hub.activityState !== "error");

  // This month, across every commune that has loaded.
  const billsAdded = ready.reduce((total, hub) => total + (hub.glance?.billsAdded ?? 0), 0);
  const toPay = ready.reduce((total, hub) => total + hub.now.filter((need) => need.kind === "pay").length, 0);
  const choresOnYou = ready.reduce((total, hub) => total + (hub.glance?.choresOnYou ?? 0), 0);
  const glance = [
    { n: billsAdded, label: billsAdded === 1 ? "bill you added this month" : "bills you added this month" },
    { n: toPay, label: toPay === 1 ? "bill still to pay" : "bills still to pay" },
    { n: choresOnYou, label: choresOnYou === 1 ? "chore on you" : "chores on you" },
  ];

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
      <header className="c-me-head">
        <Avatar tone="maya" initials={you.initials} decorative />
        <div>
          <h2>{you.name}</h2>
          <p>{you.email}</p>
          <p>In {NUMBER_WORDS[places.length] ?? places.length} {places.length === 1 ? "commune" : "communes"}</p>
        </div>
        <button className="c-me-pill" type="button" onClick={() => go("profile")}><Pencil size={14} aria-hidden="true" />Edit profile</button>
      </header>

      <nav className="c-me-tiles" aria-label="Shortcuts">
        <button type="button" onClick={() => go("settings")}><Settings size={20} strokeWidth={1.8} aria-hidden="true" />Settings</button>
        <button type="button" onClick={() => go("notices")}><Bell size={20} strokeWidth={1.8} aria-hidden="true" />Notifications</button>
        <button type="button" onClick={() => go("help")}><CircleHelp size={20} strokeWidth={1.8} aria-hidden="true" />Help</button>
      </nav>

      <section className="c-me-section" aria-labelledby="me-glance">
        <h2 className="c-me-title" id="me-glance">At a glance</h2>
        <dl className="c-me-glance">
          {glance.map((item) => <div key={item.label}><dd>{loading && !ready.length ? "–" : item.n}</dd><dt>{item.label}</dt></div>)}
        </dl>
      </section>

      <section className="c-me-section" aria-labelledby="me-stand">
        <h2 className="c-me-title" id="me-stand">Where you stand</h2>
        <div className="a-panel c-me-panel">
          {currencies.map((currency) => {
            const o = owe.get(currency) ?? 0;
            const d = owed.get(currency) ?? 0;
            const net = d - o;
            return <div className="c-me-row" key={currency}>
              <span className="c-me-mark" aria-hidden="true">{CURRENCY_MARK[currency]}</span>
              <span className="c-me-copy">
                <strong>{CURRENCY_WORD[currency]}</strong>
                <span>{o ? `You owe ${money(o, currency)}` : "You owe nothing"}{d ? `, you’re owed ${money(d, currency)}` : ""}</span>
              </span>
              <span className={cx("c-me-net", net > 0 && "is-ahead")}>{net === 0 ? "Square" : `${money(Math.abs(net), currency)} ${net > 0 ? "ahead" : "behind"}`}</span>
            </div>;
          })}
          {!currencies.length ? <div className="c-me-row">
            <span className="c-me-copy"><strong>{loading ? "Loading your communes…" : "All square"}</strong>{loading ? null : <span>Nothing owed either way.</span>}</span>
          </div> : null}
        </div>
        {currencies.length > 1 ? <p className="c-me-note">One line for each currency. Commune never adds {CURRENCY_WORD[currencies[0]].toLowerCase()} and {CURRENCY_WORD[currencies[1]].toLowerCase()} together.</p> : null}
      </section>

      <section className="c-me-section" aria-labelledby="me-pay">
        <div className="c-me-title-row">
          <h2 className="c-me-title" id="me-pay">How people pay you</h2>
          <button className="c-me-edit" type="button" onClick={() => go("pay-method")}>Edit<span className="c-visually-hidden"> how people pay you</span></button>
        </div>
        <div className="a-panel c-me-panel">
          {myPayLinks == null ? <div className="c-me-row"><span className="c-me-copy"><strong>Loading…</strong></span></div> : null}
          {links.map((link) => <div className="c-me-row" key={link.provider}>
            <span className={`c-pay-mark is-${link.provider}`} aria-hidden="true">{PAY_PROVIDER_NAME[link.provider][0]}</span>
            <span className="c-me-copy">
              <strong>{PAY_PROVIDER_NAME[link.provider]}{link.preferred ? <span className="c-me-fav"><Star size={11} aria-hidden="true" /> Favourite</span> : null}</strong>
              <span>{payLinkLabel(link)}</span>
            </span>
            <button className="c-me-star" type="button" disabled={busy} aria-pressed={Boolean(link.preferred)}
              aria-label={link.preferred ? `${PAY_PROVIDER_NAME[link.provider]} is your favourite` : `Make ${PAY_PROVIDER_NAME[link.provider]} your favourite`}
              onClick={() => void star(link.provider)}>
              <Star size={20} strokeWidth={1.7} aria-hidden="true" />
            </button>
          </div>)}
          {myPayLinks != null && missing.length ? <button className="c-me-row is-link" type="button" onClick={() => go("pay-method")}>
            <span className="c-me-icon" aria-hidden="true"><Plus size={17} /></span>
            <span className="c-me-copy"><strong>Add {missing.slice(0, 2).join(" or ")}</strong></span>
            <ChevronRight size={17} aria-hidden="true" />
          </button> : null}
        </div>
        <p className="c-me-note">People in your communes see these when they owe you, with the amount filled in. Star one to make it your favourite.</p>
      </section>

      <div className="a-panel c-me-panel">
        <button className="c-me-row is-link is-out" type="button" onClick={() => void signOut()}>
          <span className="c-me-icon" aria-hidden="true"><LogOut size={17} /></span>
          <span className="c-me-copy"><strong>Sign out</strong></span>
        </button>
      </div>
      <p className="c-me-version">Commune for the web{RELEASE !== "local" ? ` · ${RELEASE}` : ""}</p>
    </div>
  );
}

const SUPPORT = "support@ourcommune.io";

/** Help, as the phone app has it: what Commune does, and a way to write to us. */
export function HelpScreen() {
  return (
    <div className="c-me c-help">
      <div className="a-panel c-me-panel c-help-panel">
        <p className="c-help-title" role="heading" aria-level={2}>What Commune does</p>
        <p>Commune records what people in a household, workspace or trip spend and pay each other. It never moves money. You pay in your own app, then record it here, and the person you paid confirms it.</p>
      </div>
      <div className="a-panel c-me-panel c-help-panel">
        <p className="c-help-title" role="heading" aria-level={2}>Questions or ideas</p>
        <p>Write to us at <a href={`mailto:${SUPPORT}?subject=Commune%20on%20the%20web`}>{SUPPORT}</a>.</p>
        <a className="c-me-pill" href={`mailto:${SUPPORT}?subject=Commune%20on%20the%20web`}><Mail size={15} aria-hidden="true" />Email us</a>
      </div>
    </div>
  );
}
