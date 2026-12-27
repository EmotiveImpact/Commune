import { useState } from "react";
import { Plus } from "lucide-react";
import { guestId } from "@commune/receipt/billItems";
import { addLine, editExtra, editLine, itemSplit, removeLine, splitLine, toggleClaim, type Claims } from "@commune/receipt/itemSplit";
import type { ReceiptItems } from "@commune/receipt/receiptText";
import { LIMITS } from "../data/limits";
import { parseMoneyInput } from "../data/moneyInput";
import { joinAnd } from "../data/words";
import { money, type CurrencyCode } from "../live/model";
import { cx } from "../ui/cx";
import { Face } from "../ui/rows";
import { Slip } from "../ui/Slip";
import type { ReceiptDraft } from "./useReceipt";
import "./receipts.css";

/** Someone who can have a line: a housemate, or a guest at the table. `label` is how a button names them ("You", "Mei"). */
export type Eater = { id: string; name: string; label: string };

const NAME_MAX = 60;
const signed = (minor: number, currency: CurrencyCode) => minor < 0 ? `−${money(-minor, currency)}` : money(minor, currency);

/**
 * "Who had what" (apps/native/src/ui/whohad.tsx): every line read off the
 * receipt, with the faces of whoever had it. Press a line to open it and press
 * the people who had it (a shared plate takes two). A line can be renamed,
 * repriced, split in two or taken off, and a missed one added. What the
 * receipt adds or takes off at the foot is shared by what each person had, or
 * equally.
 */
