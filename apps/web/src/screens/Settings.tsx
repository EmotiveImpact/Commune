import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "wouter";
import {
  Bell, BellRing, ChevronRight, CircleHelp, Coins, CreditCard, FileDown, FileText, HandCoins, House, Info, Lock, LogOut, Mail, Moon,
  PanelLeft, Settings as SettingsIcon, Sheet, Sun, UserRound, type LucideIcon,
} from "lucide-react";
import { Switch } from "../ui/widgets";
import { ImagePick } from "../ui/photos";
import { CoverImage, coverToneClass } from "../ui/CoverImage";
import { useApp, type Theme } from "../state";
import { cx } from "../ui/cx";
import { LIMITS } from "../data/limits";
import { CommuneLocationFields, type CommuneLocation } from "../ui/CommuneLocationFields";
import { tidyGroupLink } from "../data/whatsapp";
import { MembershipDialog } from "../ui/MembershipDialog";
import { PillChoice } from "../ui/PillChoice";
import { Face, Row, RowList } from "../ui/rows";
import { ReminderUsageMeter } from "../ui/ReminderUsage";
import { useEmailReminders } from "../ui/useEmailReminders";
import { SignInSettings } from "../ui/SignInSettings";
import { PLANS_OPEN, PlanCard } from "../ui/PlanCard";
import { communeExportJson, downloadText, expensesCsv } from "../data/export";
import { todayIso } from "../data/operations";
import { currencyHint, currencyLockedBy } from "../data/currency";
import { PAY_PROVIDER_NAME } from "../data/payLinks";
import { joinAnd } from "../data/words";
import { RELEASE } from "../live/reports";
import type { Snapshot } from "../live/model";
import "./Settings.css";

const chevron = <ChevronRight size={17} aria-hidden="true" />;
const mark = (Mark: LucideIcon) => <span className="r-icon" aria-hidden="true"><Mark size={17} /></span>;

function Group({ title, note, children, className }: { title: string; note?: string; children: ReactNode; className?: string }) {
  const id = useId();
  return <section className={cx("c-set-group", className)} aria-labelledby={id}>
    <h2 className="r-kicker" id={id}>{title}</h2>
    <RowList labelledBy={id}>{children}</RowList>
    {note ? <p className="r-note">{note}</p> : null}
  </section>;
}

/**
 * Settings in groups, as the phone app has them (apps/native/app/account.tsx):
 * you, notifications, security, appearance, money, help, then sign out. What
 * only a browser has (sidebar, password) sits in the group it belongs to.
 */
