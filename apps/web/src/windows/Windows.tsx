import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { LIMITS } from "../data/limits";
import type { OperationKind } from "../data/operations";
import { useApp } from "../state";
import { Icon } from "../ui/Icon";
import { Avatar, Pill } from "../ui/widgets";
import { ImagePick } from "../ui/photos";
import { cx } from "../ui/cx";
import { CommuneLocationFields, EMPTY_COMMUNE_LOCATION } from "../ui/CommuneLocationFields";
import { newRequestId } from "../data/requestId";
import { commandFailure, UNCERTAIN_RETRY_SAFE } from "../data/commands";
import { formatReminderDay } from "../data/reminders";
import { buildStatement, statementCsv } from "../data/statement";
import { NoteHistory } from "../ui/NoteHistory";
import { DiscardQuestion, LeaveWithParent, useFormError, useTypedText } from "../ui/components";
import { firstWord, namesInWords, showToast } from "../ui/Toast";
import { LayoutMotion } from "../ui/motion";
import { RecoveryBoundary, WindowRecovery } from "../shell/Recovery";
import { NoteForm } from "./NoteForm";
import { allocateExpense, formatMoney, netBalances, type SplitMethod } from "@commune/core";
import { FEATURES } from "../features";
import { addDays, todayIso } from "../data/operations";
import { AmountField, BillSlip } from "../ui/BillSlip";
import { SplitEditor } from "../ui/SplitEditor";
import { moneyInputError, parseMoneyInput } from "../data/moneyInput";
import { lazyComponent } from "../shell/lazyComponent";
import { PayeeLinks, PayLinksEditor } from "../ui/PayLinks";
import { Bill } from "./Bill";
import { Notifications } from "./Notifications";

// Schedule items and announcements open less often: their windows load when
// first opened (or once the browser is idle), behind the record skeleton.
const OperationView = lazyComponent(() => import("./OperationsWindows").then((m) => m.OperationView));
const OperationNew = lazyComponent(() => import("./OperationsWindows").then((m) => m.OperationNew));
const OperationEdit = lazyComponent(() => import("./OperationsWindows").then((m) => m.OperationEdit));
const AnnouncementNew = lazyComponent(() => import("./AnnouncementWindows").then((m) => m.AnnouncementNew));

/** Windows that are a page of their own on a phone, with Back at the left of the bar. */
const PAGES = new Set(["expense", "notices"]);
/** Forms the phone app opens as a sheet: a title, where it goes, the fields and one button. */
const SHEETS = new Set(["note-new", "note-edit", "operation-new", "operation-edit", "profile"]);

