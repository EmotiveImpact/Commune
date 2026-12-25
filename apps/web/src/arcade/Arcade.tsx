import { useRef, useState } from "react";
import { Bookmark, ChevronRight } from "lucide-react";
import { catalogue, type Game } from "./catalogue";
import "./Arcade.css";

export default function Arcade() {
  const hero = useRef<HTMLElement>(null);
  const [selection, select] = useState<Game>(catalogue[0]);
  const [saved, save] = useState<Game["id"][]>([]);
  const [onlySaved, filter] = useState(false);
  const chosen = saved.includes(selection.id);
  const visible = catalogue.filter(entry => !onlySaved || saved.includes(entry.id));
  return <div className="indigo">
    <h2>Arcade <span>by Indigo</span></h2>
    <p>Preview library · No live play</p>
    <article ref={hero} className={selection.id === "conga" ? "ig-feature ig-conga" : "ig-feature"} aria-live="polite">
      <div className="ig-art" role="img" aria-label={selection.art} style={{ backgroundImage: `url("${selection.image}")` }} />
      <div className="ig-caption">
        <small>{selection.kind} · {selection.art}</small>
        <h3>{selection.title}</h3>
        <p>{selection.summary}</p>
        <button type="button" aria-pressed={chosen} onClick={() => save(chosen
          ? saved.filter(id => id !== selection.id) : [...saved, selection.id])}>
          <Bookmark size={16} fill={chosen ? "currentColor" : "none"} /> {chosen ? "Saved" : "Save for later"}
        </button>
      </div>
    </article>
    <div className="ig-filters">
      <button aria-pressed={!onlySaved} onClick={() => filter(false)}>All previews</button>
      <button aria-pressed={onlySaved} onClick={() => filter(true)}>Saved ({saved.length})</button>
    </div>
    <div className="ig-list">
      {visible.map(game => <button type="button" key={game.id} aria-label={`Preview ${game.title}`}
        aria-pressed={selection.id === game.id} onClick={() => {
          select(game);
          hero.current?.scrollIntoView({ block: "nearest" });
        }}>
        <span className={game.id === "conga" ? "ig-thumb ig-conga" : "ig-thumb"} style={{ backgroundImage: `url("${game.image}")` }} />
        <span><strong>{game.title}</strong><small>{game.kind}</small></span>
        <ChevronRight aria-hidden="true" size={18} />
      </button>)}
      {!visible.length && <p>Save a preview to find it here.</p>}
    </div>
    <p>Leaving Arcade clears your saved previews.</p>
  </div>;
}
