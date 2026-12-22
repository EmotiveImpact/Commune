import { useEffect, useId, useState, type FormEvent } from "react";
import { Check, Star } from "lucide-react";
import { useApp } from "../state";
import { money, type CurrencyCode } from "../live/model";
import { commandFailure } from "../data/commands";
import { firstName, joinAnd } from "../data/words";
import {
  bankDetailsText, formatSortCode, payLinkHref, payLinkLabel, PAY_PROVIDER_NAME, PAY_PROVIDERS,
  type PayLink, type PayLinkInput, type PayProvider,
} from "../data/payLinks";
import { PayMark } from "./PayMark";
import { Face } from "./rows";
import { Dialog, Feedback, Field } from "./components";
// Styles sit with the other money surfaces.
import "../screens/Money.css";

/**
 * How the bill payer likes to be paid, shown to the person who owes them.
 * Each link opens the payer's own app; Commune records nothing until the
 * person reports the payment.
 */
export function PayeeLinks({ userId, communeId, name, amountMinor, currency, note, onOpen }: {
  userId: string | null | undefined; communeId?: string; name: string; amountMinor: number; currency: CurrencyCode; note?: string;
  /** Runs when one of their apps is opened, so Commune can ask afterwards whether it went. */
  onOpen?: (link: PayLink) => void;
}) {
  const { payLinksFor, loadPayLinksFor } = useApp();
  const links = payLinksFor(userId, communeId);
  const [copied, setCopied] = useState(false);
  const amount = money(amountMinor, currency);
  const unread = links === null;
  useEffect(() => {
    if (unread) void loadPayLinksFor(communeId).catch(() => undefined);
  }, [unread, communeId, loadPayLinksFor]);
  // Only a summary of this commune is held: say nothing rather than "none" until its record arrives.
  if (links === null) return null;
  if (!links.length) {
    return <p className="c-pay-none">{name} hasn’t added how they like to be paid. Pay them however you usually do.</p>;
  }
  async function copy(link: PayLink) {
    try {
      await navigator.clipboard.writeText(bankDetailsText(link));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return <div className="c-pay-links" aria-label={`How ${name} likes to be paid`}>
    {links.map((link) => {
      const target = payLinkHref(link, amountMinor, currency, note);
      return <div className="c-pay-link" key={link.provider}>
        <PayMark provider={link.provider} />
        <span className="c-pay-copy">
          <strong>{PAY_PROVIDER_NAME[link.provider]}</strong>
          <span>{payLinkLabel(link)}</span>
          {target ? <small>{target.amountFilled ? `${amount} filled in` : `Enter ${amount} when it opens`}</small> : null}
          {link.preferred ? <small className="c-pay-favourite">{firstOf(name)}’s favourite</small> : null}
        </span>
        {target
          ? <a className={link.preferred ? "a-btn" : "a-btn ghost"} href={target.href} target="_blank" rel="noopener noreferrer" onClick={() => onOpen?.(link)}>Open {PAY_PROVIDER_NAME[link.provider]}</a>
          : <button className="a-btn ghost" type="button" onClick={() => void copy(link)}>{copied ? "Copied" : "Copy details"}</button>}
      </div>;
    })}
  </div>;
}

/** Someone you owe, as the pay controls need them. */
export type PayeeTarget = {
  payerId?: string; payerName: string; communeId?: string;
  outstandingMinor: number; currency: CurrencyCode; expenseName: string;
};

/** Their pay links, reading the commune's full record when only a summary is held. */
export function usePayeeLinks(payerId: string | null | undefined, communeId?: string): PayLink[] | null {
  const { payLinksFor, loadPayLinksFor } = useApp();
  const links = payLinksFor(payerId, communeId);
  const unread = links === null && Boolean(payerId);
  useEffect(() => {
    if (unread) void loadPayLinksFor(communeId).catch(() => undefined);
  }, [unread, communeId, loadPayLinksFor]);
  return payerId ? links : [];
}

const firstOf = firstName;

/**
 * The main payment action, by what the person you owe has saved:
 * - a favourite way: one button that opens it ("Pay £5.90 with Monzo"),
 *   with their other ways and "Already paid" beside it;
 * - ways but no favourite: "Pay Tom £5.90", which lists them;
 * - none: "I’ve paid Tom £5.90", which records a payment made however you
 *   usually pay them.
 * Commune moves no money: a link opens their own app, and coming back asks
 * whether it went.
 */
export function PayPrimary({ target, onPay, onTell, onOpened, busy = false, size = "large", quiet = false }: {
  target: PayeeTarget; onPay: () => void; onTell: () => void; onOpened: (link: PayLink) => void;
  busy?: boolean; size?: "large" | "normal";
  /** Home's next step keeps one button, with the other ways as two plain links under it. */
  quiet?: boolean;
}) {
  const links = usePayeeLinks(target.payerId, target.communeId);
  const amount = money(target.outstandingMinor, target.currency);
  const first = firstOf(target.payerName);
  const big = size === "large" ? " is-large" : "";
  if (!links?.length) {
    return <>
      <button className={`c-pay-primary${big}`} type="button" disabled={busy} onClick={onTell}>I’ve paid {first} {amount}</button>
      <p className="c-pay-hint">{links ? `${first} hasn’t said how they like to be paid. Pay them however you usually do, then record it here.` : `Pay ${first} however you usually do, then record it here.`}</p>
    </>;
  }
  const favourite = links.find((link) => link.preferred);
  const quietLinks = (others: boolean) => <span className="c-pay-quiet">
    {others ? <><button className="r-link" type="button" disabled={busy} onClick={onPay}>Other ways{" "}<span className="c-visually-hidden">to pay {first}</span></button><i aria-hidden="true">·</i></> : null}
    <button className="r-link" type="button" disabled={busy} onClick={onTell}>Already paid{" "}<span className="c-visually-hidden">{first}</span></button>
  </span>;
  if (favourite) {
    const provider = PAY_PROVIDER_NAME[favourite.provider];
    const href = payLinkHref(favourite, target.outstandingMinor, target.currency, target.expenseName);
    const others = links.length - 1;
    const button = href
      ? <a className={`c-pay-primary${big}`} href={href.href} target="_blank" rel="noopener noreferrer" aria-disabled={busy || undefined}
        onClick={(event) => { if (busy) { event.preventDefault(); return; } onOpened(favourite); }}>
        Pay {amount} with {provider}<span className="c-visually-hidden">, opens {provider}</span>
      </a>
      : <button className={`c-pay-primary${big}`} type="button" disabled={busy} onClick={onPay}>Pay {amount} by bank transfer</button>;
    if (quiet) return <>{button}{quietLinks(others > 0)}</>;
    return <>
      {button}
      <span className="c-pay-more">
        {others > 0 ? <button className="c-pay-secondary" type="button" disabled={busy} onClick={onPay}>Other ways ({others})</button> : null}
        <button className="c-pay-secondary" type="button" disabled={busy} onClick={onTell}>Already paid</button>
      </span>
      <PayTakes first={first} links={links} />
      <p className="c-pay-hint">{href?.amountFilled ? `${first}’s favourite. It opens with ${amount} filled in.` : href ? `${first}’s favourite. Enter ${amount} when it opens.` : `${first}’s favourite. Their details are a tap away.`}</p>
    </>;
  }
  return <>
    <button className={`c-pay-primary${big}`} type="button" disabled={busy} onClick={onPay}>
      Pay {first} {amount}
    </button>
    {quiet ? quietLinks(false) : <>
    <PayTakes first={first} links={links} />
    <button className="c-pay-tell" type="button" disabled={busy} onClick={onTell}>Already paid? Tell {first}</button>
    </>}
  </>;
}

/** "Sam takes Monzo, Bank transfer": every way they have saved, their favourite first. */
function PayTakes({ first, links }: { first: string; links: PayLink[] }) {
  const ordered = [...links].sort((a, b) => Number(Boolean(b.preferred)) - Number(Boolean(a.preferred)));
  return <p className="c-pay-takes">
    <span>{first} takes</span>
    {ordered.map((link) => <span className="c-pay-take" key={link.provider}>
      <PayMark provider={link.provider} />
      {link.provider === "bank" ? "Bank transfer" : PAY_PROVIDER_NAME[link.provider]}
    </span>)}
  </p>;
}

/** Under each way to pay: their favourite, or what it does for you. */
function wayWords(link: PayLink, amount: string, amountMinor: number, currency: CurrencyCode): string {
  if (link.preferred) return "Favourite";
  if (link.provider === "bank") return "Account details";
  return payLinkHref(link, amountMinor, currency)?.amountFilled ? `${amount} filled in` : "Opens profile";
}

/**
 * "Pay Jean Phil £42.00", as the phone app has it (apps/native/app/pay): who
 * and how much, each way they take money as a tile with their favourite
 * chosen, and one button that says what it does. Commune moves no money: the
 * button opens the payer's own app, or copies their bank details.
 */
export function PaySheet({ target, onClose, onTell, onOpened }: {
  target: PayeeTarget & { parts?: Array<{ shareId: string; expenseName: string; outstandingMinor: number; communeId?: string }> };
  onClose: () => void; onTell: () => void; onOpened: (link: PayLink) => void;
}) {
  const { places } = useApp();
  const links = usePayeeLinks(target.payerId, target.communeId);
  const [picked, setPicked] = useState<PayProvider | null>(null);
  const [copied, setCopied] = useState(false);
  const name = useId();
  const amount = money(target.outstandingMinor, target.currency);
  const first = firstOf(target.payerName);
  const parts = target.parts && target.parts.length > 1 ? target.parts : null;
  const communes = [...new Set((parts ?? [target]).map((part) => part.communeId ?? target.communeId))];
  const where = joinAnd(communes.map((id) => places.find((place) => place.id === id)?.name ?? "").filter(Boolean));
  const chosen = links?.find((link) => link.provider === picked) ?? links?.find((link) => link.preferred) ?? links?.[0];
  const provider = chosen ? PAY_PROVIDER_NAME[chosen.provider] : "";
  const href = chosen ? payLinkHref(chosen, target.outstandingMinor, target.currency, target.expenseName) : null;
  async function copy(link: PayLink) {
    try { await navigator.clipboard.writeText(bankDetailsText(link)); setCopied(true); } catch { setCopied(false); }
  }
  return <Dialog title={`Pay ${first} ${amount}`} onClose={onClose} className="c-pay-sheet">
    <p className="c-pay-where">{where}</p>
    <div className="c-pay-who">
      <Face userId={target.payerId} name={target.payerName} size={52} communeId={target.communeId} />
      <span><small>Pay {first}</small><strong>{parts ? parts.length === 2 ? "Both bills" : `All ${parts.length} bills` : target.expenseName}</strong></span>
      <b>{amount}</b>
    </div>
    {parts ? <ul className="r-panel c-pay-parts">{parts.map((part) => <li key={part.shareId}><span>{part.expenseName}</span><span>{money(part.outstandingMinor, target.currency)}</span></li>)}</ul> : null}
    {links?.length && chosen ? <>
      <fieldset className="c-pay-ways">
        <legend className="c-visually-hidden">How {first} takes money</legend>
        {links.map((link) => <label className="c-pay-way" key={link.provider}>
          <input type="radio" name={name} checked={link.provider === chosen.provider} onChange={() => { setPicked(link.provider); setCopied(false); }} />
          <PayMark provider={link.provider} />
          <span><strong>{link.provider === "bank" ? "Bank transfer" : PAY_PROVIDER_NAME[link.provider]}</strong>
            <small>{link.preferred ? <Star size={11} aria-hidden="true" /> : null}{wayWords(link, amount, target.outstandingMinor, target.currency)}</small></span>
          <i aria-hidden="true"><Check size={11} strokeWidth={3.4} /></i>
        </label>)}
      </fieldset>
      {href ? <>
        <a className="r-btn is-primary is-lg is-block" href={href.href} target="_blank" rel="noopener noreferrer" onClick={() => onOpened(chosen)}>Pay {amount} with {provider}</a>
        <p className="r-note is-centred">{href.amountFilled ? `Opens ${provider} with ${amount} filled in.` : `Opens ${first}’s ${provider}. Enter ${amount}.`}</p>
      </> : <>
        <dl className="r-panel c-pay-bank">
          <div><dt>Name</dt><dd>{chosen.accountName ?? target.payerName}</dd></div>
          <div><dt>Sort code</dt><dd>{formatSortCode(chosen.sortCode)}</dd></div>
          <div><dt>Account</dt><dd>{chosen.accountNumber}</dd></div>
        </dl>
        <button className="r-btn is-primary is-lg is-block" type="button" onClick={() => void copy(chosen)}>{copied ? "Copied" : "Copy details"}</button>
        <p className="r-note is-centred" role="status">Paste them into your bank and send {amount}.</p>
      </>}
      <button className="r-link c-pay-already" type="button" onClick={onTell}>Already paid? Tell {first}</button>
    </> : <>
      <p className="c-pay-unsaid">{links ? `${first} hasn’t said how they like to be paid. Pay them however you usually do, then tell them here.` : `Pay ${first} however you usually do, then tell them here.`}</p>
      <button className="r-btn is-primary is-lg is-block" type="button" onClick={onTell}>I’ve paid, tell {first}</button>
    </>}
  </Dialog>;
}

const EMPTY: Record<PayProvider, PayLinkInput> = {
  monzo: { handle: "" }, paypal: { handle: "" }, revolut: { handle: "" },
  bank: { accountName: "", sortCode: "", accountNumber: "" },
};

function inputFrom(link: PayLink | undefined, provider: PayProvider): PayLinkInput {
  if (!link) return { ...EMPTY[provider] };
  return provider === "bank"
    ? { accountName: link.accountName ?? "", sortCode: formatSortCode(link.sortCode), accountNumber: link.accountNumber ?? "" }
    : { handle: link.handle ?? "" };
}

/** Your own pay links: saved in Commune and shown to people in your communes. */
export function PayLinksEditor() {
  const { myPayLinks, loadMyPayLinks, savePayLink, removePayLink, setPreferredPayLink } = useApp();
  const [loadError, setLoadError] = useState("");
  const [editing, setEditing] = useState<PayProvider | null>(null);
  const [draft, setDraft] = useState<PayLinkInput>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let live = true;
    loadMyPayLinks().catch((cause) => { if (live) setLoadError(commandFailure(cause, "Could not load your pay links.").message); });
    return () => { live = false; };
  }, [loadMyPayLinks]);

  function start(provider: PayProvider) {
    setEditing(provider);
    setDraft(inputFrom(myPayLinks?.find((link) => link.provider === provider), provider));
    setError(""); setMessage("");
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editing || pending) return;
    setPending(true); setError("");
    try {
      await savePayLink(editing, draft);
      setMessage(`${PAY_PROVIDER_NAME[editing]} saved. People in your communes see it when they owe you.`);
      setEditing(null);
    } catch (cause) {
      setError(commandFailure(cause, "Could not save it.").message);
    } finally {
      setPending(false);
    }
  }
  async function remove(provider: PayProvider) {
    if (pending) return;
    setPending(true); setError(""); setMessage("");
    try {
      await removePayLink(provider);
      setMessage(`${PAY_PROVIDER_NAME[provider]} removed.`);
      if (editing === provider) setEditing(null);
    } catch (cause) {
      setError(commandFailure(cause, "Could not remove it.").message);
    } finally {
      setPending(false);
    }
  }

  // One favourite: people who owe you get a single button that opens it.
  async function favourite(provider: PayProvider, on: boolean) {
    if (pending) return;
    setPending(true); setError(""); setMessage("");
    try {
      await setPreferredPayLink(on ? provider : null);
      setMessage(on
        ? `${PAY_PROVIDER_NAME[provider]} is your favourite. People who owe you see it first.`
        : "No favourite. People who owe you see every way you take money.");
    } catch (cause) {
      setError(commandFailure(cause, "Could not change your favourite.").message);
    } finally {
      setPending(false);
    }
  }

  if (loadError) return <Feedback error={loadError} />;
  if (!myPayLinks) return <p className="a-window-note" role="status">Loading your pay links…</p>;
  return <>
    <div className="r-panel c-pay-editor">{PAY_PROVIDERS.map((provider) => {
      const link = myPayLinks.find((item) => item.provider === provider);
      if (editing === provider) {
        return <form className="c-pay-form" key={provider} onSubmit={(event) => void save(event)}>
          <strong>{PAY_PROVIDER_NAME[provider]}</strong>
          {provider === "bank" ? <>
            <Field label="Name on the account">
              <input type="text" maxLength={60} autoComplete="name" value={draft.accountName ?? ""} disabled={pending} required
                onChange={(event) => setDraft({ ...draft, accountName: event.target.value })} />
            </Field>
            <Field label="Sort code">
              <input type="text" inputMode="numeric" maxLength={8} placeholder="20-45-77" value={draft.sortCode ?? ""} disabled={pending} required
                onChange={(event) => setDraft({ ...draft, sortCode: event.target.value })} />
            </Field>
            <Field label="Account number">
              <input type="text" inputMode="numeric" maxLength={8} value={draft.accountNumber ?? ""} disabled={pending} required
                onChange={(event) => setDraft({ ...draft, accountNumber: event.target.value })} />
            </Field>
          </> : <Field label={`${PAY_PROVIDER_NAME[provider]} username`} hint={`Your ${provider === "paypal" ? "PayPal.me" : provider === "monzo" ? "Monzo.me" : "Revolut.me"} name. A pasted link works too.`}>
            <input type="text" maxLength={120} autoCapitalize="none" spellCheck={false} value={draft.handle ?? ""} disabled={pending} required
              onChange={(event) => setDraft({ handle: event.target.value })} />
          </Field>}
          <Feedback error={error} />
          <div className="c-pay-form-foot">
            {myPayLinks.some((item) => item.provider === provider) ? <button className="r-btn is-danger" type="button" aria-label={`Remove ${PAY_PROVIDER_NAME[provider]}`} disabled={pending}
              onClick={() => { setEditing(null); void remove(provider); }}>Remove</button> : null}
            <button className="r-btn is-secondary" type="button" disabled={pending} onClick={() => { setEditing(null); setError(""); }}>Cancel</button>
            <button className="r-btn is-primary" type="submit" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
          </div>
        </form>;
      }
      return <div className="r-row" key={provider}>
        <span className="r-row-left"><PayMark provider={provider} /></span>
        <span className="r-row-main"><strong className="r-row-title">{PAY_PROVIDER_NAME[provider]}</strong>
          <span className="r-row-meta">{link ? `${link.preferred ? "Your favourite · " : ""}${payLinkLabel(link)}` : "Not added"}</span></span>
        <span className="r-row-right">
          {link ? <button className="c-pay-star" type="button" aria-pressed={link.preferred} aria-label={`${PAY_PROVIDER_NAME[provider]} is your favourite`} disabled={pending || editing !== null}
            onClick={() => void favourite(provider, !link.preferred)}><Star size={20} aria-hidden="true" /></button> : null}
          <button className="r-btn is-sm is-secondary" type="button" aria-label={`${link ? "Change" : "Add"} ${PAY_PROVIDER_NAME[provider]}`} disabled={pending || editing !== null} onClick={() => start(provider)}>{link ? "Change" : "Add"}</button>
        </span>
      </div>;
    })}</div>
    {!editing && error ? <Feedback error={error} /> : null}
    {message ? <p className="r-note" role="status">{message}</p> : null}
  </>;
}
