import { useEffect, useState } from "react";
import { PLAN_NAMES } from "../data/figures";
import { useCall } from "../data/source";
import type { Found } from "../data/types";
import { useSession } from "../session";
import { Avatar, List, Row, Search, Section, State, Waiting } from "../ui/kit";
import { Page } from "../ui/Page";

export function People() {
  const { show } = useSession(), [typed, setTyped] = useState(""), [query, setQuery] = useState("");
  useEffect(() => { const timer = setTimeout(() => setQuery(typed.trim()), 300); return () => clearTimeout(timer); }, [typed]);
  const { data: found, error, again } = useCall<Found[]>(query.length >= 3 ? "admin_find_people" : null, { p_query: query });
  return (
    <Page of="people">
      <section className="lead h one"><div><h2>Who are you helping?</h2><Search big focus value={typed} onChange={setTyped} label="Their name or email" /></div></section>
      <section className="cols two">
        {query.length < 3 ? <Section title="Found"><div className="card emp">Type at least three letters of a name or an email address.</div></Section> : !found ? <Waiting error={error} again={again} />
          : <Section title="Found" count={found.length || ""}><List empty="Nobody matches. Ask which email they signed up with.">{found.map((person) => <Row key={person.id} before={<Avatar name={person.name} />} title={person.name} small={person.email} onOpen={() => show({ kind: "person", id: person.id })} after={person.blocked ? <State tone="re">Emails don’t arrive</State> : person.status === "billing_issue" ? <State tone="am">Payment failed</State> : <span className="s">{person.plan ? PLAN_NAMES[person.plan] : "No plan"}</span>} />)}</List></Section>}
        <Section title="What you’ll see"><div className="card"><ul className="k"><li>Their plan and payments</li><li>Which emails reached them</li><li>Their communes’ names and sizes</li></ul><ul className="k no"><li>Bills and balances</li><li>Chores and notes</li><li>Addresses</li></ul><p className="s">Each record you open is written down with your name.</p></div></Section>
      </section>
    </Page>
  );
}