export function Windows() {
  const {
    window,
    screen,
    closeWindow,
    notes,
    noteKey,
    selectedExpense,
    selectedOperation,
    addNote,
    updateNote,
    mutationPending,
    contentLoading,
    contentError,
    expenseRead,
    retryExpenseRead,
    refresh,
    watchTypedText,
    leaveAsked,
    answerLeave,
    hub,
    you,
  } = useApp();
  const frameRef = useRef<HTMLDivElement>(null);
  const inlineNote = window === "note" && screen === "notes" && Boolean(notes[noteKey]);
  const isOpen = Boolean(window) && !inlineNote;
  // Escape, the backdrop and the close button ask first when typed text
  // would be lost. Cancel in a form is a choice already made.
  const typed = useTypedText();
  const [asking, setAsking] = useState(false);
  // What is being added to the calendar, so the title can say so.
  const [adding, setAdding] = useState<OperationKind>("task");
  useEffect(() => { if (window !== "operation-new") setAdding("task"); }, [window]);
  const dismiss = () => {
    if (mutationPending) return;
    if (typed.hasTyped()) setAsking(true);
    else closeWindow();
  };
  const dismissRef = useRef(dismiss);
  useEffect(() => { dismissRef.current = dismiss; });
  useEffect(() => { if (!isOpen) setAsking(false); }, [isOpen]);
  // Back asks too (see heldUrl in state.tsx).
  useEffect(() => isOpen ? watchTypedText(typed.hasTyped) : undefined, [isOpen, typed.hasTyped, watchTypedText]);
  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = frameRef.current;
    if (!frame) return;
    frame.focus();
    const onKey = (event: KeyboardEvent) => {
      // A native modal opened from this window (a reminder preview, a receipt
      // form) owns Escape and Tab until it closes.
      if (document.querySelector("dialog[open]")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        dismissRef.current();
      }
      if (event.key !== "Tab") return;
      const controls = Array.from(frame.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]',
      )).filter((element) => !element.closest('[hidden], [inert]') && getComputedStyle(element).visibility !== "hidden" && !element.closest('[style*="display: none"]'));
      const first = controls[0];
      const last = controls.at(-1);
      if (!first || !last) { event.preventDefault(); frame.focus(); return; }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === frame)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === frame)) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus();
    };
  }, [isOpen]);
  useEffect(() => { if (window) frameRef.current?.focus(); }, [window]);
  if (!window || inlineNote) return null;
  const waitingForRecord = (contentLoading && ["expense", "expense-paid", "note", "note-edit", "operation", "operation-edit"].includes(window)) || !!expenseRead;
  const recordError = contentLoading ? contentError : expenseRead === "failed" ? "That expense couldn’t be loaded. Try again." : null;
  const title =
    window === "expense" || window === "expense-paid"
      ? selectedExpense?.name ?? "Expense"
      : window === "note"
      ? notes[noteKey]?.title ?? "Note"
      : window === "operation"
        ? selectedOperation?.title ?? "Schedule item"
        : window === "operation-edit" ? selectedOperation?.kind === "event" ? "Edit event" : "Edit chore"
        : window === "operation-new" && adding === "event" ? "Add an event"
        : titleFor(window);
  const sheetLine = window === "note-new" || window === "note-edit" ? `Everyone in ${hub.name} can see it.` : window === "profile" ? you.email : hub.name;
  const barLabel = window === "expense" && selectedExpense ? "Bill"
    : window === "operation" && selectedOperation ? (selectedOperation.kind === "task" ? "Task" : "Event") : "";

  return (
    <div className="a-windows">
      <LeaveWithParent />
      <button className="a-window-back" data-leave="scrim" type="button" tabIndex={-1} aria-hidden="true" onClick={() => { frameRef.current?.focus(); dismiss(); }} />
      <div ref={frameRef} data-leave="surface" tabIndex={-1} className={cx("a-window-frame", window === "add-expense" && "is-bill", SHEETS.has(window) && "is-sheet", PAGES.has(window) && "is-page")} role="dialog" aria-modal="true" aria-labelledby="commune-window-title" onInput={typed.onInput}>
        <header className="a-window-bar">
          {/* A record's window says what it is, as the phone app's screens do; its name leads the page below. */}
          {/* Left of the bar: a record's own quiet action, such as a task's Remove, placed here by the record. */}
          {window === "operation" && barLabel ? <div className="a-window-lead" id="commune-window-lead" /> : null}
          {barLabel ? <h2 id="commune-window-title"><span className="c-visually-hidden">{title}</span><span aria-hidden="true">{barLabel}</span></h2>
            : SHEETS.has(window) ? <div className="a-window-title"><h2 id="commune-window-title">{title}</h2><p>{sheetLine}</p></div>
            : <h2 id="commune-window-title">{title}</h2>}
          <button className="a-window-x" type="button" aria-label={window === "add-expense" ? "Cancel and close" : "Close"} disabled={mutationPending} onClick={dismiss}>
            {window === "add-expense" ? <span className="c-window-cancel">Cancel</span> : null}
            {PAGES.has(window) ? <ChevronLeft className="a-window-chevron" size={24} aria-hidden="true" /> : null}
            <Icon name="close" size={16} />
          </button>
        </header>
        <div className="a-window-body">
          <MotionScope />
          {waitingForRecord ? recordError ? <div role="alert"><p>{recordError}</p>
            <button className="a-btn" type="button" onClick={() => contentLoading ? void refresh() : retryExpenseRead()}>Try again</button></div> :
            <div className="c-window-record-loading" role="status" aria-label="Loading selected record"><span /><span /><span /></div> :
          <RecoveryBoundary resetKey={`${window} ${selectedExpense?.id ?? ""} ${noteKey} ${selectedOperation?.id ?? ""}`}
            fallback={(retry) => <WindowRecovery retry={retry} />}>
          <Suspense fallback={<div className="c-window-record-loading" role="status" aria-label="Loading"><span /><span /><span /></div>}>
          {window === "notices" && <Notifications />}
          {window === "reminder-preview" && <ReminderPreview />}
          {window === "add-expense" && <AddExpense />}
          {window === "expense" && <Bill />}
          {window === "expense-paid" && <ExpensePaid />}
          {window === "commune-new" && <CommuneNew />}
          {window === "member-invite" && <MemberInvite />}
          {window === "profile" && <Profile />}
          {window === "breakdown" && <Breakdown />}
          {window === "pay" && <Pay />}
          {window === "pay-method" && <PayMethod />}
          {window === "note" && <NoteCardView />}
          {window === "note-new" && <NoteForm key="new" onSave={addNote} />}
          {window === "note-edit" && (notes[noteKey]
            ? <NoteForm key={noteKey} initial={{ ...notes[noteKey], id: noteKey }} onSave={updateNote} />
            : <p className="a-window-note" role="alert">This note is no longer available.</p>)}
          {window === "operation" && <OperationView />}
          {window === "operation-new" && <OperationNew onKind={setAdding} />}
          {window === "operation-edit" && <OperationEdit />}
          {window === "announcement-new" && <AnnouncementNew />}
          </Suspense>
          </RecoveryBoundary>}
        </div>
      </div>
      {asking ? <DiscardQuestion onDiscard={() => { setAsking(false); closeWindow(); }} onKeep={() => setAsking(false)} />
        : leaveAsked ? <DiscardQuestion onDiscard={() => answerLeave(true)} onKeep={() => answerLeave(false)} /> : null}
    </div>
  );
}

