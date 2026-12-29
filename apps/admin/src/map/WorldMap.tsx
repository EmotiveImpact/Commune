import { useEffect, useRef, useState } from "react";
import type { MapEngine, MapOptions } from "./types";

type Props = Omit<MapOptions, "onHover"> & { className?: string; /** What the note beside the pointer says after the place's name. */ unit?: string; spin?: boolean; onReady?: (engine: MapEngine) => void };

/** Loads the drawing code when a map is first on screen, and falls back to the plain one where WebGL can't run. */
export function WorldMap({ className = "", unit = "", spin, onReady, ...options }: Props) {
  const host = useRef<HTMLDivElement>(null), engine = useRef<MapEngine | null>(null), latest = useRef(options);
  const [tip, setTip] = useState<{ name: string; label: string; x: number; y: number } | null>(null);
  const [failed, setFailed] = useState(false);
  latest.current = options;
  useEffect(() => {
    let gone = false;
    const start: MapOptions = {
      ...latest.current,
      dots: (level) => latest.current.dots(level),
      onPick: (dot) => latest.current.onPick?.(dot),
      onMove: (level) => latest.current.onMove?.(level),
      onHover: (dot, x, y) => setTip(dot ? { name: dot.name, label: dot.label, x, y } : null),
    };
    void (async () => {
      const element = host.current!;
      const made = await import("./engine").then(({ createMap }) => createMap(element, start))
        .catch(() => import("./canvas").then(({ createCanvasMap }) => createCanvasMap(element, start)));
      if (gone) { made.end(); return; }
      engine.current = made;
      if (spin) made.spin();
      onReady?.(made);
    })().catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; engine.current?.end(); engine.current = null; };
    // The map is made once; what changes later goes through set() below.
  }, []);
  useEffect(() => { engine.current?.set({ globe: options.globe, colour: options.colour, selected: options.selected, trips: options.trips }); },
    [options.globe, options.colour, options.selected, options.trips, options.dots]);
  return (
    <div className={`map ${className}`} ref={host}>
      {failed && <p className="map-none">This computer can’t draw the map. The same numbers are in the list.</p>}
      {tip && <div className="tip" style={{ left: tip.x, top: tip.y }}><b>{tip.name}</b> {tip.label}{unit && ` ${unit}`}</div>}
    </div>
  );
}