export function SettingsScreen() {
  const {
    go,
    navMode,
    setNavMode,
    theme,
    setTheme,
    noticesOn,
    setNoticesOn,
    signOut,
    you,
    hub,
    places,
    reminderUsage,
    session,
    myPayLinks,
    loadMyPayLinks,
  } = useApp();
  const emailReminders = useEmailReminders(session?.userId);
  useEffect(() => { void loadMyPayLinks().catch(() => undefined); }, [loadMyPayLinks]);
  const takes = myPayLinks == null ? "Monzo, PayPal, Revolut or bank details"
    : myPayLinks.length ? joinAnd(myPayLinks.map((link) => PAY_PROVIDER_NAME[link.provider])) : "Not added yet";
  return (
    <div className="c-set">
      <div className="c-set-column">
        <Group title="You">
          <Row left={<Face userId={session?.userId} name={you.name} size={36} />} title={you.name} meta={<span>{you.email}</span>} onOpen={() => go("you")} right={chevron} />
          <Row left={mark(UserRound)} title="Profile details" meta={<span>Your photo and name</span>} onOpen={() => go("profile")} right={chevron} />
        </Group>
        <Group title="Notifications">
          <Row left={mark(Bell)} title="Notices" meta={<span>Shown in Commune on this device</span>}
            right={<Switch checked={noticesOn} onChange={setNoticesOn} label="Notices" />} />
          <Row left={mark(Mail)} title="Email reminders" meta={<span aria-live="polite">
            {emailReminders.error || (emailReminders.enabled === null ? "Checking your email setting…" : "When someone in a commune sends you one")}</span>}
            right={<Switch checked={emailReminders.enabled === true} onChange={(next) => void emailReminders.save(next)}
              label="Email reminders" disabled={emailReminders.enabled === null || emailReminders.saving} />} />
          {reminderUsage ? <Row left={mark(BellRing)} title="Reminders you’ve sent" meta={<ReminderUsageMeter usage={reminderUsage} placement="account" />} /> : null}
        </Group>
        <SignInSettings />
        <Group title="Appearance">
          <Row left={mark(theme === "dark" ? Moon : Sun)} title="Light or dark" right={
            <select className="c-set-pick" aria-label="Theme" value={theme} onChange={(event) => setTheme(event.target.value as Theme)}>
              <option value="system">Match device</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>} />
          <Row className="is-wide" left={mark(PanelLeft)} title="Sidebar" meta={<span>Advanced adds activity and members</span>} right={
            <div className="a-seg" role="group" aria-label="Sidebar density">
              {(["basic", "advanced"] as const).map((mode) => <button key={mode} type="button" className={cx(navMode === mode && "is-on")}
                aria-pressed={navMode === mode} onClick={() => setNavMode(mode)}>{mode === "basic" ? "Basic" : "Advanced"}</button>)}
            </div>} />
        </Group>
      </div>
      <div className="c-set-column">
        <Group title="Money" note="Commune records what people pay each other. It never moves money.">
          <Row left={mark(HandCoins)} title="How people pay you" meta={<span>{takes}</span>} onOpen={() => go("pay-method")} right={chevron} />
          <Row left={mark(Coins)} title="Currencies" meta={<span>Each commune keeps its own currency. Pounds, euros and dollars are never added together.</span>} />
          {PLANS_OPEN ? null : <Row left={mark(CreditCard)} title="Your plan" meta={<span>Early access. There’s nothing to pay.</span>} />}
        </Group>
        {PLANS_OPEN ? <PlanCard userId={session?.userId} email={you.email || null} communeId={hub.id || undefined} people={hub.members.length} places={places.length} /> : null}
        {/* On a phone these are in the menu. */}
        <Group title="Your communes" className="is-wide">
          {hub.id ? <Row left={mark(SettingsIcon)} title={`${hub.name} settings`} meta={<span>Photo, name, place and currency</span>} onOpen={() => go("commune-settings")} right={chevron} /> : null}
          <Row left={mark(House)} title="Places" meta={<span>{places.length} {places.length === 1 ? "commune" : "communes"}. Switch, or start another.</span>} onOpen={() => go("communes")} right={chevron} />
        </Group>
        <Group title="Privacy and help">
          <Row left={mark(Lock)} title={<Link href="/privacy" className="c-set-link">Privacy</Link>} meta={<span>Who sees your pay links and notes</span>} right={chevron} />
          <Row left={mark(FileText)} title={<Link href="/terms" className="c-set-link">Terms of use</Link>} right={chevron} />
          <Row left={mark(CircleHelp)} title="Help and feedback" meta={<span>How Commune works, and writing to us</span>} onOpen={() => go("help")} right={chevron} />
          <Row left={mark(Info)} title="About" right={<span className="c-set-value">{RELEASE === "local" ? "This computer’s copy" : RELEASE}</span>} />
        </Group>
        <RowList label="Your account">
          <Row className="is-out" left={mark(LogOut)} title="Sign out" onOpen={() => void signOut()} />
        </RowList>
      </div>
    </div>
  );
}

