import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import { number } from "../data/format";
import { median } from "../data/signals";

const max = (values: number[]) => Math.max(1e-9, ...values);
const path = (points: [number, number][]) => points.map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");

/** A small line with nothing to read off it: the number beside it says how much. */
export function Spark({ line, tone = "" }: { line: number[]; tone?: string }) {
  if (line.length < 2) return <span className="spark" />;
  const top = max(line), low = Math.min(...line) > top * 0.6 ? Math.min(...line) * 0.9 : 0, span = top - low || 1;
  const drawn = path(line.map((value, index) => [index / (line.length - 1) * 200, 34 - (value - low) / span * 30]));
  return <svg className={`spark ${tone}`} viewBox="0 0 200 36" preserveAspectRatio="none" aria-hidden="true"><path className="fl" d={`${drawn}L200 36L0 36Z`} /><path d={drawn} /></svg>;
}

/** What is normal for each week: the middle of the eight before it, and how far those usually stray. */
export function normals(line: number[]): ({ low: number; high: number } | null)[] {
  return line.map((_, index) => {
    const before = line.slice(Math.max(0, index - 8), index);
    if (before.length < 6) return null;
    const middle = median(before), stray = Math.max(median(before.map((value) => Math.abs(value - middle))) * 2.6, Math.abs(middle) * 0.03);
    return { low: Math.max(0, middle - stray), high: middle + stray };
  });
}

