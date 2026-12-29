import { useEffect, useState, type FormEvent } from "react";
import { Link, Redirect, useLocation, useSearch } from "wouter";
import { AuthLayout } from "./AuthLayout";
import { useApp, type InvitePreview, type JoinCodePreview, type JoinCodeResult } from "../state";
import type { Hub } from "../data/household";
import { rememberFirstDay } from "../data/firstDay";
import { LIMITS } from "../data/limits";
import { joinAnd } from "../data/words";
import { CommuneLocationFields, EMPTY_COMMUNE_LOCATION } from "../ui/CommuneLocationFields";
import { keepSearch, rememberReturn } from "../nav";
import { formatDay } from "@commune/core";
import { timestampDay } from "../data/operations";
import { Avatar } from "../ui/widgets";
import { useHomeInvites, useLandlordAccount } from "../ui/HomeInvite";
import { callOperator } from "../live/operators";

/** The landlord who pays for the commune a link leads to, so anyone joining knows who will see their name (0057). */
function LandlordLine({ token }: { token: string }) {
  const [landlord, setLandlord] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    callOperator<string | null>("landlord_of_link", { p_token: token }).then((name) => { if (live) setLandlord(name); }).catch(() => {});
    return () => { live = false; };
  }, [token]);
  return landlord ? <p className="c-invite-lede">{landlord} pays for this commune and sees the names of the people who live there. Your bills, chores and notes stay private from them.</p> : null;
}

