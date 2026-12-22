import { useState } from "react";
import { useApp } from "../state";
import { money } from "../live/model";
import { formatReminderDay, reminderEligibility } from "../data/reminders";
import { midSentence, repayments, settleLines, settlePeople, type SettlePerson } from "../data/standing";
import { capital, currencyWord, firstName, hasAny, joinAnd, moneyList, usedCurrencies, word, type Totals } from "../data/words";
import { Lead, SplitBar } from "../ui/Lead";
import { useWide } from "../ui/useWide";
import { Dialog } from "../ui/components";
import { useMoneyActions, type MoneyActions } from "../ui/MoneyRows";
import { usePayeeLinks } from "../ui/PayLinks";
import { LatestReportAnswer } from "../ui/Receipts";
import { Face, Row, RowButton, RowList, SectionHead, State } from "../ui/rows";
import { useStanding, type StandingNow } from "../ui/useStanding";
import "./Settle.css";

/**
 * Settle by person, as the phone app has it: everyone you owe or who owes
 * you, in every commune, appears once per currency with where you stand each
 * way on its own line. The page has no buttons; pressing a person opens every
 * bill between you, where you pay them all at once or one at a time.
 */
export function SettleScreen() {
  const { places, session, go } = useApp();
  const now = useStanding();
  const act = useMoneyActions();
  const wide = useWide();
  const [open, setOpen] = useState<string | null>(null);
  if (!session?.hasHubs) {
    return <div className="a-empty">
      <h2>No commune yet.</h2>
      <p>Create one to track individual shares.</p>
      <button className="a-btn" type="button" onClick={() => go("commune-new")}>Create a commune</button>
    </div>;
  }
  // The totals wait for every commune, so nobody is told too little. If one cannot load, the page says so.
  const ready = places.every((place) => place.activityState === "ready");
  const missing = places.some((place) => place.activityState === "error");
  const counted = ready || missing;
  const list = settlePeople(now.settle, now.recorded);
  const owing = new Set(now.settle.youOwe.map((row) => row.userId)).size;
  const currencies = [...new Set(list.map((person) => person.currency))];
  const person = list.find((item) => item.key === open);
  const recent = repayments(now.snapshots, now.viewer);

  // On a computer the page opens with who to settle up with; the amounts are drawn beside it.
  const payees = [...new Set(list.filter((item) => item.oweMinor).map((item) => firstName(item.name)))];
  const late = [...new Set(list.filter((item) => item.late).map((item) => firstName(item.name)))];
  const opening = !counted ? "Adding up what you owe…" : hasAny(now.owe) ? `Settle up with ${payees.length && payees.length < 3 ? joinAnd(payees) : `${word(owing)} people`}.` : ready ? "You owe nobody." : "Not everything could be loaded.";
  return <div className="c-settle">
    {wide ? <Lead over="Across every commune" head={opening} aside={<BothWays owe={now.owe} owed={now.owed} />}
      sub={!counted ? undefined : missing ? "Some communes could not be loaded. Open one to try again."
        : late.length ? `Something you owe ${joinAnd(late)} is overdue.` : hasAny(now.owe) ? "Nothing you owe is overdue."
        : hasAny(now.owed) ? "Other people owe you." : "Nobody owes you anything either."} /> : null}
    <div className="c-settle-main">
      {wide ? null : <div className="c-settle-head" data-answer="fade">
        <h2 className="c-settle-headline">{!counted ? "Adding up what you owe…" : hasAny(now.owe) ? `You owe ${moneyList(now.owe)} to ${word(owing)} ${owing === 1 ? "person" : "people"}.` : ready ? "You owe nobody." : "Not everything could be loaded."}</h2>
        {counted && (hasAny(now.owed) || ready) ? <p>{hasAny(now.owed) ? `You’re owed ${moneyList(now.owed)}.` : "Nobody owes you anything."}</p> : null}
        {missing ? <p role="status">Some communes could not be loaded. Open one to try again.</p> : null}
      </div>}
      {/* What was recorded is said in the toast; only what could not be done stays here. */}
      {act.error ? <p className="r-error" role="alert">{act.error}</p> : null}
      {currencies.map((currency) => <section className="c-settle-group" key={currency} aria-label={`People you settle with in ${currencyWord(currency)}`}>
        {/* Each currency is its own list; the heading only appears when there is more than one. */}
        {currencies.length > 1 ? <h3 className="r-kicker">{capital(currencyWord(currency))}</h3> : null}
        {wide ? <ul className="wide-people">{list.filter((item) => item.currency === currency).map((item) =>
          <PersonCard key={item.key} person={item} first={item === list[0]} act={act} onOpen={() => setOpen(item.key)} />)}</ul> : <RowList>{list.filter((item) => item.currency === currency).map((item) => <Row key={item.key} className="c-settle-person"
          left={<Face userId={item.userId} name={item.name} size={44} />} title={item.name} onOpen={() => setOpen(item.key)}
          meta={settleLines(item).map((line) => <State key={line.text} text={line.text} tone={line.tone} />)} />)}</RowList>}
      </section>)}
      {!list.length && ready && !wide ? <div className="r-panel c-settle-square"><strong>All square.</strong><p>Nothing to settle.</p></div> : null}
      <p className="r-note c-settle-foot"><span>Commune records what you pay each other. It never moves money.</span>
        <button className="r-link is-quiet" type="button" onClick={() => go("breakdown")}>View breakdown</button></p>
    </div>
    {recent.length ? <section className="r-section c-settle-recent" aria-labelledby="settle-recent">
      <SectionHead id="settle-recent" title="Recent repayments" />
      <RowList labelledBy="settle-recent">{recent.map((item) => {
        const name = firstName(item.name);
        return <Row key={item.key} left={<Face userId={item.userId} name={item.name} communeId={item.communeId} />}
          title={item.fromYou ? `You paid ${name} back` : `${name} paid you back`}
          onOpen={() => go("expense", { hub: item.communeId, expense: item.expenseId })}
          meta={<><span>{item.title} · {formatReminderDay(item.receipt.receivedOn)}</span>
            {item.receipt.reversedAt ? <State text={`Reversed: ${item.receipt.reversalReason ?? "no reason given"}`} tone="attention" /> : null}</>}
          right={<span className={item.receipt.reversedAt ? "r-amount is-muted" : "r-amount"}>{money(item.receipt.amountMinor, item.currency)}</span>} />;
      })}</RowList>
    </section> : null}
    {person ? <YouAnd key={person.key} person={person} now={now} act={act} onClose={() => setOpen(null)} /> : null}
    {act.dialogs}
  </div>;
}