/** Rows in a window answer in place too, while it is open. */
function MotionScope() {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const body = ref.current?.parentElement;
    return body ? new LayoutMotion(body).start() : undefined;
  }, []);
  return <i ref={ref} hidden />;
}

function titleFor(id: string): string {
  const map: Record<string, string> = {
    notices: "Notifications",
    "reminder-preview": "Reminders",
    "add-expense": "Add a bill",
    expense: "Expense",
    "expense-paid": "Expense",
    "commune-new": "New commune",
    "member-invite": "Invite",
    profile: "Profile",
    breakdown: "Breakdown",
    pay: "Settle a share",
    "pay-method": "How people pay you",
    "note-new": "Add a note",
    "note-edit": "Edit note",
    "operation-new": "Add a chore",
    "operation-edit": "Edit",
    "announcement-new": "Post an announcement",
  };
  return map[id] ?? id;
}

function ReminderPreview() {
  const { closeWindow, go } = useApp();
  return (
    <section className="a-window">
      <p className="a-window-kicker">Reminders</p>
      <h3>No reminder was sent.</h3>
      <p className="a-window-note">
        Open an outstanding expense share to send an eligible Nudge, or a fund
        pledge to send an eligible Chase. The server checks the recipient, due
        date, outstanding amount, and cooldown before creating an in-app notice.
      </p>
      <div className="a-field-row">
        <button className="a-btn ghost" type="button" onClick={closeWindow}>Got it</button>
        <button className="a-btn" type="button" onClick={() => go("settle")}>Open settlement</button>
      </div>
    </section>
  );
}

