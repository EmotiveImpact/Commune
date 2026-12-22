import { useEffect, useState, type FormEvent } from "react";
import { useSearch } from "wouter";
import { AuthLayout } from "./AuthLayout";
import { useApp } from "../state";
import type { Hub } from "../data/household";
import { LIMITS } from "../data/limits";
import { CommuneLocationFields, EMPTY_COMMUNE_LOCATION } from "../ui/CommuneLocationFields";
import { rememberReturn } from "../nav";
import { formatDay } from "@commune/core";
import { timestampDay } from "../data/operations";

export function InvitePage() {
  const { go, session, authStatus, previewInvite, inviteAddressHint, acceptInvite, signOut } = useApp();
  const signedInUserId = session?.userId;
  const token = new URLSearchParams(useSearch()).get("token") ?? "";
  const [invite, setInvite] = useState<{ communeName: string; role: string; expiresAt: string } | null>(null);
  // The invited address, masked, when this account has another one.
  const [hint, setHint] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    if (!token || authStatus === "loading") {
      if (!token) setLoading(false);
      return;
    }
    if (!signedInUserId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setHint(null);
    void previewInvite(token)
      .then(async (result) => {
        if (!active) return;
        setInvite(result);
        // Without the hint the page still says the invitation is unavailable.
        if (!result) {
          const masked = await inviteAddressHint(token).catch(() => null);
          if (active) setHint(masked);
        }
      })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load invitation."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [authStatus, inviteAddressHint, previewInvite, signedInUserId, token]);

  function signInFirst(target: "login" | "signup") {
    rememberReturn(`/invite?token=${encodeURIComponent(token)}`);
    go(target);
  }

  // Signing in again, with the other account, comes back here.
  function switchAccount() {
    rememberReturn(`/invite?token=${encodeURIComponent(token)}`);
    void signOut();
  }

  async function join() {
    if (!session) {
      signInFirst("login");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await acceptInvite(token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not accept invitation.");
    } finally {
      setBusy(false);
    }
  }

  const elsewhere = !loading && !invite && session && hint ? hint : null;
  const signedOut = Boolean(token) && !session && authStatus !== "loading";
  // A link that no longer works: used, run out, withdrawn or never valid.
  const gone = !loading && !invite && !elsewhere && !signedOut && authStatus !== "loading";

  return (
    <AuthLayout invite={{ communeName: invite?.communeName, role: invite?.role }}>
      {/* One white card: who or what first, then the words, then one row with
          a note on the left and the buttons on the right, the green one last. */}
      <div className="commune-auth-panel c-invite-card" aria-busy={loading || undefined}>
        {loading || authStatus === "loading" ? (
          <h2>Loading invitation…</h2>
        ) : invite ? (
          <>
            <InviteTop icon="home" title="You’re invited" note={`Link works until ${formatDay(timestampDay(invite.expiresAt))}`} />
            <h2>Join {invite.communeName}</h2>
            <p className="c-invite-lede">Join and you’ll see your share of the bills straight away.</p>
          </>
        ) : signedOut ? (
          <>
            <InviteTop icon="home" title="You’ve got an invite" note="Waiting for you on Commune" />
            <h2>Sign in to see your invite</h2>
            <p className="c-invite-lede">Use the email address the invite was sent to. You’ll see who asked you and can join straight after.</p>
          </>
        ) : elsewhere && session ? (
          <>
            <InviteTop icon="mail" title="Wrong email for this invite" note="Easy to fix" />
            <h2>This invite went to {elsewhere}</h2>
            <p className="c-invite-lede">You’re signed in as {session.email}. Switch to the email the invite was sent to and you can join.</p>
          </>
        ) : (
          <>
            <InviteTop icon="key" title="This link has run out" note="It happens, nothing is lost" />
            <h2>Ask for a fresh invite</h2>
            <p className="c-invite-lede">Invite links work once and last 7 days. Whoever sent it can share a new one from their Commune in a couple of taps.</p>
          </>
        )}
        {error ? <div className="commune-auth-alert" role="alert">{error}</div> : null}
        {loading || authStatus === "loading" ? null : (
          <div className="c-invite-row">
            <small>{invite && session ? `Signed in as ${session.email}` : ""}</small>
            <span className="c-invite-buttons">
              {invite && session ? (
                <button className="a-btn" type="button" onClick={() => void join()} disabled={busy}>{busy ? "Joining…" : "Join now"}</button>
              ) : signedOut ? (
                <>
                  <button className="a-btn ghost" type="button" onClick={() => signInFirst("login")}>Sign in</button>
                  <button className="a-btn" type="button" onClick={() => signInFirst("signup")}>Create account</button>
                </>
              ) : elsewhere ? (
                <>
                  <button className="a-btn ghost" type="button" onClick={() => go("home")}>Not now</button>
                  <button className="a-btn" type="button" onClick={switchAccount}>Switch email</button>
                </>
              ) : gone ? (
                <button className="a-btn" type="button" onClick={() => go("home")}>Go to Commune</button>
              ) : null}
            </span>
          </div>
        )}
      </div>
    </AuthLayout>
  );
}

const INVITE_ICONS = {
  home: <path d="M4 11.5 12 5l8 6.5M6.5 10v9h11v-9" />,
  mail: <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m4 7 8 6 8-6" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 8-8m-3 3 2 2m-4 0 2 2" /></>,
};

/** The card's first line: a round icon, a short title and one note under it. */
function InviteTop({ icon, title, note }: { icon: keyof typeof INVITE_ICONS; title: string; note: string }) {
  return (
    <div className="c-invite-top">
      <span className={`c-invite-icon is-${icon}`} aria-hidden="true">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{INVITE_ICONS[icon]}</svg>
      </span>
      <span><b>{title}</b><small>{note}</small></span>
    </div>
  );
}

export function OnboardPage() {
  const { createHub, session } = useApp();
  const [name, setName] = useState("");
  const [type, setType] = useState<Hub["type"]>("Household");
  const [currency, setCurrency] = useState("£ GBP");
  const [location, setLocation] = useState(EMPTY_COMMUNE_LOCATION);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!name.trim()) {
      setError("Give your commune a name.");
      return;
    }
    setBusy(true);
    try {
      const created = await createHub({ name: name.trim(), type, currency, ...location });
      if (!created) throw new Error("Could not create the commune.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the commune.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <form className="commune-auth-panel" onSubmit={(event) => void create(event)}>
        <h2>Name your commune.</h2>
        <p className="commune-auth-lede">
          {session?.name ? `${session.name} · ` : ""}A home, a studio, or a trip. Invite other people after you create it.
        </p>
        {error ? <div className="commune-auth-alert" role="alert">{error}</div> : null}
        <div className="a-field">
          <label htmlFor="ob-name">Name</label>
          <input id="ob-name" type="text" required maxLength={LIMITS.communeName} value={name} onChange={(event) => setName(event.target.value)} />
          <span className="a-field-limit">{name.length}/{LIMITS.communeName}</span>
        </div>
        <div className="a-field">
          <label htmlFor="ob-type">Type</label>
          <select id="ob-type" value={type} onChange={(event) => setType(event.target.value as Hub["type"])}>
            <option>Household</option><option>Workspace</option><option>Trip</option>
          </select>
        </div>
        <div className="a-field">
          <label htmlFor="ob-cur">Currency</label>
          <select id="ob-cur" value={currency} onChange={(event) => setCurrency(event.target.value)}>
            <option>£ GBP</option><option>$ USD</option><option>€ EUR</option>
          </select>
        </div>
        <CommuneLocationFields type={type} value={location} onChange={setLocation} disabled={busy} idPrefix="onboard" />
        <div className="a-field-row">
          <button className="a-btn" type="submit" disabled={busy}>{busy ? "Creating…" : "Create commune"}</button>
        </div>
      </form>
    </AuthLayout>
  );
}
