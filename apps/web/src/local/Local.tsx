import { lazy, Suspense, useState } from "react";
import { ChevronDown, Clock, MapPin, Pencil } from "lucide-react";
import { formatDay } from "@commune/core";
import { match, myPledge, previewTerms, YOU, type Agg, type Plan, type Verb } from "../../../../packages/core/src/local/match";
import { areas, barber, budget, decide, money, nearby, providerScenario, radii, reviewOf, suggestions, verbs, type Region, type Review } from "./model";
import { Start, Started } from "./Start";
import trim from "./trims.webp";
import help from "./help.webp";
import tools from "./tools.webp";
import "./Local.css";

import { Progress } from "./Progress";

const Pantry = import.meta.env.DEV && import.meta.env.VITE_COMMUNE_PANTRY === "1"
  ? lazy(() => import("./pantry/Pantry")) : null;

function Location({ region, change, close }: { region: Region; change: (r: Region) => void; close: () => void }) {
  const [search, setSearch] = useState("");
  const [area, setArea] = useState(region.area);
  const [radius, setRadius] = useState(region.radius);
  const choices = suggestions(search);
  return <section className="lb-sheet">
    <h2>What’s near you?</h2>
    <label>Sample neighbourhood or postcode district
      <input type="search" autoComplete="off" maxLength={20} placeholder="Try SE24" value={search} onChange={e => setSearch(e.target.value)} />
    </label>
    <small>Demo suggestions only. No home address or location access needed.</small>
    <div className="lb-options">{choices.map(name => <button key={name} aria-pressed={name === area}
      onClick={() => { setArea(name); setSearch(""); }}>{name}</button>)}
      {!choices.length && <p>Try {areas.join(", ")}.</p>}</div>
    <h3>Discovery radius</h3>
    <div className="lb-options">{radii.map(n => <button key={n} aria-pressed={n === radius} onClick={() => setRadius(n)}>{n} mi</button>)}</div>
    <button className="lb-primary" onClick={() => change({ area, radius })}>Explore {area}</button>
    <button onClick={close}>Skip for now</button>
  </section>;
}

function Join({ agg, update }: { agg: Agg; update: (next: Agg) => void }) {
  const mine = myPledge(agg);
  const [times, setTimes] = useState(mine?.windowIds ?? ["time-2"]);
  const [limit, setLimit] = useState(String((mine?.maxPriceMinor ?? 1800) / 100));
  const [editing, edit] = useState<"times" | "limit" | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const now = Date.now();
  const saved = match(agg, now);
  const amount = budget(limit);
  const terms = { windowIds: times, maxPriceMinor: amount ?? 0 };
  const dirty = !mine || mine.maxPriceMinor !== amount || mine.windowIds.join() !== times.join();
  const prediction = dirty && times.length && amount !== null ? previewTerms(agg, terms, now) : null;
  const price = agg.offer!.priceMinor;
  const ready = reviewOf(agg, now);
  const confirmed = saved.pinned.has(YOU);
  const labels = agg.windows.filter(w => times.includes(w.id)).map(w => w.label).join(" or ");
  const full = prediction?.reason.code === "COMPATIBLE_SLOT_FULL";
  const priceLow = prediction?.reason.code === "PRICE_TOO_HIGH";
  const available = agg.windows.find(w => previewTerms(agg, { ...terms, windowIds: [w.id] }, now).slotId);
  const chosen = agg.windows.find(w => w.id === saved.slots.find(s => s.id === saved.alloc.get(YOU))?.windowId);
  return <article className="lb-card">
    <div className="lb-cover"><img src={trim} alt="" /><div><h3>{agg.proposal.title}</h3>
      <span>{formatDay(agg.windows[0].startsAt)} · {agg.proposal.providerName} · {money(price)}</span></div></div>
    <div className="lb-body">
      <div className="lb-count"><strong>{saved.matched}</strong> of {saved.minimum} matched <small>{saved.confirmed} confirmed</small></div>
      <Progress count={saved.matched} minimum={saved.minimum} forecast={prediction?.projected.matched} />
      {saved.lifecycle !== "OPEN" ? <p>Matching has closed.</p> : confirmed ? <>
        <h3>You’re in for {chosen?.label}.</h3><p>The plan needs {saved.minimum} confirmations to go ahead.</p>
      </> : review ? <>
        <h3>Review your place</h3><p>{chosen?.label} · {money(review.price)} · {agg.proposal.area}</p>
        <button className="lb-primary" onClick={() => {
          update(decide(agg, { type: "confirm", review }, Date.now())); setReview(null);
        }}>Confirm my demo place</button>
        <button onClick={() => setReview(null)}>Change my terms</button>
      </> : <>
        <p className="lb-sentence">I’m in for <img src={trim} alt="" /> <b>a trim</b> on <b>Sunday</b> at{" "}
          <button aria-label={"Change times, " + labels} aria-expanded={editing === "times"} onClick={() => edit(editing === "times" ? null : "times")}><Clock /> {labels || "choose times"}</button>{" "}
          for up to <button aria-expanded={editing === "limit"} onClick={() => edit(editing === "limit" ? null : "limit")}>{amount === null ? "set a limit" : money(amount)}</button>.
        </p>
        {editing === "times" && <fieldset><legend>Times you can make</legend><div className="lb-options">
          {agg.windows.map(w => <button key={w.id} aria-pressed={times.includes(w.id)} onClick={() => setTimes(
            times.includes(w.id) ? times.filter(id => id !== w.id) : [...times, w.id]
          )}>{w.label}</button>)}</div></fieldset>}
        {editing === "limit" && <label>Maximum price in pounds<input inputMode="decimal" value={limit} onChange={e => setLimit(e.target.value)} /></label>}
        <div className="lb-row" aria-live="polite">
          {dirty ? !prediction ? <span>Choose a time and a valid budget.</span>
            : priceLow ? <><span>Above your limit</span><button className="lb-primary" onClick={() => setLimit(String(price / 100))}>Raise to {money(price)}</button></>
            : full && available ? <><span>That time’s full</span><button className="lb-primary" onClick={() => { setTimes([available.id]); edit(null); }}>Try {available.label}</button></>
            : <><span>If you save · {prediction.projected.matched} of {saved.minimum}</span>
              <button className="lb-primary" onClick={() => { update(decide(agg, { type: "save", terms }, Date.now())); edit(null); }}>Save my terms</button></>
            : ready ? <><span>Terms saved</span><button className="lb-primary" onClick={() => setReview(ready)}>Review my place</button></>
            : <span>Terms saved · Waiting for a match</span>}
        </div>
        {mine && <button className="lb-text" onClick={() => update(decide(agg, { type: "withdraw" }, Date.now()))}>Withdraw terms</button>}
      </>}
      {!mine && saved.lifecycle === "OPEN" && <details className="lb-provider">
        <summary>Try different provider terms</summary>
        <div className="lb-options">
          <label>Price per trim<select value={price}
            onChange={e => update(providerScenario(agg, Number(e.target.value), agg.slots[0].capacity, Date.now()))}>
            {[1500, 1800, 2000].map(n => <option key={n} value={n}>{money(n)}</option>)}</select></label>
          <label>Barbers per time<select value={agg.slots[0].capacity}
            onChange={e => update(providerScenario(agg, price, Number(e.target.value), Date.now()))}>
            <option>1</option><option>2</option></select></label>
        </div>
        <small>Seven sample neighbours can each pay up to {money(1800)}. Changes recalculate the match.</small>
      </details>}
    </div>
  </article>;
}