export function WhoHad({ receipt, items, people, communeName, currency, totalMinor }: {
  receipt: ReceiptDraft; items: ReceiptItems; people: Eater[]; communeName: string; currency: CurrencyCode; totalMinor: number;
}) {
  const { claims, extrasBy } = receipt;
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ kind: "line" | "extra"; index: number; price: string } | null>(null);
  const [guest, setGuest] = useState<string | null>(null);
  const nameOf = (id: string) => people.find((person) => person.id === id)?.name ?? id;
  const labelOf = (id: string) => people.find((person) => person.id === id)?.label ?? id;
  const { offByMinor } = itemSplit(items, claims, totalMinor, []);
  const change = (next: ReceiptItems, who: Claims = claims) => { receipt.setItems(next); receipt.setClaims(who); };

  function openLine(index: number) {
    setEditing(null); setGuest(null);
    setOpen(open === index ? null : index);
  }
  function type(price: string) {
    if (!editing) return;
    setEditing({ ...editing, price });
    // Counted as it is typed; an empty or half-typed price counts as nothing until it is whole.
    const minor = parseMoneyInput(price, currency) ?? 0;
    if (editing.kind === "line") change(editLine(items, editing.index, { minor }));
    else change(editExtra(items, editing.index, items.extras[editing.index].minor < 0 || Object.is(items.extras[editing.index].minor, -0) ? -minor : minor));
  }
  function addGuest() {
    const name = (guest ?? "").trim().split(/\s+/)[0]?.slice(0, 30);
    setGuest(null);
    if (!name || open === null) return;
    const id = guestId(name);
    receipt.setGuests((list) => list.includes(id) ? list : [...list, id]);
    if (!claims[open]?.includes(id)) change(items, toggleClaim(claims, open, id));
  }
  const price = (label: string) => <input className="c-had-price" type="text" inputMode="decimal" aria-label={label} placeholder="0.00" maxLength={LIMITS.money}
    value={editing?.price ?? ""} onChange={(event) => type(event.target.value)} onFocus={(event) => event.target.select()} />;

  return <div className="c-had">
    {offByMinor ? <p className="c-had-off" role="status"><strong>{offByMinor < 0 ? `${money(-offByMinor, currency)} short of the total` : `${money(offByMinor, currency)} more than the total`}</strong>
      {offByMinor < 0 ? "Something wasn’t read. Add what it missed or fix a price." : "Check the prices, or take off a line that isn’t yours."}</p> : null}
    <Slip className="c-had-slip">
      <ul>
        {items.lines.map((line, index) => {
          const who = claims[index] ?? [];
          const isOpen = open === index;
          const isEditing = editing?.kind === "line" && editing.index === index;
          const name = line.name || "Something else";
          return <li key={`${line.group}-${line.unit}-${index}`} className={cx(isOpen && "is-open")}>
            <button className="c-had-line" type="button" aria-expanded={isOpen} onClick={() => openLine(index)}>
              <span className="c-had-name"><span>{name}</span>{line.units > 1 ? <small>{line.unit + 1} of {line.units}</small> : null}</span>
              {who.length ? <><span className="r-faces" aria-hidden="true">{who.slice(0, 4).map((id) => <Face key={id} userId={id} name={nameOf(id)} size={28} />)}</span>
                <span className="c-visually-hidden">had by {joinAnd(who.map(labelOf))}</span></>
                : <><i className="c-had-nobody" aria-hidden="true"><Plus size={13} /></i><span className="c-visually-hidden">nobody yet</span></>}
              <span className="r-amount">{money(line.minor, currency)}</span>
            </button>
            {isOpen ? <div className="c-had-open">
              <div className="c-had-people" role="group" aria-label={`Who had ${name}`}>
                {people.map((person) => <button key={person.id} type="button" className={cx("c-pill", who.includes(person.id) && "is-on")} aria-pressed={who.includes(person.id)}
                  onClick={() => receipt.setClaims(toggleClaim(claims, index, person.id))}><Face userId={person.id} name={person.name} size={22} />{person.label}</button>)}
              </div>
              {guest !== null ? <div className="c-had-fields">
                <input type="text" aria-label="Their first name" placeholder="Their first name" maxLength={30} autoFocus value={guest} onChange={(event) => setGuest(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addGuest(); } }} />
                <button className="r-btn is-sm is-secondary" type="button" onClick={addGuest}>Add</button>
              </div> : null}
              {isEditing ? <div className="c-had-fields">
                <input type="text" aria-label="What it was" placeholder="What it was" maxLength={NAME_MAX} value={line.name} onChange={(event) => change(editLine(items, index, { name: event.target.value }))} />
                {price("Its price")}
              </div> : null}
              <p className="c-had-links">
                <button className="r-link is-quiet" type="button" onClick={() => setEditing(isEditing ? null : { kind: "line", index, price: (line.minor / 100).toFixed(2) })}>{isEditing ? "Done" : "Edit"}</button>
                {line.minor >= 2 ? <button className="r-link is-quiet" type="button" onClick={() => { const next = splitLine(items, claims, index, 2); setEditing(null); change(next.items, next.claims); }}>Split in two</button> : null}
                <button className="r-link is-quiet" type="button" onClick={() => { const next = removeLine(items, claims, index); setOpen(null); setEditing(null); change(next.items, next.claims); }}>Take it off</button>
                {guest === null ? <button className="r-link is-quiet" type="button" onClick={() => setGuest("")}>Add a guest<span className="c-visually-hidden"> who isn’t in {communeName}</span></button> : null}
              </p>
            </div> : null}
          </li>;
        })}
      </ul>
      <p className="c-had-links"><button className="r-link is-quiet" type="button" onClick={() => {
        const next = addLine(items, "", 0);
        change(next); setGuest(null);
        setOpen(next.lines.length - 1);
        setEditing({ kind: "line", index: next.lines.length - 1, price: "" });
      }}>Add something it missed</button></p>
      {items.extras.length ? <hr /> : null}
      {items.extras.map((extra, index) => {
        const isEditing = editing?.kind === "extra" && editing.index === index;
        return <div className="c-had-extra" key={index}>
          <div className="c-slip-who"><strong>{extra.name}</strong>
            {extra.minor > 0 ? <button className="r-link is-quiet" type="button" onClick={() => receipt.setExtrasBy(extrasBy === "equally" ? "what-they-had" : "equally")}>
              {extrasBy === "equally" ? "Shared equally" : "Shared by what each person had"}<span className="c-visually-hidden">. Change how {extra.name} is shared</span></button> : <span>Comes off everyone’s part</span>}</div>
          {isEditing ? <>{price(`${extra.name} amount`)}
            <p className="c-had-links"><button className="r-link is-quiet" type="button" onClick={() => setEditing(null)}>Done</button>
              <button className="r-link is-quiet" type="button" onClick={() => { change(editExtra(items, index, null)); setEditing(null); }}>Take it off</button></p></>
            : <button className="r-link is-quiet c-had-amount" type="button" onClick={() => { setOpen(null); setEditing({ kind: "extra", index, price: (Math.abs(extra.minor) / 100).toFixed(2) }); }}>
              {signed(extra.minor, currency)}<span className="c-visually-hidden">. Change {extra.name}</span></button>}
        </div>;
      })}
    </Slip>
  </div>;
}
