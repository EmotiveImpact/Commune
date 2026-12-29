import { ROLE_LIST, ROLES } from "../data/roles";
import { sampleRole, sampleYear } from "../data/sample";
import { changed } from "../data/source";
import type { Role } from "../data/types";

// Kept here because the strip is made again each time the made-up numbers change.
let full = true;

/** Across the top of the sample only: whose eyes to look through, and how far along Commune is. */
export default function SampleStrip({ role }: { role: Role }) {
  const year = (next: boolean) => { full = next; sampleYear(next); changed(true); };
  return (
    <div className="strip"><span>A preview with made-up numbers.</span>
      <label><span>See it as</span><select aria-label="See it as" value={role} onChange={(event) => { sampleRole(event.target.value as Role); changed(true); }}>{ROLE_LIST.map((id) => <option key={id} value={id}>{ROLES[id].name}</option>)}</select></label>
      <button type="button" aria-pressed={!full} onClick={() => year(false)}>Day one</button><button type="button" aria-pressed={full} onClick={() => year(true)}>A year in</button></div>
  );
}