/** What you owe beside what you are owed, a bar for each currency. */
function BothWays({ owe, owed }: { owe: Totals; owed: Totals }) {
  const currencies = [...new Set([...usedCurrencies(owe), ...usedCurrencies(owed)])];
  if (!currencies.length) return null;
  return <div className="wide-card">{currencies.map((currency) => {
    const out = owe[currency] ?? 0;
    const back = owed[currency] ?? 0;
    return <div className="wide-both" key={currency}>
      <p>{out ? <span>You owe <strong>{money(out, currency)}</strong></span> : null}{back ? <span>Owed to you <strong>{money(back, currency)}</strong></span> : null}</p>
      <SplitBar parts={[{ key: "owe", minor: out, tone: 2 }, { key: "owed", minor: back, tone: 1 }]} />
    </div>;
  })}</div>;
}

/** One person on a computer: where you stand each way, and the most pressing thing to do about it. Pressing the card opens every bill between you. */
function PersonCard({ person, first, act, onOpen }: { person: SettlePerson; first: boolean; act: MoneyActions; onOpen: () => void }) {
  const { places } = useApp();
  const links = usePayeeLinks(person.userId, person.owe[0]?.communeId ?? places[0]?.id);
  const confirm = person.toConfirm[0];
  const nudge = person.owed.find((item) => !item.debtor.pending && item.debtor.canNudge);
  // The page has one filled button: the first person's.
  const main = { size: "md", block: true, variant: first ? "primary" : "secondary", disabled: act.busy } as const;
  return <li className="wide-person">
    <Face userId={person.userId} name={person.name} size={52} />
    <h3><button type="button" onClick={onOpen}>{person.name}</button></h3>
    <div className="wide-person-lines">{settleLines(person).map((line) => <State key={line.text} text={line.text} tone={line.tone} />)}</div>
    {person.owe.length && (person.late || !confirm)
      ? <RowButton {...main} onClick={() => links?.length ? void act.pay(person.owe) : act.tell(person.owe)}>{links?.length ? "Pay" : "I’ve paid"} {money(person.oweMinor, person.currency)}</RowButton>
      : confirm ? <RowButton {...main} onClick={() => act.confirm(confirm.waiting, confirm.debtor)}>Confirm {money(confirm.debtor.pending!.amountMinor, person.currency)}</RowButton>
        : nudge ? <RowButton size="md" block onClick={() => act.nudge(nudge.waiting, nudge.debtor)}>Nudge {firstName(person.name)}</RowButton>
          : <RowButton size="md" block onClick={onOpen}>See the bills</RowButton>}
  </li>;
}

