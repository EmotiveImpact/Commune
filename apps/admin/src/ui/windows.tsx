import { useState } from "react";
import { ago, count, day } from "../data/format";
import { PLAN_NAMES } from "../data/figures";
import { sees } from "../data/roles";
import { call, openFile, useCall } from "../data/source";
import type { Check, Person, PlanName } from "../data/types";
import { useBoard, useSession } from "../session";
import { Button, Facts, Icon, Meter, State, Sure, Waiting, Window, say } from "./kit";
import { Holding, When } from "./work";

export function Windows({ showing }: { showing: { kind: "work" | "landlord" | "person"; id: string } }) {
  if (showing.kind === "landlord") return <LandlordWindow id={showing.id} />;
  return showing.kind === "person" ? <PersonWindow id={showing.id} /> : <WorkWindow id={showing.id} />;
}

function WorkWindow({ id }: { id: string }) {
  const { me, show } = useSession(), { data: board } = useBoard(), work = board?.work.find((item) => item.id === id), close = () => show(null);
  if (!work || !board) return <Window title="Work" onClose={close}><Waiting error={board ? new Error("Somebody finished this.") : undefined} /></Window>;
  return (
    <Window title={work.title} small={work.detail} onClose={close} wide>
      <p className="mt0"><When work={work} />{work.town && <span className="s"> · {work.town}</span>}</p>
      <Holding work={work} board={board} />
      {work.kind === "payment" && <p className="s mt1">Every home of theirs keeps working for two weeks after a payment fails, then pauses until they pay. This finishes itself when they do.</p>}
      {work.kind === "person" && work.subject && sees(me.role, "people") && <div className="act"><Button main onClick={() => show({ kind: "person", id: work.subject! })}>Open their account</Button></div>}
      {work.kind === "payment" && work.subject && sees(me.role, "landlords") && <div className="act"><Button main onClick={() => show({ kind: "landlord", id: work.subject! })}>Open this landlord</Button></div>}
    </Window>
  );
}

const KIND_NAMES = { agent: "Letting agent", landlord: "Landlord", company: "Company" };
const SCHEMES = { tpo: "The Property Ombudsman", prs: "Property Redress" };
function LandlordWindow({ id }: { id: string }) {
  const { show } = useSession(), { data: checks, error, again } = useCall<Check[]>("operator_checks"), { data: board } = useBoard();
  const [ticked, setTicked] = useState<number[]>([]), [asking, setAsking] = useState<"approve" | "refuse" | "close" | null>(null), close = () => show(null);
  const found = checks?.find((item) => item.id === id), work = board?.work.find((item) => item.kind === "landlord" && item.subject === id && item.state !== "done");
  if (!found) return <Window title="Landlord" onClose={close}><Waiting error={checks ? new Error("They’re no longer here.") : error} again={again} /></Window>;
  const things = found.kind === "landlord" ? ["The document shows their name", "It shows a home they let", "The name matches their sign-in"] : ["The company exists and is trading", ...(found.kind === "agent" ? ["The redress scheme lists them"] : []), "Their email is at the company’s own address"];
  const decide = (decision: string) => (why: string) => call("decide_operator", { p_operator_id: id, p_decision: decision, p_note: why || null, p_expected_version: found.version }).then(close);
  if (asking === "approve") return <Sure title={`Approve ${found.name}?`} small="They’re emailed now, and can invite residents straight away." button="Approve" onClose={() => setAsking(null)} onYes={decide("approve")} done={`${found.name} can invite residents now`} />;
  if (asking) return <Sure danger title={asking === "refuse" ? `Refuse ${found.name}?` : `Close ${found.name}?`} small={asking === "refuse" ? "They’re emailed what you write here, and can try again." : `${count(found.homesOn, "home")} would lose what they pay for at the end of the month. Residents keep their communes and are told.`} ask="Why?" hint={asking === "refuse" ? "Say what they can do to put it right" : undefined} button={asking === "refuse" ? "Refuse" : "Close them"} onClose={() => setAsking(null)} onYes={decide(asking)} done={asking === "refuse" ? `${found.name} has been told why` : `${found.name} is closed`} />;
  return (
    <Window title={found.name} small={`${KIND_NAMES[found.kind]}, sent ${ago(found.sentAt).replace(/^[JY](?=ust|est)/, (letter) => letter.toLowerCase())}`} onClose={close} wide>
      {work && board && <Holding work={work} board={board} />}
      <div className="split">
        <div className="box"><Facts of={[["Who", found.person ?? "Unknown"], ["Email", found.email ?? "None"], ["Homes", String(found.homes)], ...(found.companyNumber ? [["Company number", found.companyNumber] as [string, string]] : []), ...(found.redressScheme ? [[SCHEMES[found.redressScheme], found.redressNumber] as [string, string | null]] : []), ...(found.status === "approved" ? [["Said yes", String(found.homesOn)] as [string, string]] : [])]} /></div>
        {found.status === "checking" ? <div className="box"><h3>Check these</h3>{things.map((thing, index) => <label key={thing} className="ck"><input type="checkbox" checked={ticked.includes(index)} onChange={(event) => setTicked(event.target.checked ? [...ticked, index] : ticked.filter((item) => item !== index))} /><span>{thing}</span></label>)}
          {found.documentId ? <p className="mt1"><Button onClick={() => void openFile(found.documentId!).catch((problem: Error) => say(problem.message))}><Icon name="file" />Open their document</Button></p> : <p className="s">Companies House and both redress schemes are free to search.</p>}</div>
          : found.status === "approved" ? <div className="box"><h3>Homes that said yes</h3><p className="big">{found.homes ? Math.round(found.homesOn / found.homes * 100) : 0}%</p><Meter part={found.homes ? found.homesOn / found.homes : 0} wide /><p className="s">Who lives in them stays private.</p></div>
          : <div className="box"><h3>They were told</h3><p>{found.note}</p></div>}
      </div>
      {found.status === "checking" && <div className="act"><Button far onClick={() => setAsking("refuse")}>Refuse</Button><Button main disabled={ticked.length < things.length} onClick={() => setAsking("approve")}>Approve</Button></div>}
      {found.status === "approved" && <div className="act"><Button danger onClick={() => setAsking("close")}>Close this landlord</Button></div>}
    </Window>
  );
}

