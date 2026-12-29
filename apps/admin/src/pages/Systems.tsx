import { ago, count, day, number } from "../data/format";
import { median } from "../data/signals";
import { useCall } from "../data/source";
import type { Health } from "../data/types";
import { WeekChart } from "../ui/charts";
import { Facts, List, Meter, Row, Section, State, Waiting } from "../ui/kit";
import { Page } from "../ui/Page";

export function Systems() {
  const { data: health, error, again } = useCall<Health>("admin_health", undefined, 60_000);
  if (!health) return <Page of="systems"><Waiting error={error} again={again} /></Page>;
  const { mail } = health, late = mail.oldest ? Date.now() - Date.parse(mail.oldest) : 0, slow = late > 900_000, names = health.days.map((item) => day(item.day)), open = health.days.map((item) => item.openMs).filter((value): value is number => value !== null), refused = Math.max(1, ...mail.refused.map((item) => item.addresses));
  return (
    <Page of="systems" about={slow ? "Emails are waiting longer than they should." : "Emails are going out, and this is what people’s own apps reported."}>
      <section className="cols two">
        <div className="stack">
          <Section title="The last 30 days"><div className="wks duo"><WeekChart title="Errors people hit" label="Errors each day" line={health.days.map((item) => item.errors)} weeks={names} write={number} worse="up" /><WeekChart title="Time to open the app" label="Time to open the app each day" line={health.days.map((item) => item.openMs)} weeks={names} write={(value) => `${(value / 1000).toFixed(2)}s`} worse="up" /></div></Section>
          <Section title="Errors people hit" count={health.errors.length || ""}><List empty="None this week.">{health.errors.map((item, index) => <Row key={index} title={item.message ?? "Something went wrong"} small={`${item.route ?? "Somewhere in the app"}. ${count(item.people, "person", "people")}, ${count(item.times, "time")}, ${count(item.browsers, "browser")}${item.release ? `. Version ${item.release.slice(0, 7)}` : ""}`} after={<span className="s">{ago(item.last)}</span>} />)}</List><p className="s ft0">Reported by the apps themselves, with no names, amounts or titles in them.</p></Section>
        </div>
        <div className="stack">
          <Section title="Emails"><div className="card"><Facts of={[["Now", <State key="now" tone={slow ? "am" : "ok"}>{slow ? "Slow" : "Going out"}</State>], ["Waiting", number(mail.waiting)], ...(mail.oldest ? [["Oldest has waited", late < 60_000 ? "Under a minute" : count(Math.round(late / 60_000), "minute")] as [string, string]] : []), ["Sent this week", number(mail.sentWeek)], ["Didn’t arrive", number(mail.failedWeek)]]} /></div></Section>
          <Section title="Who turns Commune away" count={mail.refused.reduce((sum, item) => sum + item.addresses, 0) || ""}><List empty="Nobody.">{mail.refused.map((item) => <li key={item.company} className="r sm"><div className="g"><span className="t">{item.company}</span><Meter part={item.addresses / refused} wide /></div><span className="s">{count(item.addresses, "address", "addresses")}</span></li>)}</List></Section>
          <Section title="Database"><div className="card"><Facts of={[["Size", health.databaseBytes > 1e9 ? `${(health.databaseBytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(health.databaseBytes / 1e6))} MB`], ["The app usually opens in", open.length ? `${(median(open) / 1000).toFixed(1)} seconds` : "No visits yet"]]} /></div></Section>
        </div>
      </section>
    </Page>
  );
}