/**
 * Every bill between you and one person, each way. Press a bill to pay just
 * that one or confirm it; the one button at the bottom does the most pressing
 * thing, and pays everything you owe them when that is more than one bill.
 */
function YouAnd({ person, now, act, onClose }: { person: SettlePerson; now: StandingNow; act: MoneyActions; onClose: () => void }) {
  const { places, snapshots, go, reminderUsage, sentReminders } = useApp();
  const name = firstName(person.name);
  const amount = (minor: number) => money(minor, person.currency);
  const place = (communeId: string) => places.find((item) => item.id === communeId)?.name ?? "";
  const [firstOwe] = person.owe;
  const links = usePayeeLinks(person.userId, firstOwe?.communeId ?? places[0]?.id);
  const verb = links?.length ? "Pay" : "I’ve paid";
  // Paying, confirming or nudging takes this dialog's place.
  const swap = (run: () => void) => { onClose(); run(); };
  const pay = (needs: typeof person.owe) => swap(() => links?.length ? void act.pay(needs) : act.tell(needs));
  const view = (hub: string, expense: string) => swap(() => go("expense", { hub, expense }));

  const confirm = person.toConfirm[0];
  const unpaid = person.owed.filter((item) => !item.debtor.pending);
  const ready = unpaid.find((item) => item.debtor.canNudge);
  const several = person.owe.length > 1;
  const paying = Boolean(firstOwe) && (person.late || !confirm);

  // What you owe comes first, unless a payment is waiting for you and nothing is overdue; then a nudge.
  const main = paying
    ? <RowButton variant="primary" size="lg" block disabled={act.busy} onClick={() => pay(person.owe)}
      aria-label={`${verb} ${name} ${amount(person.oweMinor)} for ${joinAnd(person.owe.map((item) => item.title))}`}>{verb} {name} {amount(person.oweMinor)}</RowButton>
    : confirm ? <RowButton variant="primary" size="lg" block disabled={act.busy} onClick={() => swap(() => act.confirm(confirm.waiting, confirm.debtor))}>
      Confirm {name}’s {amount(confirm.debtor.pending!.amountMinor)}</RowButton>
    : ready ? <RowButton size="lg" block onClick={() => swap(() => act.nudge(ready.waiting, ready.debtor))}>Nudge {name}</RowButton> : null;

  function whyNoNudge(): string {
    const [first] = [...unpaid].sort((a, b) => (a.waiting.dueOn ?? "9").localeCompare(b.waiting.dueOn ?? "9"));
    if (!first) return "";
    if (!first.waiting.dueOn) return `${name}’s bills have no due date.`;
    if (first.waiting.dueOn > now.today) return `You can nudge ${name} from ${formatReminderDay(first.waiting.dueOn)}.`;
    return reminderEligibility({ kind: "nudge", recipientId: person.userId, usage: reminderUsage, sent: sentReminders, dueOn: first.waiting.dueOn,
      target: snapshots[first.waiting.communeId]?.reminderTargets.find((target) => target.kind === "nudge" && target.sourceId === first.debtor.shareId) }).reason;
  }
  const received = () => swap(() => {
    const [first] = unpaid;
    const total = unpaid.reduce((sum, item) => sum + item.debtor.amountMinor, 0);
    act.receipts.record({
      shareId: first.debtor.shareId, debtorName: person.name, expenseName: joinAnd(unpaid.map((item) => item.waiting.title)), shareMinor: total, outstandingMinor: total,
      currency: person.currency, communeId: first.waiting.communeId, expenseId: first.waiting.expenseId,
      parts: unpaid.length > 1 ? unpaid.map((item) => ({ shareId: item.debtor.shareId, expenseName: item.waiting.title, outstandingMinor: item.debtor.amountMinor, communeId: item.waiting.communeId })) : undefined,
    });
  });

  return <Dialog title={`You and ${name}`} onClose={onClose} className="c-you-and">
    <Face userId={person.userId} name={person.name} size={52} />
    <div className="c-you-and-lines">{settleLines(person).map((line) => <p key={line.text}>{line.text}</p>)}</div>
    {person.owe.length || person.sent.length ? <section className="c-settle-group" aria-label={`You owe ${name}`}>
      <h3 className="r-kicker">You owe {name}</h3>
      <RowList>
        {person.owe.map((item) => {
          const share = snapshots[item.communeId]?.expenses.find((expense) => expense.id === item.expenseId)?.shares.find((entry) => entry.id === item.shareId);
          return <Row key={item.key} title={item.title} openLabel={`, ${verb === "Pay" ? "pay" : "say you’ve paid"} ${amount(item.amountMinor)}`} onOpen={() => pay([item])}
            meta={<><State text={`${place(item.communeId)} · ${midSentence(item.status.text)}`} tone={item.band === "Overdue" ? "late" : "plain"} />
              {share ? <LatestReportAnswer share={share} currency={item.currency} viewerId={now.viewer} names={() => name} /> : null}</>}
            right={<span className="r-amount">{amount(item.amountMinor)}</span>} />;
        })}
        {person.sent.map((item) => <Row key={item.key} title={item.title} onOpen={() => view(item.communeId, item.expenseId)}
          meta={<State text={`Sent ${formatReminderDay(item.report.sentOn)}, waiting for ${name}`} />}
          right={<span className="r-amount is-muted">{amount(item.amountMinor)}</span>} />)}
      </RowList>
    </section> : null}
    {person.owed.length ? <section className="c-settle-group" aria-label={`${name} owes you`}>
      <h3 className="r-kicker">{name} owes you</h3>
      <RowList>{person.owed.map(({ waiting, debtor }) => <Row key={debtor.shareId} title={waiting.title}
        onOpen={() => debtor.pending ? swap(() => act.confirm(waiting, debtor)) : view(waiting.communeId, waiting.expenseId)}
        meta={debtor.pending ? <State text={`Sent ${formatReminderDay(debtor.pending.sentOn)}, to confirm`} tone="attention" />
          : <State text={`${place(waiting.communeId)} · ${midSentence(waiting.status.text)}`} tone={waiting.status.tone} />}
        right={<span className="r-amount">{amount(debtor.amountMinor)}</span>} />)}</RowList>
    </section> : null}
    <div className="c-you-and-end">
      {main}
      {/* Paying everything is the button; each bill above still pays on its own. */}
      {several && paying ? <p>{person.owe.length === 2 ? "Covers both bills" : `Covers all ${word(person.owe.length)} bills`}. Press one above to pay it on its own.</p> : null}
      {!main && unpaid.length ? <p>{whyNoNudge()}</p> : null}
      {unpaid.length ? <div className="c-you-and-links">
        {/* Nudging stays a quiet link when the button is for something else. */}
        {ready && (paying || confirm) ? <button className="r-link" type="button" onClick={() => swap(() => act.nudge(ready.waiting, ready.debtor))}>Nudge {name}</button> : null}
        <button className="r-link" type="button" onClick={received}>{name} has paid me</button>
      </div> : null}
    </div>
  </Dialog>;
}