export function InvitePage() {
  const { go, session, authStatus, previewInvite, inviteAddressHint, acceptInvite, signOut } = useApp();
  const signedInUserId = session?.userId;
  const token = new URLSearchParams(useSearch()).get("token") ?? "";
  const [invite, setInvite] = useState<InvitePreview | null>(null);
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
      const communeId = await acceptInvite(token);
      if (invite) rememberFirstDay(session.userId, communeId, invite.communeName);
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
            {invite.members?.length ? <InvitePeople names={invite.members} /> : null}
            <LandlordLine token={token} />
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

const FACE_TONES = ["maya", "leo", "nia", "house"] as const;

/** Who is already there, whoever asked first: a few faces and their first names. */
function InvitePeople({ names }: { names: string[] }) {
  const shown = names.slice(0, 3);
  const others = names.length - shown.length;
  const said = others ? [...shown, `${others} ${others === 1 ? "other" : "others"}`] : shown;
  return (
    <div className="c-invite-people">
      <span aria-hidden="true">{names.slice(0, 4).map((name, index) => <Avatar key={index} tone={FACE_TONES[index]} initials={name.slice(0, 1).toUpperCase()} className="c-invite-face" decorative />)}</span>
      <p>{joinAnd(said)} {names.length === 1 ? "is" : "are"} already in</p>
    </div>
  );
}

/** A join code's short link, /j/<code>, opens the join page with the code kept out of the path. */
export function JoinShortLink({ code }: { code: string }) {
  const [, setLocation] = useLocation();
  useEffect(() => { setLocation(`/join?code=${encodeURIComponent(code)}`, { replace: true }); }, [code, setLocation]);
  return null;
}

const KIND_WORD: Record<string, string> = { household: "A household", workspace: "A workspace", trip: "A trip" };

/**
 * Someone scanned a commune's QR code (0044). Signed in, they see only the
 * commune's name, kind and head count, and ask to join. Whether an admin must
 * approve is the commune's setting.
 */
export function JoinCodePage() {
  const { go, session, authStatus, previewJoinCode, requestToJoin } = useApp();
  const code = new URLSearchParams(useSearch()).get("code") ?? "";
  const valid = /^[0-9a-f]{32}$/.test(code);
  const [preview, setPreview] = useState<JoinCodePreview | null>(null);
  const [result, setResult] = useState<JoinCodeResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());

  useEffect(() => {
    let active = true;
    if (!valid || authStatus === "loading" || !session) {
      if (authStatus !== "loading") setLoading(false);
      return;
    }
    setLoading(true);
    void previewJoinCode(code)
      .then((found) => { if (active) setPreview(found); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load this code."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [authStatus, code, previewJoinCode, session, valid]);

  function signInFirst(target: "login" | "signup") {
    rememberReturn(`/join?code=${encodeURIComponent(code)}`);
    go(target);
  }

  async function ask() {
    setBusy(true);
    setError("");
    try {
      const answer = await requestToJoin(code, requestId);
      if (session && preview && answer.status === "joined" && answer.communeId) rememberFirstDay(session.userId, answer.communeId, preview.communeName);
      setResult(answer);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not ask to join.");
    } finally {
      setBusy(false);
    }
  }

  const waiting = result?.status === "pending" || (!result && preview?.waiting);
  const title = !valid ? "This code doesn’t work"
    : !session ? "Join a commune on Commune"
      : loading ? "Loading…"
        : waiting ? `Waiting for ${preview?.communeName ?? "an admin"}`
          : preview ? `Join ${preview.communeName}` : "This code no longer works";
  const lede = !valid ? "Check you scanned the whole code, or ask for a new one."
    : !session ? "Sign in or create an account, then ask to join. Nothing about the group shows until you’re in."
      : loading ? ""
        : waiting ? "An admin has been asked. You’ll see the commune here once they approve."
          : preview ? `${KIND_WORD[preview.communeKind] ?? "A commune"} with ${preview.memberCount} ${preview.memberCount === 1 ? "person" : "people"}. ${preview.joinMode === "instant" ? "You’ll join straight away." : "An admin approves new people before they see anything."}`
            : "It may have been turned off or replaced. Ask someone in the commune for a new one.";

  return (
    <AuthLayout>
      <div className="commune-auth-panel">
        <h2>{title}</h2>
        {lede ? <p className="commune-auth-lede">{lede}</p> : null}
        {preview && !waiting ? <LandlordLine token={code} /> : null}
        {error ? <div className="commune-auth-alert" role="alert">{error}</div> : null}
        {valid && !session && authStatus !== "loading" ? (
          <div className="a-field-row">
            <button className="a-btn ghost" type="button" onClick={() => signInFirst("login")}>Sign in</button>
            <button className="a-btn" type="button" onClick={() => signInFirst("signup")}>Create account</button>
          </div>
        ) : session && !loading && preview && !waiting ? (
          <div className="a-field-row">
            <button className="a-btn" type="button" onClick={() => void ask()} disabled={busy}>
              {busy ? "Asking…" : preview.alreadyMember ? "Open the commune" : "Ask to join"}
            </button>
          </div>
        ) : session && !loading ? (
          <div className="a-field-row">
            <button className="a-btn ghost" type="button" onClick={() => go("home")}>Continue to Commune</button>
          </div>
        ) : null}
      </div>
    </AuthLayout>
  );
}

/** What someone was given to join with: a link (the long code inside it), or a short code to look up. */
export function readJoinEntry(entry: string): { token: string } | { code: string } | null {
  const text = entry.trim();
  const link = /(?:\/j\/|[?&]code=)([0-9a-f]{32})(?![0-9a-f])/i.exec(text);
  if (link) return { token: link[1].toLowerCase() };
  if (/^[0-9a-f]{32}$/i.test(text)) return { token: text.toLowerCase() };
  const plain = text.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/0/g, "O").replace(/1/g, "I");
  if (!/^[A-Z]{3,4}[A-HJKMNP-Z2-9]{5}$/.test(plain)) return null;
  return { code: `${plain.slice(0, -5)}-${plain.slice(-5)}` };
}

/**
 * Right after making an account: start a commune, or join one that is
 * already going. Someone who came from an invitation or a join link never
 * sees this; they go back to that page instead.
 */
export function OnboardPage() {
  const { session } = useApp();
  const [step, setStep] = useState<"choose" | "start" | "join">("choose");
  // A landlord has asked to pay for their home: that starts the commune.
  const invited = Boolean(useHomeInvites(session?.userId)?.length);
  const landlord = useLandlordAccount(session?.userId);
  if (invited) return <Redirect to={keepSearch("/your-home")} replace />;
  if (step === "start") return <StartCommune back={() => setStep("choose")} />;
  if (step === "join") return <JoinWithCode back={() => setStep("choose")} />;
  const first = session?.name?.trim().split(/\s+/)[0];
  return (
    <AuthLayout>
      <div className="commune-auth-panel">
        <h2>{first ? `Start a commune, ${first}, or join one?` : "Start a commune, or join one?"}</h2>
        <p className="commune-auth-lede">If someone has already set up your home, studio or trip, join theirs. You can start your own later too.</p>
        <div className="a-field-row commune-onboard-choice">
          <button className="a-btn" type="button" onClick={() => setStep("start")}>Start a new commune</button>
          <button className="a-btn ghost" type="button" onClick={() => setStep("join")}>Join one that’s already going</button>
        </div>
        <p className="commune-auth-foot">
          {landlord ? null : "Landlord or letting agent? "}
          <Link href={keepSearch("/operators")} className="commune-auth-link">{landlord ? "Open your landlord account" : "Set up your account"}</Link>
        </p>
      </div>
    </AuthLayout>
  );
}

/** Joining with what someone gave you: a short code such as PARK-7Q4M2, or the link. The join page does the rest. */
function JoinWithCode({ back }: { back: () => void }) {
  const { findJoinCode } = useApp();
  const [, setLocation] = useLocation();
  const [entry, setEntry] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function find(event: FormEvent) {
    event.preventDefault();
    setError("");
    const read = readJoinEntry(entry);
    if (!read) {
      setError("That doesn’t look like a join code. It is a word and five letters or numbers, like PARK-7Q4M2, or a link.");
      return;
    }
    setBusy(true);
    try {
      const token = "token" in read ? read.token : await findJoinCode(read.code);
      if (!token) {
        setError("No commune has that code right now. Check it with whoever sent it. A code shown on a phone lasts an hour.");
        return;
      }
      setLocation(`/join?code=${encodeURIComponent(token)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not look up that code.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <form className="commune-auth-panel" onSubmit={(event) => void find(event)}>
        <h2>Join your people.</h2>
        <p className="commune-auth-lede">Type the code someone in the commune gave you, or paste their link. You see only the commune’s name until you’re let in.</p>
        {error ? <div className="commune-auth-alert" role="alert">{error}</div> : null}
        <div className="a-field">
          <label htmlFor="ob-join">Join code or link</label>
          <input id="ob-join" type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={300}
            placeholder="PARK-7Q4M2" value={entry}
            onChange={(event) => setEntry(/[/:.]/.test(event.target.value) ? event.target.value : event.target.value.toUpperCase())} />
        </div>
        <div className="a-field-row">
          <button className="a-btn ghost" type="button" onClick={back} disabled={busy}>Back</button>
          <button className="a-btn" type="submit" disabled={busy || !entry.trim()}>{busy ? "Looking…" : "Find commune"}</button>
        </div>
      </form>
    </AuthLayout>
  );
}

function StartCommune({ back }: { back: () => void }) {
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
          <button className="a-btn ghost" type="button" onClick={back} disabled={busy}>Back</button>
          <button className="a-btn" type="submit" disabled={busy}>{busy ? "Creating…" : "Create commune"}</button>
        </div>
      </form>
    </AuthLayout>
  );
}