const listings = [
  { image: help, name: "Help me move a bookshelf", area: "Brixton", offer: "Ask", cost: money(1500) + " reward", action: "Offer to help" },
  { image: tools, name: "Borrow my cordless drill", area: "Herne Hill", offer: "Loan", cost: "Free", action: "Ask to borrow" },
] as const;

export default function Local() {
  const [pantry, showPantry] = useState<boolean | null>(null);
  const [region, setRegion] = useState<Region>({ area: "Brixton", radius: 1 });
  const [locationOpen, showLocation] = useState(false);
  const [agg, update] = useState(() => barber(Date.now()));
  const [verb, start] = useState<Verb | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [replies, setReplies] = useState<string[]>([]);
  const visible = listings.filter(p => nearby(region, p.area));
  return <div className="lb">
    <div className="lb-row"><small>Local Beta · Demo</small>
      <button className="lb-text" onClick={() => showLocation(!locationOpen)}><MapPin /> {region.area} · {region.radius} mi <ChevronDown /></button></div>
    {Pantry && !verb && !locationOpen && <div className="lb-options">
      <button aria-pressed={!pantry} onClick={() => showPantry(false)}>All Local</button>
      <button aria-pressed={!!pantry} onClick={() => showPantry(true)}>Pantry</button>
    </div>}
    {Pantry && pantry !== null && <div hidden={!pantry || locationOpen}>
      <Suspense fallback={<p>Loading Pantry…</p>}><Pantry region={region} /></Suspense>
    </div>}
    {locationOpen ? <Location region={region} close={() => showLocation(false)}
      change={next => { setRegion(next); showLocation(false); }} />
      : pantry ? null : verb ? <Start verb={verb} area={region.area} cancel={() => start(null)}
        publish={plan => { setPlans([plan, ...plans]); start(null); }} />
      : <>
        <h2>What would you make happen?</h2>
        <div className="lb-options lb-verbs">{(Object.keys(verbs) as Verb[]).map(v =>
          <button key={v} onClick={() => start(v)}>{verbs[v]} <Pencil size={14} /></button>)}</div>
        {plans.map(plan => <Started key={plan.id} plan={plan}
          update={next => setPlans(plans.map(p => p.id === plan.id ? next : p))} />)}
        <div className="lb-grid">
          {nearby(region, "Brixton") ? <Join agg={agg} update={update} /> : <p>No group order in range. Try a wider radius.</p>}
          <section><h3>From neighbours</h3>
            {visible.map(item => {
              const replied = replies.includes(item.name);
              return <div key={item.name} className="lb-item">
                <img src={item.image} alt="" />
                <div><small>{item.offer} · {item.area}</small><h4>{item.name}</h4><span>{item.cost}</span>
                  <button className="lb-text" onClick={() => setReplies(replied ? replies.filter(n => n !== item.name) : [...replies, item.name])}>
                    {replied ? "Withdraw demo response" : item.action}</button></div>
              </div>;
            })}
            {!visible.length && <p>No sample posts in range.</p>}
            <small>Only a rehearsal. Leaving Local clears these examples. No messages, money or bookings.</small>
          </section>
        </div>
      </>}
  </div>;
}