type WeekChartProps = { title: string; label: string; line: (number | null)[]; weeks: string[]; write: (value: number) => string; note?: ReactNode; /** True when up is the wrong way. */ worse?: "up" | "down" };
/** One thing a week, over the band it normally stays inside. Weeks outside it are marked. */
export function WeekChart({ title, label, line, weeks, write, note, worse }: WeekChartProps) {
  const [at, setAt] = useState<number | null>(null), box = useRef<SVGSVGElement>(null);
  const known = line.map((value) => value ?? 0), band = normals(known), W = 400, H = 132, left = 4, right = 8;
  const top = max([...known, ...band.map((item) => item?.high ?? 0)]) * 1.08, x = (index: number) => left + index / Math.max(1, line.length - 1) * (W - left - right), y = (value: number) => H - 6 - value / top * (H - 14);
  const bands = band.map((item, index) => (item ? { ...item, index } : null)).filter((item) => item !== null);
  const outside = (index: number) => { const item = band[index]; return !item || line[index] === null ? 0 : known[index] > item.high ? 1 : known[index] < item.low ? -1 : 0; };
  const tone = (index: number) => { const way = outside(index); return !way ? "" : (way > 0) === (worse === "up") ? "am" : "ok"; };
  const shown = at ?? line.length - 1, move = (event: PointerEvent) => { const area = box.current!.getBoundingClientRect(); setAt(Math.max(0, Math.min(line.length - 1, Math.round(((event.clientX - area.left) / area.width * W - left) / (W - left - right) * (line.length - 1))))); };
  return (
    <figure className="card wch">
      <figcaption><span className="t">{title}</span><strong>{line[shown] === null ? "No data" : write(known[shown])}</strong><span className="s">{weeks[shown]}{band[shown] && line[shown] !== null && `, normally ${write(band[shown]!.low)} to ${write(band[shown]!.high)}`}</span></figcaption>
      <svg ref={box} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}. Last week ${write(known[known.length - 1] ?? 0)}.`} onPointerMove={move} onPointerLeave={() => setAt(null)}>
        {bands.length > 1 && <path className="band" d={`${path(bands.map((item) => [x(item.index), y(item.high)]))}L${path(bands.map((item): [number, number] => [x(item.index), y(item.low)]).reverse()).slice(1)}Z`} />}
        <path className="gd" d={`M0 ${H - 6}H${W}`} />
        <path className="ln" d={path(known.map((value, index) => [x(index), y(value)]))} />
        {line.map((_, index) => (outside(index) && (index > line.length - 9) ? <circle key={index} className={`out ${tone(index)}`} cx={x(index)} cy={y(known[index])} r="4.5" /> : null))}
        {at !== null && <><path className="cx" d={`M${x(at)} 4V${H - 6}`} /><circle className="pt" cx={x(at)} cy={y(known[at])} r="4.5" /></>}
      </svg>
      {note && <p className="s">{note}</p>}
    </figure>
  );
}

const SHADES = ["#eef2ea", "#d9e6d6", "#b6d0bd", "#86ae96", "#4f8a6c", "#2d6a4f"];
const shade = (part: number) => SHADES[Math.max(0, Math.min(5, Math.round(part * 5)))];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const hourName = (hour: number) => (hour === 0 ? "midnight" : hour === 12 ? "midday" : `${hour % 12}${hour < 12 ? "am" : "pm"}`);
/** Every hour of an ordinary week. */
export function Hours({ hours, write }: { hours: [number, number, number][]; write: (value: number) => string }) {
  const [at, setAt] = useState<[number, number, number] | null>(null);
  const found = new Map(hours.map((item) => [item[0] * 24 + item[1], item])), top = max(hours.map((item) => item[2]));
  const busiest = hours.reduce((best, item) => (item[2] > best[2] ? item : best), [1, 0, 0] as [number, number, number]), shown = at ?? busiest;
  return (
    <div className="card hrs">
      <p className="t">{DAYS[shown[0] - 1]}, {hourName(shown[1])} <span className="s">{at ? "" : "The busiest hour. "}{write(shown[2])}</span></p>
      <div className="hgrid" role="img" aria-label={`Busiest on ${DAYS[busiest[0] - 1]} at ${hourName(busiest[1])}`} onPointerLeave={() => setAt(null)}>
        {DAYS.map((day, index) => [<span key={day} className="s">{day}</span>, ...Array.from({ length: 24 }, (_, hour) => { const item = found.get((index + 1) * 24 + hour) ?? [index + 1, hour, 0] as [number, number, number]; return <i key={`${day}${hour}`} style={{ background: shade(item[2] / top) }} onPointerEnter={() => setAt(item)} />; })])}
        <span />{Array.from({ length: 24 }, (_, hour) => <span key={hour} className="s h">{hour % 6 === 0 ? hourName(hour) : ""}</span>)}
      </div>
    </div>
  );
}

/** Each month's new communes, and how many of them were still going one to six months on. */
export function Kept({ kept, month }: { kept: { month: string; started: number; after: (number | null)[] }[]; month: (iso: string) => string }) {
  return (
    <div className="card tw"><table className="tb kept"><thead><tr><th>Started in</th><th className="num">Communes</th>{[1, 2, 3, 4, 5, 6].map((later) => <th key={later} className="c">{later === 1 ? "1 month" : later}</th>)}</tr></thead>
      <tbody>{kept.map((row) => <tr key={row.month}><th scope="row">{month(row.month)}</th><td className="num">{number(row.started)}</td>{row.after.map((value, later) => { const part = value === null || !row.started ? null : value / row.started; return <td key={later} className="c">{part !== null && <span className="kp" style={{ background: shade((part - 0.2) / 0.7), color: part > 0.62 ? "#fff" : "#14243b" }}>{Math.round(part * 100)}%</span>}</td>; })}</tr>)}</tbody></table></div>
  );
}

/** Did something against didn't, on one line each. */
export function Pairs({ of }: { of: { id: string; name: string; did: number; not: number }[] }) {
  return (
    <div className="card prs"><div className="lg"><span><i style={{ background: "#1f7a54" }} />Did it</span><span><i style={{ background: "#c9822b" }} />Didn’t</span></div>
      {of.map((item) => <div key={item.id} className="pr"><span className="t">{item.name}</span><span className="pl"><em style={{ left: `${Math.min(item.did, item.not) * 100}%`, width: `${Math.abs(item.did - item.not) * 100}%` }} /><i style={{ left: `${item.not * 100}%`, background: "#c9822b" }} /><i style={{ left: `${item.did * 100}%`, background: "#1f7a54" }} /></span><span className="s">{Math.round(item.did * 100)}% against {Math.round(item.not * 100)}%</span></div>)}
    </div>
  );
}

/** Where a count has been, and the range it is heading into. */
export function Ahead({ past, low, likely, high, weeks, write }: { past: number[]; low: number; likely: number; high: number; weeks: number; write: (value: number) => string }) {
  const W = 700, H = 190, top = max([high, ...past]) * 1.06, all = past.length - 1 + weeks, x = (index: number) => 4 + index / all * (W - 110), y = (value: number) => H - 24 - value / top * (H - 36), now = past.length - 1, last = past[now];
  return (
    <svg className="ahead" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Between ${write(low)} and ${write(high)} in ${weeks} weeks, most likely ${write(likely)}`}>
      <path className="gd" d={`M0 ${H - 24}H${W - 100}`} /><path className="band" d={`${path([[x(now), y(last)], [x(all), y(high)], [x(all), y(low)]])}Z`} />
      <path className="ln" d={path(past.map((value, index) => [x(index), y(value)]))} /><path className="ln dash" d={path([[x(now), y(last)], [x(all), y(likely)]])} /><circle className="pt" cx={x(now)} cy={y(last)} r="4.5" />
      <text x={x(now)} y={H - 6} textAnchor="middle">Now</text><text x={x(all)} y={H - 6} textAnchor="end">In {weeks} weeks</text>
      <text className="b" x={x(all) + 8} y={y(likely) + 4}>{write(likely)}</text>
      {y(low) - y(high) > 30 && <><text x={x(all) + 8} y={y(high) - 4}>{write(high)}</text><text x={x(all) + 8} y={y(low) + 14}>{write(low)}</text></>}
    </svg>
  );
}

/** One bar a month, read by pointing or by the row under it. */
export function Bars({ of }: { of: { id: string; name: string; value: number; label: string; short: string }[] }) {
  const top = max(of.map((item) => item.value));
  return <div className="cbars">{of.map((item) => <span key={item.id} title={`${item.name}: ${item.label}`}><b>{item.short}</b><i style={{ height: Math.max(2, item.value / top * 96) }} />{item.name}</span>)}</div>;
}