export function CommuneSettingsScreen() {
  const {
    hub, session, go, setHubPhoto, updateCommune, snapshots, loadFullHistory,
  } = useApp();
  const [name, setName] = useState(hub.name);
  const [type, setType] = useState(hub.type);
  const [currency, setCurrency] = useState(hub.currency);
  const [location, setLocation] = useState<CommuneLocation>({
    address: hub.address ?? "",
    destination: hub.destination ?? "",
    stayName: hub.stayName ?? "",
    stayAddress: hub.stayAddress ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [exporting, setExporting] = useState<"" | "loading" | "error">("");
  // The database's rule, as its snapshot reports it.
  const currencyLocks = currencyLockedBy(snapshots[hub.id]);
  const canEdit = hub.role === "admin";
  const admins = (snapshots[hub.id]?.members ?? []).filter((member) => member.active !== false && member.role === "admin");
  const lastAdmin = canEdit && admins.length <= 1;
  const locationChanged = type === "Trip"
    ? location.destination.trim() !== (hub.destination ?? "") || location.stayName.trim() !== (hub.stayName ?? "") || location.stayAddress.trim() !== (hub.stayAddress ?? "")
    : location.address.trim() !== (hub.address ?? "");
  const hasChanges = name.trim() !== hub.name || type !== hub.type || currency !== hub.currency || locationChanged;
  const hasCustomPhoto = Boolean(session?.hubPhotos?.[hub.id]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!canEdit) return;
    setError("");
    setSaved(false);
    if (!name.trim()) {
      setError("Give this commune a name.");
      return;
    }
    setBusy(true);
    try {
      await updateCommune({ name, type, currency: currency ?? "GBP", ...location });
      setLocation(type === "Trip" ? { ...location, address: "" } : { address: location.address, destination: "", stayName: "", stayAddress: "" });
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save commune settings.");
    } finally {
      setBusy(false);
    }
  }

  // A file holds every expense, so the older ones are loaded first.
  async function download(save: (ledger: Snapshot) => void) {
    setExporting("loading");
    try {
      const ledger = await loadFullHistory();
      if (ledger) save(ledger);
      setExporting("");
    } catch {
      setExporting("error");
    }
  }

  if (!hub.id) {
    return <div className="a-empty"><h2>No commune selected.</h2><button className="a-btn" type="button" onClick={() => go("commune-new")}>Create a commune</button></div>;
  }

  const place = type === "Trip" ? location.destination : location.address;
  const me = hub.members.find((member) => member.userId === session?.userId);
  const changed = () => setSaved(false);
  return (
    <div className="c-commune-set">
      <div className="c-commune-cover">
        <div className={cx("a-commune-photo-preview", coverToneClass(hub))} role="img" aria-label={`${hub.name} cover photo`}>
          <CoverImage hub={hub} placement="preview" />
        </div>
        <div className="c-commune-cover-name">
          <p>{type}{place.trim() ? ` · ${place.trim()}` : ""}</p>
          <h2>{name.trim() || hub.name}</h2>
        </div>
      </div>
      <div className="c-commune-photo">
        <ImagePick
          label="Choose photo"
          clearLabel="Use original"
          hasCustom={hasCustomPhoto}
          maxEdge={1280}
          inputLabel={`Photo for ${hub.name}`}
          onPhoto={(dataUrl) => setHubPhoto(hub.id, dataUrl)}
          onClear={() => setHubPhoto(hub.id, null)}
        />
        <p className="r-note">Kept in this browser for now, so only you see it.</p>
      </div>
      <form className="c-commune-form" onSubmit={(event) => void save(event)}>
        <div className="a-field">
          <label htmlFor="commune-setting-name">Commune name</label>
          <input id="commune-setting-name" value={name} maxLength={LIMITS.communeName} disabled={!canEdit || busy} onChange={(event) => { setName(event.target.value); changed(); }} required />
        </div>
        <PillChoice label="Kind" options={[["Household", "Household"], ["Workspace", "Workspace"], ["Trip", "Trip"]]} value={type} disabled={!canEdit || busy}
          onChange={(next) => { setType(next); changed(); }} />
        <CommuneLocationFields type={type} value={location} onChange={(next) => { setLocation(next); changed(); }} disabled={!canEdit || busy} idPrefix="commune-setting" />
        <div className="a-field">
          <label htmlFor="commune-setting-currency">Currency</label>
          <select id="commune-setting-currency" value={currency} disabled={!canEdit || busy || currencyLocks.length > 0} onChange={(event) => { setCurrency(event.target.value as typeof currency); changed(); }}>
            <option value="GBP">Pounds (£)</option><option value="EUR">Euros (€)</option><option value="USD">Dollars ($)</option>
          </select>
          <p className="hint">{currencyHint(currencyLocks)}</p>
        </div>
        {error ? <p className="a-form-error" role="alert">{error}</p> : null}
        {saved ? <p className="a-form-success" role="status">Saved. Everyone in the commune sees the change.</p> : null}
        {canEdit ? <button className="r-btn is-primary is-lg is-block" type="submit" disabled={busy || !hasChanges}>{busy ? "Saving…" : "Save changes"}</button>
          : <p className="r-note">Only an admin can change these details.</p>}
      </form>
      <GroupChatSetting key={hub.id} />
      <section className="c-set-group" aria-labelledby="commune-records">
        <h3 className="r-kicker" id="commune-records">Records</h3>
        <div className="r-panel c-commune-files">
          <button type="button" disabled={!snapshots[hub.id] || exporting === "loading"} onClick={() => void download((ledger) =>
            downloadText(`${hub.name} expenses ${todayIso()}.csv`, expensesCsv(ledger), "text/csv;charset=utf-8"))}>
            <span className="r-icon" aria-hidden="true"><Sheet size={17} /></span>
            <span><strong>Download expenses</strong><small>A spreadsheet of every share, what was paid and what is left.</small></span>
          </button>
          <button type="button" disabled={!snapshots[hub.id] || exporting === "loading"} onClick={() => void download((ledger) =>
            downloadText(`${hub.name} records ${todayIso()}.json`, communeExportJson(ledger), "application/json"))}>
            <span className="r-icon" aria-hidden="true"><FileDown size={17} /></span>
            <span><strong>Download all records</strong><small>Everything you can see here. Passwords and door codes are left out.</small></span>
          </button>
        </div>
        {exporting === "loading" ? <p className="r-note" role="status">Loading earlier bills for the file…</p> : null}
        {exporting === "error" ? <p className="a-form-error" role="alert">Earlier bills couldn’t be loaded, so no file was made. Try again.</p> : null}
        <p className="r-note">Files are made on this device. Nothing is sent anywhere.</p>
      </section>
      <button className="r-btn is-danger is-md is-block" type="button" disabled={busy || lastAdmin} aria-describedby={lastAdmin ? "commune-last-admin" : undefined}
        onClick={() => setLeaving(true)}>Leave commune</button>
      {lastAdmin ? <p className="r-note is-centred" id="commune-last-admin">{hub.name} must keep an admin. Make someone else one in Members first.</p> : null}
      {leaving && me ? <MembershipDialog userId={me.userId} name={me.name} action="leave" onClose={() => setLeaving(false)} onDone={() => setLeaving(false)} /> : null}
    </div>
  );
}

/**
 * The commune's WhatsApp group. Commune leaves the chatting to the group the
 * house already has: an admin pastes its invite link and everyone gets one
 * tap to it from the Hub.
 */
function GroupChatSetting() {
  const { hub, setCommuneChatLink } = useApp();
  const saved = hub.chatLink ?? "";
  // What the admin is typing; until they type, the saved link.
  const [draft, setDraft] = useState<string | null>(null);
  const link = draft ?? saved;
  const changed = link.trim() !== saved;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const canEdit = hub.role === "admin";

  async function save(next: string) {
    setError(""); setDone("");
    const tidy = tidyGroupLink(next);
    if (tidy === null) {
      setError("Paste a WhatsApp group invite link. It starts with https://chat.whatsapp.com/");
      return;
    }
    setBusy(true);
    try {
      const stored = await setCommuneChatLink(tidy);
      setDraft(null);
      setDone(stored ? "Group chat linked for everyone." : "Group chat link removed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the group chat link.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="c-set-group" aria-labelledby="commune-chat">
    <h3 className="r-kicker" id="commune-chat">Group chat</h3>
    <form className="c-commune-form is-chat" onSubmit={(event) => { event.preventDefault(); void save(link); }}>
      {canEdit ? <div className="a-field">
        <label htmlFor="commune-setting-chat">WhatsApp group link</label>
        <input id="commune-setting-chat" type="url" inputMode="url" autoComplete="off" spellCheck={false}
          placeholder="https://chat.whatsapp.com/…" value={link} maxLength={300} disabled={busy}
          onChange={(event) => { setDraft(event.target.value); setDone(""); setError(""); }} />
        <p className="hint">In WhatsApp, open the group, tap its name, then Invite via link, and copy the link here. Only people in this commune see it.</p>
      </div> : <p className="r-note">{saved ? "An admin has linked this commune’s WhatsApp group." : "No group chat linked yet. An admin can add one."}</p>}
      {error ? <p className="a-form-error" role="alert">{error}</p> : null}
      {done ? <p className="a-form-success" role="status">{done}</p> : null}
      <div className="c-chat-foot">
        {canEdit && saved ? <button className="r-btn is-md is-secondary" type="button" disabled={busy} onClick={() => void save("")}>Remove link</button> : null}
        {saved ? <a className={cx("r-btn is-md", changed ? "is-secondary" : "is-primary")} href={saved} target="_blank" rel="noopener noreferrer">Open group chat</a> : null}
        {canEdit && (changed || !saved) ? <button className="r-btn is-md is-primary" type="submit" disabled={busy || !changed}>{busy ? "Saving…" : saved ? "Save link" : "Link group chat"}</button> : null}
      </div>
    </form>
  </section>;
}
