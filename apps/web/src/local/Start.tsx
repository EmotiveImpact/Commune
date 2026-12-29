import { useState } from "react";
import { formatDay } from "@commune/core";
import { planStatus, type Plan, type Verb } from "../../../../packages/core/src/local/match";
import { areas, fillJob, initialIdea, money, propose, verbs, type Area, type Idea } from "./model";
import { Progress } from "./Progress";

const placeholders = { want: "a Sunday football match", need: "help turning a shed into a studio", got: "two spare theatre tickets" };
function Terms({ plan }: { plan: Plan }) {
  const ex = plan.slots[0].exchange;
  return <p>{plan.area} · {formatDay(plan.span.from)} at {plan.span.from.slice(11, 16)} UTC · {
    ex?.type === "split" ? `Split ${money(ex.totalMinor!)} (up to ${money(plan.pay.priceMinor)} each)`
    : ex?.type === "pay_out" ? money(ex.amountMinor) + " per helper" : "Free"
  }<br />Closes {formatDay(plan.deadline)} at {plan.deadline.slice(11, 16)} UTC</p>;
}

export function Start({ verb, area, cancel, publish }: {
  verb: Verb; area: Area; cancel: () => void; publish: (plan: Plan) => void;
}) {
  const [idea, set] = useState(() => initialIdea(verb, area, Date.now()));
  const [preview, show] = useState(false);
  const [error, warn] = useState("");
  const patch = (change: Partial<Idea>) => { set({ ...idea, ...change }); warn(""); };
  const plan = propose(idea, Date.now());
  const crew = verb === "need" && idea.jobs.trim().length > 0;
  if (preview && typeof plan !== "string") return <section className="lb-sheet">
    <small>Preview · Only on this screen</small>
    <h2>{plan.title}</h2>
    <Terms plan={plan} />
    {plan.slots.map(s => <p key={s.id}>{s.label} · {s.need}{s.max && s.need !== s.max ? " to " + s.max : ""}
      {s.filledBy.length > 0 && " including you"}</p>)}
    <button className="lb-primary" onClick={() => {
      const latest = propose(idea, Date.now());
      if (typeof latest === "string") { show(false); warn(latest); } else publish(latest);
    }}>Start this demo plan</button>
    <button onClick={() => show(false)}>Edit plan</button>
  </section>;
  return <section className="lb-sheet">
    <button className="lb-text" onClick={cancel}>Back to Local</button>
    <h2>{verbs[verb]} <input aria-label="What" maxLength={100} type="text" autoComplete="off"
      value={idea.what} placeholder={placeholders[verb]} onChange={e => patch({ what: e.target.value })} /></h2>
    <small>Use a fictional example. Leave out addresses and personal details.</small>
    <p className="lb-sentence">in <select aria-label="Area" value={idea.area} onChange={e => patch({ area: e.target.value as Area })}>
      {areas.map(a => <option key={a}>{a}</option>)}</select>{" "}
      on <input aria-label="Day" type="date" value={idea.date} onChange={e => patch({ date: e.target.value })} />{" "}
      at <input aria-label="Time" type="time" value={idea.time} onChange={e => patch({ time: e.target.value })} /> UTC
      {crew ? " with a crew." : <> with{" "}
        <input type="number" min={1} max={60} aria-label="Minimum people" value={idea.min || ""} onChange={e => patch({ min: Number(e.target.value) })} /> to{" "}
        <input type="number" min={1} max={60} aria-label="Capacity" value={idea.max || ""} onChange={e => patch({ max: Number(e.target.value) })} />
        {verb === "want" ? " people, including me." : " people."}</>}
    </p>
    {verb === "need" && <label>Or build a crew, one job per line
      <textarea rows={3} maxLength={390} placeholder={"Drive the van\nPaint the walls"} value={idea.jobs}
        onChange={e => patch({ jobs: e.target.value })} /></label>}
    <div className="lb-options">
      <label>Decide by<select value={idea.hoursBefore} onChange={e => patch({ hoursBefore: Number(e.target.value) })}>
        {[6, 24, 48].map(h => <option key={h} value={h}>{h} hours before</option>)}</select></label>
      <label>Exchange<select value={idea.exchange} onChange={e => patch({ exchange: e.target.value as Idea["exchange"] })}>
        <option value="free">Free</option>
        {verb === "want" && <option value="split">Split the total</option>}
        {verb === "need" && <option value="pay_out">Reward per helper</option>}
      </select></label>
      {idea.exchange !== "free" && <label>Amount in pounds<input inputMode="decimal" value={idea.amount}
        onChange={e => patch({ amount: e.target.value })} /></label>}
    </div>
    {error && <p role="alert">{error}</p>}
    <button className="lb-primary" onClick={() => typeof plan === "string" ? warn(plan) : show(true)}>Preview plan</button>
  </section>;
}

export function Started({ plan, update }: { plan: Plan; update: (next: Plan) => void }) {
  const state = planStatus(plan, Date.now());
  return <section className="lb-sheet">
    <small>Your demo plan · {state.closed ? "Closed" : state.happening ? "Threshold met" : "Gathering people"}</small>
    <h3>{plan.title}</h3><Terms plan={plan} />
    <strong>{state.filled} of {state.total} needed</strong>
    <Progress count={state.filled} minimum={state.total} />
    {plan.slots.map(s => <div className="lb-row" key={s.id}>
      <span>{s.label} · {s.filledBy.length} of {s.max ?? s.need}</span>
      {!state.closed && s.filledBy.length < (s.max ?? s.need) && <button className="lb-text"
        onClick={() => update(fillJob(plan, s.id, Date.now()))}>Simulate join · {s.label}</button>}
    </div>)}
  </section>;
}