function AddExpense() {
  const {
    go,
    closeWindow,
    closeSavedWindow,
    hub,
    you,
    session,
    recordExpense,
    splitTemplates,
    expenseTemplateId,
  } = useApp();
  const members = hub.members.flatMap((member) => member.userId ? [{ ...member, userId: member.userId }] : []);
  const initialTemplate = splitTemplates.find(template => template.id === expenseTemplateId && !template.archivedAt && template.participants.every(item => members.some(member => member.userId === item.userId)));
  const [what, setWhat] = useState("");
  const [amount, setAmount] = useState(() => initialTemplate?.method === "Exact" ? (initialTemplate.participants.reduce((total, item) => total + (parseMoneyInput(item.value) ?? 0), 0) / 100).toFixed(2) : "");
  const [due, setDue] = useState(() => addDays(todayIso(), 7));
  const [payer, setPayer] = useState(session?.userId ?? "");
  const [category, setCategory] = useState("Other");
  const [templateId,setTemplateId] = useState(initialTemplate?.id ?? "");
  const [includedIds, setIncludedIds] = useState<string[]>(() => initialTemplate?.participants.map(item => item.userId) ?? members.map(member => member.userId));
  const [method, setMethod] = useState<SplitMethod>(initialTemplate?.method ?? "Equal");
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(initialTemplate?.participants.map(item => [item.userId, item.value]) ?? []));
  const [saving, setSaving] = useState(false);
  const { error, setError, invalid, message } = useFormError();
  const [amountOnly, setAmountOnly] = useState(() => globalThis.matchMedia?.("(max-width: 560px)").matches === true && !amount);
  const amountRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const openedOn = useRef(amountOnly);
  useEffect(() => {
    if (amountOnly || !openedOn.current) amountRef.current?.focus();
    else titleRef.current?.focus();
  }, [amountOnly]);
  // One id for this form: every retry reuses it, so the server records the
  // expense once. After an unconfirmed attempt the fields lock, so a retry is
  // the same expense.
  const requestId = useRef(newRequestId());
  const [uncertain, setUncertain] = useState(false);
  const amountMinor = parseMoneyInput(amount, hub.currency);
  // Someone who leaves while the form is open drops out of the preview as well
  // as the save, so the two always split between the same people.
  const included = members.filter((member) => includedIds.includes(member.userId));
  const includedUserIds = included.map(member => member.userId);
  let allocations: ReturnType<typeof allocateExpense> = [];
  let splitError = "";
  try { allocations = allocateExpense(amountMinor ?? 0, includedUserIds, method, values, hub.currency); }
  catch (cause) { splitError = cause instanceof Error ? cause.message : "Check the split."; }

  function done() {
    if (amountMinor) { setError(""); setAmountOnly(false); }
    else setError(moneyInputError(amount, hub.currency, "Type the amount first."), "exp-amt");
  }
  function applyTemplate(id: string) {
    setTemplateId(id);
    const template = splitTemplates.find((item) => item.id === id);
    if (!template) { setIncludedIds(members.map((member) => member.userId)); setMethod("Equal"); setValues({}); return; }
    if (template.participants.some((item) => !members.some((member) => member.userId === item.userId))) {
      setError("This template includes a former member. Update it in Templates first."); setTemplateId(""); return;
    }
    setIncludedIds(template.participants.map((item) => item.userId));
    setMethod(template.method);
    setValues(Object.fromEntries(template.participants.map((item) => [item.userId, item.value])));
    setError("");
    if (template.method === "Exact" && !amount.trim()) setAmount((template.participants.reduce((total, item) => total + (parseMoneyInput(item.value) ?? 0), 0) / 100).toFixed(2));
  }

  async function save() {
    const name = what.trim();
    if (!name) {
      setError("Say what it was for.", "exp-what");
      return;
    }
    if (amountMinor === null || amountMinor < included.length) {
      setError(moneyInputError(amount, hub.currency, "Enter a valid amount of at least one penny per selected person."), "exp-amt");
      return;
    }
    // The split has no single field: its message, just after it, takes focus.
    if (!included.length) {
      setError("Choose at least one person in the split.", "exp-split");
      return;
    }
    if (splitError) { setError(splitError, "exp-split"); return; }
    setSaving(true);
    setError("");
    try {
      const id = await recordExpense({
        name,
        amountMinor,
        dueOn: due || null,
        shareUserIds: included.map((member) => member.userId),
        allocations,
        paidByUserId:payer,
        category,
        requestId: requestId.current,
      });
      // The form closes on save, and the line says who can now see it.
      const others = included.filter((member) => member.userId !== you.id).map((member) => firstWord(member.name));
      const communeId = hub.id;
      closeSavedWindow();
      showToast({
        text: others.length ? `${name} added. ${namesInWords(others)} can see their share.` : `${name} added.`,
        action: { label: "View", run: () => go("expense", { expense: id, hub: communeId }) },
      });
    } catch (cause) {
      const failure = commandFailure(cause, "Couldn’t add it.");
      if (!failure.rejected) setUncertain(true);
      // Once an attempt may have saved, a later refusal does not mean nothing was.
      setError(!failure.rejected ? UNCERTAIN_RETRY_SAFE
        : uncertain || /already used for a different/i.test(failure.message)
          ? "An earlier attempt may already have been saved. Close this and check Expenses before adding it again."
          : `${failure.message.replace(/\.$/, "")}. Nothing was saved.`);
    } finally {
      setSaving(false);
    }
  }

  if (!hub.id) {
    return (
      <section className="a-window">
        <h3>Create a commune first.</h3>
        <p className="a-window-note">An expense needs a commune and at least one member.</p>
        <button className="a-btn" type="button" onClick={() => go("commune-new")}>Create a commune</button>
      </section>
    );
  }

  const amountField = <div>
    <AmountField id="exp-amt" value={amount} onChange={(next) => { setAmount(next); if (error) setError(""); }} currency={hub.currency} inputRef={amountRef}
      disabled={saving || uncertain} hint={hub.name} {...invalid("exp-amt")} />
    {message("exp-amt")}
  </div>;

  // On a phone the amount comes first, on its own, above the number keyboard.
  if (amountOnly) return (
    <form className="c-bill-form is-amount" onSubmit={(event) => { event.preventDefault(); done(); }}>
      {amountField}
      <button className="r-btn is-primary is-lg is-block" type="submit" disabled={!amountMinor}>Done</button>
    </form>
  );

  return (
    <form className="c-bill-form" noValidate onSubmit={(event) => { event.preventDefault(); if (!saving) void save(); }}>
      {amountField}
      <BillSlip title={what} onTitle={setWhat} titleProps={{ id: "exp-what", ref: titleRef, ...invalid("exp-what") }} titleError={message("exp-what")}
        payer={payer} onPayer={setPayer} payerFixed={hub.role !== "admin"} people={members} youId={you.id}
        category={category} onCategory={setCategory} due={due} onDue={setDue} disabled={saving || uncertain}>
        {FEATURES.templates && splitTemplates.some((template) => !template.archivedAt) ? <label className="c-slip-date c-slip-template">Saved split
          <select value={templateId} disabled={saving || uncertain} onChange={(event) => applyTemplate(event.target.value)}>
            <option value="">Custom split</option>
            {splitTemplates.filter((template) => !template.archivedAt).map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
          </select></label> : null}
        <SplitEditor members={members} includedIds={includedUserIds} onIncludedIds={setIncludedIds} method={method} onMethod={setMethod} values={values} onValues={setValues}
          amountMinor={amountMinor} currency={hub.currency} disabled={saving || uncertain} paidByUserId={payer} />
      </BillSlip>
      {message("exp-split")}
      {message()}
      <div className="c-bill-form-foot">
        <button className="r-btn is-md is-secondary is-cancel" type="button" disabled={saving} onClick={closeWindow}>Cancel</button>
        <button className="r-btn is-md is-primary" type="submit" disabled={saving}>{saving ? "Adding…" : amountMinor ? `Add ${formatMoney(amountMinor, hub.currency)}` : "Add the bill"}</button>
      </div>
    </form>
  );
}

