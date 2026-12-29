import type { Signal } from "../data/signals";
import { PAGES } from "../data/roles";
import { useSession } from "../session";
import { Spark } from "./charts";
import { Link, State } from "./kit";

const TONES = { good: ["ok", "Going well"], look: ["am", "Worth a look"], bad: ["re", "Going wrong"] } as const;
/** Something the owner should know, why it stands out, and where to look. */
export function SignalCard({ signal, here }: { signal: Signal; here?: boolean }) {
  const { go } = useSession(), { open } = signal, [tone, word] = TONES[signal.tone];
  return (
    <article className="card sig"><State tone={tone}>{word}</State><h3>{signal.title}</h3><p className="s">{signal.why}</p>
      {open && !(here && open.page === "trends") && <p className="go"><Link onClick={() => go(open.page, open.place)}>{open.place ? `See ${open.place} on the map` : `Open ${PAGES[open.page].name}`}</Link></p>}
      {signal.line && <Spark line={signal.line} tone={signal.tone === "good" ? "" : "am"} />}</article>
  );
}
