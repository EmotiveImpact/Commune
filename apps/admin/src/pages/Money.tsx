import { useState } from "react";
import { hostMonth, inState, landlordMonth, open, paying, PLAN_NAMES, PLANS, PRICES } from "../data/figures";
import { ago, count, money as write, month, number, pounds } from "../data/format";
import { sees } from "../data/roles";
import { useCall } from "../data/source";
import type { Money } from "../data/types";
import { useBoard, useSession } from "../session";
import { Bars } from "../ui/charts";
import { Facts, List, Meter, Row, Section, State, Waiting } from "../ui/kit";
import { Page } from "../ui/Page";

const STATUS = { trial: "On their free week", ending: "Cancelled, paid until the month ends", billing_issue: "Payment failed", lapsed: "Left" } as const;

export function MoneyPage() {
  const { me, show } = useSession(), { data: money, error, again } = useCall<Money>("admin_money"), { data: board } = useBoard();
  if (!money) return <Page of="money"><Waiting error={error} again={again} /></Page>;
  const hosts = hostMonth(money), landlords = landlordMonth(money), all = hosts + landlords, last = money.landlordMonths[money.landlordMonths.length - 1], rows = PLANS.map((plan) => ({ plan, hosts: paying(money, plan), minor: paying(money, plan) * PRICES[plan] })), top = Math.max(1, landlords, ...rows.map((row) => row.minor)), failed = money.landlords?.filter((item) => item.failedAt) ?? [];
  const openLandlord = (id: string) => { const work = open(board).find((item) => item.kind === "payment" && item.subject === id); if (sees(me.role, "landlords")) show({ kind: "landlord", id }); else if (work) show({ kind: "work", id: work.id }); };
  return (
    <Page of="money">
      <section className="lead one mny"><div><p className="over">A month</p><h2>{pounds(all)}</h2><p className="sub">{all ? <>{pounds(all * 12)} a year if nothing changes. {pounds(hosts)} from hosts and {pounds(landlords)} from landlords.</> : "Payments aren’t open yet."}</p></div></section>
      <section className="cols two">
        <div className="stack">
          <Section title="What pays"><div className="card tw"><table className="tb"><thead><tr><th>Plan</th><th className="num">Price</th><th className="num">Paying</th><th className="num">A month</th></tr></thead><tbody>
            {rows.map((row) => <tr key={row.plan}><th scope="row">{PLAN_NAMES[row.plan]}</th><td className="num">{write(PRICES[row.plan])}</td><td className="num">{number(row.hosts)}</td><td className="num">{pounds(row.minor)}<Meter part={row.minor / top} /></td></tr>)}
            <tr><th scope="row">Landlords</th><td className="num">{last?.homes ? `about ${write(Math.round(last.totalMinor / last.homes))} a home` : ""}</td><td className="num">{count(last?.homes ?? 0, "home")}</td><td className="num">{pounds(landlords)}<Meter part={landlords / top} /></td></tr></tbody></table></div><p className="s ft0">Host prices are the ones on the website. What Apple and Google keep isn’t taken off.</p></Section>
          <Section title="Landlord bills, month by month">{money.landlordMonths.length ? <div className="card"><Bars of={money.landlordMonths.map((item) => ({ id: item.month, name: month(item.month, true), value: item.totalMinor, label: `${write(item.totalMinor)} for ${count(item.homes, "home")}, ${write(item.paidMinor)} paid`, short: item.totalMinor >= 100_000 ? `£${(item.totalMinor / 100_000).toFixed(1)}k` : pounds(item.totalMinor) }))} />{last && last.paidMinor < last.totalMinor && <p className="s mt1">{write(last.totalMinor - last.paidMinor)} of the latest bills isn’t paid yet.</p>}</div> : <div className="card emp">The first landlord bill shows here.</div>}</Section>
        </div>
        <div className="stack">
          <Section title="Hosts who aren’t paying"><div className="card"><Facts of={(Object.keys(STATUS) as (keyof typeof STATUS)[]).map((status) => [STATUS[status], number(inState(money, status))])} /></div></Section>
          {money.landlords ? <Section title="Landlords who owe" count={failed.length || ""}><List empty="None.">{failed.map((item) => <Row key={item.id} title={item.name} small={<><State tone="am">Failed {ago(item.failedAt!).toLowerCase()}</State></>} onOpen={() => openLandlord(item.id)} after={<b className="t">{write(item.owesMinor)}</b>} />)}</List></Section>
            : <p className="s">Which landlords owe is hidden from this role.</p>}
          <WhatIf money={money} />
        </div>
      </section>
    </Page>
  );
}

function WhatIf({ money }: { money: Money }) {
  const [price, setPrice] = useState(PRICES.standard), [leave, setLeave] = useState(0), [homes, setHomes] = useState(0), last = money.landlordMonths[money.landlordMonths.length - 1], each = last?.homes ? last.totalMinor / last.homes : 342;
  const now = hostMonth(money) + landlordMonth(money), then = hostMonth(money) - paying(money, "standard") * PRICES.standard + paying(money, "standard") * (1 - leave / 100) * price + landlordMonth(money) + homes * each, more = then - now;
  return (
    <Section title="What if"><div className="card"><p className="big">{pounds(then)}</p><p className="s">{Math.abs(more) < 100 ? "a month, the same as now" : `a month, ${pounds(Math.abs(more))} ${more > 0 ? "more" : "less"} than now`}</p>
      <label className="f">Standard costs <b>{write(price)}</b><input type="range" min={299} max={799} step={50} value={price} onChange={(event) => setPrice(Number(event.target.value))} /></label>
      <label className="f">Hosts on Standard who leave <b>{leave}%</b><input type="range" min={0} max={40} value={leave} onChange={(event) => setLeave(Number(event.target.value))} /></label>
      <label className="f">More let homes <b>{number(homes)}</b><input type="range" min={0} max={5000} step={100} value={homes} onChange={(event) => setHomes(Number(event.target.value))} /></label><p className="s">This only does the sum. It changes no price.</p></div></Section>
  );
}