function ExpensePaid() {
  const { go, closeWindow, selectedExpense } = useApp();
  if (!selectedExpense) {
    return (
      <section className="a-window">
        <p className="a-window-note">That expense isn’t in this hub.</p>
      </section>
    );
  }
  return (
    <section className="a-window">
      <p className="a-window-kicker">Expense</p>
      <div className="a-fund-hero">
        <div>
          <span className="a-hero-kicker">{selectedExpense.category}</span>
          <strong>{selectedExpense.name}</strong>
          <p>See each person’s current share status in this commune.</p>
        </div>
        <Pill tone={selectedExpense.status}>{selectedExpense.statusLabel}</Pill>
      </div>
      <p className="a-window-note">
        Commune does not move money. The bill payer confirms an individual
        share after receiving payment outside the app.
      </p>
      <div className="a-field-row">
        <button className="a-btn ghost" type="button" onClick={closeWindow}>
          Close
        </button>
        <button className="a-btn" type="button" onClick={() => go("settle")}>
          Open settlement
        </button>
      </div>
    </section>
  );
}

function CommuneNew() {
  const { closeWindow, createHub } = useApp();
  const [name, setName] = useState("");
  const [type, setType] = useState<"Household" | "Workspace" | "Trip">("Household");
  const [currency, setCurrency] = useState("GBP");
  const [location, setLocation] = useState(EMPTY_COMMUNE_LOCATION);
  const [saving, setSaving] = useState(false);
  const { setError, invalid, message } = useFormError();

  async function create() {
    if (!name.trim()) {
      setError("Name the commune before creating it.", "new-name");
      return;
    }
    setError("");
    setSaving(true);
    try {
      await createHub({ name: name.trim(), type, currency, ...location });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the commune.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="a-window">
      <p className="a-window-kicker">Places</p>
      <div className="a-field">
        <label htmlFor="new-name">Name</label>
        <input id="new-name" type="text" maxLength={LIMITS.communeName} value={name} onChange={(e) => setName(e.target.value)} {...invalid("new-name")} />
        <span className="a-field-limit">{name.length}/{LIMITS.communeName}</span>
        {message("new-name")}
      </div>
      <div className="a-field half">
        <label htmlFor="new-type">Type</label>
        <select
          id="new-type"
          value={type}
          onChange={(e) => setType(e.target.value as "Household" | "Workspace" | "Trip")}
        >
          <option>Household</option>
          <option>Workspace</option>
          <option>Trip</option>
        </select>
      </div>
      <div className="a-field half">
        <label htmlFor="new-cur">Currency</label>
        <select id="new-cur" value={currency} onChange={(e) => setCurrency(e.target.value)}>
          <option value="GBP">£ GBP</option>
          <option value="USD">$ USD</option>
          <option value="EUR">€ EUR</option>
        </select>
      </div>
      <CommuneLocationFields type={type} value={location} onChange={setLocation} disabled={saving} idPrefix="new-commune" />
      <div className="a-field-row">
        <button className="a-btn ghost" type="button" onClick={closeWindow}>
          Cancel
        </button>
        <button
          className="a-btn"
          type="button"
          onClick={() => void create()}
          disabled={saving}
        >
          {saving ? "Creating…" : "Create"}
        </button>
      </div>
      {message()}
    </section>
  );
}

function MemberInvite() {
  const { closeWindow, createInvite, sendInviteEmail, hub } = useApp();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [sent, setSent] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const { error, setError, invalid, message } = useFormError();

  async function create(emailDelivery: boolean) {
    if (saving) return;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError("Enter a valid email address.", "inv-email");
      return;
    }
    setSaving(true);
    setSendingEmail(emailDelivery);
    setError("");
    try {
      let inviteToken = token;
      if (!inviteToken) {
        const invite = await createInvite(email.trim(), role);
        inviteToken = invite.token;
        setToken(inviteToken);
        setUrl(invite.url);
      }
      if (emailDelivery) {
        await sendInviteEmail(inviteToken);
        setSent(true);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the invite.");
    } finally {
      setSaving(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError("Copy failed. Select the link below and copy it manually.");
    }
  }

  return (
    <form className="a-window" onSubmit={(event) => { event.preventDefault(); void create(true); }}>
      <p className="a-window-note">Invite someone to {hub.name}. Send an email invitation or create a link to share yourself.</p>
      <div className="a-field">
        <label htmlFor="inv-email">Email</label>
        <input id="inv-email" type="email" required placeholder="name@example.com" maxLength={LIMITS.email} value={email} disabled={Boolean(url) || saving} onChange={(event) => setEmail(event.target.value)} {...invalid("inv-email")} />
        {message("inv-email")}
      </div>
      <div className="a-field">
        <label htmlFor="inv-role">Role</label>
        <select id="inv-role" value={role} disabled={Boolean(url) || saving} onChange={(event) => setRole(event.target.value as "member" | "admin")}>
          <option value="member">Member</option>
          <option value="admin">Admin</option>
        </select>
        <p className="a-window-note">{role === "admin" ? "Admins can manage commune settings, members and invitations." : "Members can take part in shared expenses and commune activity."}</p>
      </div>
      {sent ? <p role="status" className="a-window-note">Invitation email sent to {email.trim()}. Delivery to their inbox may take a moment.</p> : null}
      {url ? (
        <div className="a-field">
          <label htmlFor="inv-link">Invitation link</label>
          <input id="inv-link" value={url} readOnly onFocus={(event) => event.target.select()} />
          <p className="a-window-note">{sent ? "You can also share this link directly." : "The invitation link is ready. Email sending has not been confirmed."} Only {email.trim()} can accept it after verifying their email. The link expires in seven days.</p>
        </div>
      ) : null}
      {message()}
      <div className="a-field-row">
        <button className="a-btn ghost" type="button" onClick={closeWindow}>
          Close
        </button>
        <button className="a-btn ghost" type="button" disabled={saving || hub.role !== "admin"} onClick={() => void (url ? copy() : create(false))}>
          {saving && !sendingEmail ? "Creating…" : url ? (copied ? "Copied" : "Copy link") : "Create link only"}
        </button>
        <button className="a-btn" type="submit" disabled={saving || sent || hub.role !== "admin"}>
          {saving && sendingEmail ? "Sending…" : sent ? "Email sent" : error && token ? "Retry email" : "Send invitation"}
        </button>
      </div>
      {hub.role !== "admin" ? <p className="a-window-note">Only a commune admin can invite people.</p> : null}
    </form>
  );
}

function Profile() {
  const { closeWindow, you, setAvatar } = useApp();
  return (
    <div className="c-sheet-form">
      <div className="c-you-photo">
        <Avatar tone="maya" initials={you.initials} className="r-face is-88" decorative />
        <strong>{you.name}</strong>
        <ImagePick label={you.photo ? "Change photo" : "Use your own photo"} clearLabel="Remove" hasCustom={Boolean(you.photo)} maxEdge={320} inputLabel="Your photo"
          onPhoto={setAvatar} onClear={() => setAvatar(null)} />
        <p className="r-note">Your photo is saved in this browser, for you to see.</p>
      </div>
      <button className="r-btn is-primary is-lg is-block" type="button" onClick={closeWindow}>Done</button>
    </div>
  );
}

function Breakdown() {
  const { go, hub, expenses, voidedExpenses, session, snapshots, expenseHistory, loadFullHistory, personName } = useApp();
  // A statement covers everything shared with that person, so it waits for every older expense.
  const [historyFailed, setHistoryFailed] = useState(false);
  useEffect(() => {
    if (expenseHistory.complete || historyFailed) return;
    let open = true;
    loadFullHistory().catch(() => { if (open) setHistoryFailed(true); });
    return () => { open = false; };
  }, [expenseHistory.complete, historyFailed, loadFullHistory]);
  const history = expenseHistory.complete ? "ready" : historyFailed ? "error" : "loading";
  const others = hub.members.filter((member) => member.userId !== session?.userId);
  const ledger = [...expenses, ...voidedExpenses];
  // People who have left keep their statements, listed under their own
  // heading when there is anything between you.
  const former = session ? (snapshots[hub.id]?.members ?? []).filter((member) => member.active === false &&
    member.userId !== session.userId && buildStatement(ledger, session.userId, member.userId, member.name).entries.length > 0) : [];
  const people = [...others, ...former];
  const [statementWith, setStatementWith] = useState(people[0]?.userId ?? "");
  const other = people.find((member) => member.userId === statementWith) ?? people[0];
  const statement = other && session
    ? buildStatement(ledger, session.userId, other.userId, other.name)
    : null;
  // The same figure Members shows for this person.
  const net = other && session ? netBalances(expenses, session.userId).get(other.userId) ?? 0 : 0;
  function downloadStatement() {
    if (!statement || !other) return;
    const blob = new Blob([statementCsv(statement, hub.currency)], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${hub.name} - statement with ${other.name}.csv`.replace(/[\\/:*?"<>|]+/g, " ");
    link.click();
    URL.revokeObjectURL(link.href);
  }
  const moves = expenses.flatMap((expense) => expense.shares
    .filter((share) => share.userId !== expense.paidByUserId && share.amountMinor > share.settledMinor)
    .filter((share) => share.userId === session?.userId || expense.paidByUserId === session?.userId)
    .map((share) => ({ expense, share })));
  return (
    <section className="a-window">
      <p className="a-window-kicker">Settle</p>
      <div className="a-toolbar">
        <button className="a-btn" type="button" onClick={() => go("settle")}>
          Open settlement
        </button>
      </div>
      <div className="a-card a-owes">
        {moves.map(({ expense, share }) => {
          return (
          <button
            className="a-move"
            type="button"
            key={share.id}
            onClick={() => go("expense", { expense: expense.id })}
          >
            <div className="a-arrow">→</div>
            <div>
              <div className="names">{expense.paidByUserId === session?.userId ? `${personName(share.userId, "A former member", { left: true })} → You` : `You → ${personName(expense.paidByUserId, "Bill payer", { left: true })}`}</div>
              <div className="why">{expense.name}</div>
            </div>
            <div className="amt">{formatMoney(share.amountMinor - share.settledMinor, hub.currency)}</div>
          </button>
        );})}
        {!moves.length ? <p className="a-window-note">No outstanding shares for you in this commune.</p> : null}
      </div>
      {other && history === "loading" ? <p className="a-window-note" role="status">Loading earlier expenses for the statement…</p> : null}
      {other && history === "error" ? <div role="alert"><p className="a-window-note">Earlier expenses couldn’t be loaded, so the statement isn’t shown.</p>
        <button className="a-btn ghost" type="button" onClick={() => setHistoryFailed(false)}>Try again</button></div> : null}
      {other && statement && history === "ready" ? (
        <section className="c-statement" aria-label="Statement">
          <div className="a-field">
            <label htmlFor="statement-member">Statement with</label>
            <select id="statement-member" value={other.userId} onChange={(event) => setStatementWith(event.target.value)}>
              {others.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}
              {former.length ? <optgroup label="Former members">
                {former.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}
              </optgroup> : null}
            </select>
          </div>
          <p className="c-statement-net" role="status">
            {net > 0 ? `${other.name} owes you ${formatMoney(net, hub.currency)}.`
              : net < 0 ? `You owe ${other.name} ${formatMoney(-net, hub.currency)}.`
                : `You and ${other.name} are square.`}
          </p>
          {statement.entries.length ? (
            <ol className="c-statement-list">
              {statement.entries.map((entry) => (
                <li key={entry.key} className={entry.kind === "voided" ? "is-voided" : undefined}>
                  <button type="button" onClick={() => go("expense", { expense: entry.expenseId })}>
                    <span className="c-statement-day">{formatReminderDay(entry.on)}</span>
                    <span className="c-statement-what">{entry.description}</span>
                    <span className="c-statement-amount">{entry.kind === "voided" ? "Not counted"
                      : `${entry.amountMinor > 0 ? "+" : "−"}${formatMoney(Math.abs(entry.amountMinor), hub.currency)}`}</span>
                    <span className="c-statement-balance">{formatMoney(Math.abs(entry.balanceMinor), hub.currency)} {entry.balanceMinor > 0 ? "to you" : entry.balanceMinor < 0 ? "to them" : ""}</span>
                  </button>
                </li>
              ))}
            </ol>
          ) : <p className="a-window-note">Nothing shared with {other.name} yet.</p>}
          <p className="c-statement-note">+ adds to what {other.name} owes you; − reduces it or adds to what you owe. Voided bills are listed but never counted.</p>
          {statement.entries.length ? <button className="a-btn ghost" type="button" onClick={downloadStatement}>Download CSV</button> : null}
        </section>
      ) : null}
    </section>
  );
}

function Pay() {
  const { go, closeWindow, selectedExpense, hub, session, personName } = useApp();
  const share = selectedExpense?.shares.find((item) => item.userId === session?.userId);
  const outstanding = share ? share.amountMinor - share.settledMinor : 0;
  return (
    <section className="a-window">
      <p className="a-window-kicker">Settle</p>
      <div className="a-pay-hero">
        <span className="a-hero-kicker">{selectedExpense ? `You → ${personName(selectedExpense.paidByUserId, "bill payer", { left: true })}` : "Payment"}</span>
        <strong>{formatMoney(outstanding, hub.currency)}</strong>
        <p>
          Commune does not move money. Pay the bill payer in your own app, then tell them in Commune;
          they confirm your share after receiving it.
        </p>
      </div>
      {selectedExpense && outstanding > 0 ? <PayeeLinks userId={selectedExpense.paidByUserId} name={personName(selectedExpense.paidByUserId, "The bill payer")}
        amountMinor={outstanding} currency={hub.currency} note={selectedExpense.name} /> : null}
      <div className="a-field-row">
        <button className="a-btn ghost" type="button" onClick={closeWindow}>
          Close
        </button>
        {selectedExpense ? <button className="a-btn" type="button" onClick={() => go("expense", { expense: selectedExpense.id })}>View share</button> : null}
      </div>
    </section>
  );
}

function PayMethod() {
  const { closeWindow } = useApp();
  return (
    <section className="a-window">
      <p className="a-window-kicker">You</p>
      <p className="a-window-note">When someone owes you, they see these with the amount filled in where the app allows it. Only people in your communes can see them, and leaving a commune stops sharing them there.</p>
      <PayLinksEditor />
      <p className="a-window-note">Commune never moves money and never sees your bank login. These are only the details you choose to share.</p>
      <div className="a-field-row">
        <button className="a-btn" type="button" onClick={closeWindow}>Done</button>
      </div>
    </section>
  );
}

function NoteCardView() {
  const { notes, noteKey, go, closeWindow } = useApp();
  const card = notes[noteKey];
  if (!card) {
    return (
      <section className="a-window">
        <p className="a-window-note">That note isn’t here.</p>
      </section>
    );
  }
  return (
    <section className="a-window">
      <div className="a-fund-hero">
        <div>
          <span className="a-hero-kicker">{card.kicker}</span>
          <strong>{card.title}</strong>
          <p>{card.lede}</p>
        </div>
        <Pill tone="sage">{card.pill}</Pill>
      </div>
      <div className="a-note-facts">
        {card.facts.map(([k, v]) => (
          <div key={k} className="a-note-fact">
            <span>{k}</span>
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      <p className="a-window-note">{card.body}</p>
      <NoteHistory noteId={noteKey} />
      <div className="a-field-row">
        <button className="a-btn ghost" type="button" onClick={closeWindow}>
          Close
        </button>
        <button className="a-btn ghost" type="button" onClick={() => go("note-new")}>
          Add another
        </button>
        <button className="a-btn" type="button" onClick={() => go("note-edit", { note: noteKey })}>
          Edit note
        </button>
      </div>
    </section>
  );
}