const PLAN_STATE: Record<string, string> = { trial: "Free week", active: "Paid", ending: "Stops at the end of this month", billing_issue: "Payment failed", lapsed: "Ended" };
const STORES: Record<string, string> = { app_store: "Apple", play_store: "Google Play", stripe: "Card on the web" };
const MAIL_STATE: Record<string, string> = { sent: "Sent", failed: "Didn’t arrive", waiting: "Waiting" };
function PersonWindow({ id }: { id: string }) {
  const { me, show } = useSession(), { data: found, error, again } = useCall<Person>("admin_person", { p_user_id: id }), [asking, setAsking] = useState(false), close = () => show(null);
  if (!found) return <Window title="Person" onClose={close}><Waiting error={error} again={again} /></Window>;
  if (asking) return <Sure title={`Let emails reach ${found.name.split(" ")[0]} again?`} small="Check with them that the address is right first. If it is turned away again, it stops again." ask="Why?" button="Let them through" onClose={() => setAsking(false)} onYes={(why) => call("admin_allow_mail", { p_user_id: id, p_reason: why })} done={`Emails can reach ${found.name} again`} />;
  const plan = found.plan;
  return (
    <Window title={found.name} small={found.email} onClose={close} wide>
      {found.refusedMail && <div className="box warn"><State tone="re">{found.refusedMail.reason === "bounce" ? "Their email address turned Commune away" : "They marked an email as spam"}</State><p className="s">Since {day(found.refusedMail.at)}. No reminder or invitation reaches them until this is put right.</p></div>}
      <div className="split">
        <div className="box"><Facts of={[["Plan", plan ? PLAN_NAMES[plan.plan as PlanName] ?? plan.plan : "None of their own"], ...(plan ? [["Payments", plan.status === "billing_issue" ? <span className="bad">{PLAN_STATE[plan.status]}</span> : PLAN_STATE[plan.status] ?? plan.status] as [string, string], ["Pays through", STORES[plan.store] ?? plan.store] as [string, string], ...(plan.endsAt ? [["Until", day(plan.endsAt)] as [string, string]] : [])] : []), ["Email confirmed", found.confirmed ? "Yes" : "No"], ["Phone number", found.phone ? "Given" : "None"]]} /></div>
        <div className="box"><h3>Their communes</h3><Facts of={found.communes.map((item) => [`${item.name}${item.host ? ", host" : ""}`, count(item.people, "person", "people")])} />{!found.communes.length && <p className="s">None.</p>}</div>
      </div>
      <div className="box"><h3>Emails to them</h3><ul className="steps">{found.mail.map((item, index) => <li key={index} className={item.state === "failed" ? "re" : "on"}>{item.kind === "reminder" ? "Reminder" : "Invitation"}<span className="s">{MAIL_STATE[item.state] ?? item.state}, {ago(item.at).toLowerCase()}</span></li>)}</ul>{!found.mail.length && <p className="s">None yet.</p>}</div>
      <p className="s mt1">Bills, balances, chores and notes don’t open here. Opening this record is written down.</p>
      {found.refusedMail && (me.role === "owner" || me.role === "support") && <div className="act"><Button main onClick={() => setAsking(true)}>Let emails through again</Button></div>}
    </Window>
  );
}
