import { useState } from "react";
import { ago, day } from "../data/format";
import { useCall } from "../data/source";
import type { Check } from "../data/types";
import { useSession } from "../session";
import { Choices, Meter, Search, State, Waiting } from "../ui/kit";
import { Page } from "../ui/Page";

const KINDS = { agent: "Letting agent", landlord: "Landlord", company: "Company" };
const TABS = { checking: "To check", approved: "Approved", gone: "Refused or closed" };
type Tab = keyof typeof TABS;
type Sort = "name" | "homes" | "sentAt";
const inTab = (item: Check, tab: Tab) => (tab === "gone" ? item.status === "refused" || item.status === "closed" : item.status === tab);

export function Landlords() {
  const { show } = useSession(), { data: checks, error, again } = useCall<Check[]>("operator_checks"), [chosen, setTab] = useState<Tab | null>(null), [query, setQuery] = useState(""), [sort, setSort] = useState<{ by: Sort; down: boolean }>({ by: "sentAt", down: false });
  if (!checks) return <Page of="landlords"><Waiting error={error} again={again} /></Page>;
  const tab = chosen ?? (checks.some((item) => inTab(item, "checking")) ? "checking" : "approved"), words = query.trim().toLowerCase();
  const shown = checks.filter((item) => (words ? `${item.name} ${item.person} ${item.email}`.toLowerCase().includes(words) : inTab(item, tab))).sort((a, b) => { const x = a[sort.by], y = b[sort.by]; return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1); });
  const heading = (by: Sort, name: string, className = "") => <th className={className} aria-sort={sort.by === by ? (sort.down ? "descending" : "ascending") : "none"}><button type="button" onClick={() => setSort({ by, down: sort.by === by ? !sort.down : by === "homes" })}>{name}{sort.by === by ? (sort.down ? " ↓" : " ↑") : ""}</button></th>;
  return (
    <Page of="landlords">
      <div className="tools"><Choices label="Which landlords" value={tab} onPick={(next) => { setTab(next); setQuery(""); }} of={(Object.keys(TABS) as Tab[]).map((id): [Tab, string, number] => [id, TABS[id], checks.filter((item) => inTab(item, id)).length])} /><Search value={query} onChange={setQuery} label="Name or email" /></div>
      <div className="card tw"><table className="tb"><thead><tr>{heading("name", "Name")}<th>Kind</th>{heading("homes", tab === "approved" ? "Homes that said yes" : "Homes", "num")}{heading("sentAt", "Asked")}<th>State</th></tr></thead>
        <tbody>{shown.map((item) => <tr key={item.id} className="press" onClick={() => show({ kind: "landlord", id: item.id })}><th scope="row"><button type="button">{item.name}</button><span className="s">{item.person}</span></th><td>{KINDS[item.kind]}</td><td className="num">{item.status === "approved" ? <>{item.homesOn} of {item.homes}<Meter part={item.homes ? item.homesOn / item.homes : 0} /></> : item.homes}</td><td>{day(item.sentAt)}</td>
          <td>{item.status === "checking" ? <State tone={Date.now() - Date.parse(item.sentAt) > 86_400_000 ? "re" : ""}>Sent {ago(item.sentAt).toLowerCase()}</State> : <State tone={item.status === "approved" ? "ok" : ""}>{item.status === "approved" ? "Approved" : item.status === "refused" ? "Refused" : "Closed"}</State>}</td></tr>)}
          {!shown.length && <tr><td colSpan={5} className="emp">{words ? "Nobody matches." : tab === "checking" ? "Everybody has had an answer." : "Nobody here."}</td></tr>}</tbody></table></div>
    </Page>
  );
}
