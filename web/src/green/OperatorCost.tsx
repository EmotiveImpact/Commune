import { useRef, useState } from 'react';
import { HOME_SIZE, money, quote } from './operator-price';

const MOST = 5000;

/** A button that opens a rough monthly cost, and leads from there to the form. */
export function OperatorCost({ onTalk }: { onTalk: (homes: number) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState('12');
  const [people, setPeople] = useState(5);
  const homes = Math.min(MOST, Math.max(1, Math.floor(Number(typed)) || 1));
  const cost = quote(homes, people);
  const many = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'home' : 'homes'}`;
  return <>
    <button type="button" className="l-button l-button--white" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>Work out the cost</button>
    <dialog className="oe oc" ref={dialog} aria-labelledby="oc-title">
      <div className="oe-main">
        <header>
          <span>Operator cost</span>
          <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}>×</button>
        </header>
        <h2 id="oc-title" tabIndex={-1}>What would it cost?</h2>
        <div className="oc-field">
          <label htmlFor="oc-homes">Homes you’d sponsor</label>
          <input id="oc-homes" inputMode="numeric" autoComplete="off" maxLength={4} value={typed}
            onChange={e => setTyped(e.target.value.replace(/\D/g, ''))} onBlur={() => setTyped(String(homes))} />
          <input type="range" aria-label="Homes" min={1} max={100} value={Math.min(100, homes)} onChange={e => setTyped(e.target.value)} />
        </div>
        <div className="oc-field">
          <label htmlFor="oc-people">People in each home</label>
          <output htmlFor="oc-people">{people}</output>
          <input id="oc-people" type="range" min={1} max={16} value={people} onChange={e => setPeople(e.target.valueAsNumber)} />
        </div>
        <div className="oc-total" aria-live="polite">
          <p><strong>{money(cost.total)}</strong> a month</p>
          <p>{money(cost.perPerson)} a person{homes > 1 && `, ${money(cost.perHome)} a home`}</p>
        </div>
        {people > HOME_SIZE && <p className="oc-note">A home covers up to {HOME_SIZE} people, so each of these counts as {Math.ceil(people / HOME_SIZE)}.</p>}
        <ul className="oc-lines">
          {cost.lines.map((line, i) => <li key={line.pence}><span>{i ? 'Next' : cost.lines.length > 1 ? 'First' : ''} {many(line.homes)}</span><span>{money(line.pence)} each</span></li>)}
        </ul>
        <p className="oc-note">You pay only for homes whose residents have said yes. This is a guide, and we’ll agree the price with you before anything starts.</p>
        <button type="button" className="l-button" onClick={() => { dialog.current?.close(); onTalk(homes); }}>Talk to us about {many(homes)}</button>
      </div>
    </dialog>
  </>;
}
