import { MAP_COLOURS as C, type Box, type Dot, type MapEngine, type MapOptions, type Place } from "./types";
import { arc } from "./sphere";

// The same map without WebGL, for a computer that can't draw the other one:
// land, circles, names and trips, as a globe or flat. No streets.
const RAD = Math.PI / 180;

export async function createCanvasMap(host: HTMLElement, first: MapOptions): Promise<MapEngine> {
  const land = (await import("./land.json")).default as unknown as Place[][][];
  const canvas = document.createElement("canvas"), ink = canvas.getContext("2d");
  if (!ink) throw new Error("No canvas");
  canvas.className = "map-over";
  canvas.style.pointerEvents = "auto";
  canvas.tabIndex = first.fixed ? -1 : 0;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", first.label);
  host.append(canvas);
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let options = first, centre: Place = [-6, 48], scale = 1, width = 1, height = 1, frame = 0, live = true, spinning = false, started = false, flight = 0;
  let drawn: (Dot & { r: number; x: number; y: number; hidden: boolean })[] = [], hovered: string | null = null, rings: { at: Place; since: number }[] = [];
  const pad = () => ({ left: 0, right: 0, top: 0, bottom: 0, ...options.inset });
  const middle = () => { const p = pad(); return [(width + p.left - p.right) / 2, (height + p.top - p.bottom) / 2]; };
  // scale is pixels to a radian; the zoom levels are the other map's.
  const zoom = () => Math.log2((scale * 2 * Math.PI) / 512);
  const level = () => (zoom() < 3.1 ? "country" : zoom() > 7.7 ? "district" : "town");
  const north = (lat: number) => Math.log(Math.tan(Math.PI / 4 + Math.max(-85, Math.min(85, lat)) * RAD / 2));
  function place([lon, lat]: Place, lift = 0): { x: number; y: number; hidden: boolean } {
    const [cx, cy] = middle();
    if (!options.globe) return { x: cx + ((lon - centre[0]) * RAD) * scale, y: cy - (north(lat) - north(centre[1])) * scale - lift * scale * 0.35, hidden: false };
    const a = (lon - centre[0]) * RAD, b = lat * RAD, c = centre[1] * RAD, up = 1 + lift;
    const x = Math.cos(b) * Math.sin(a), y = Math.cos(c) * Math.sin(b) - Math.sin(c) * Math.cos(b) * Math.cos(a), z = Math.sin(c) * Math.sin(b) + Math.cos(c) * Math.cos(b) * Math.cos(a);
    return { x: cx + x * scale * up, y: cy - y * scale * up, hidden: z < 0 && Math.hypot(x, y) * up < 1 };
  }
  function draw(now = performance.now()) {
    frame = 0;
    if (!live || !ink) return;
    const [cx, cy] = middle();
    ink.clearRect(0, 0, width, height);
    ink.fillStyle = C.sea;
    if (options.globe) { ink.beginPath(); ink.arc(cx, cy, scale, 0, 7); ink.fill(); } else ink.fillRect(0, 0, width, height);
    ink.beginPath();
    for (const shape of land) for (const ring of shape) {
      const points = ring.map((at) => place(at));
      if (options.globe && points.every((p) => p.hidden)) continue;
      points.forEach((p, index) => {
        let { x, y } = p;
        if (p.hidden) { const far = Math.hypot(x - cx, y - cy) || 1; x = cx + ((x - cx) / far) * scale; y = cy + ((y - cy) / far) * scale; }
        if (index) ink.lineTo(x, y); else ink.moveTo(x, y);
      });
      ink.closePath();
    }
    ink.fillStyle = C.land; ink.fill("evenodd");
    ink.strokeStyle = C.coast; ink.lineWidth = 0.8; ink.stroke();
    if (options.globe) {
      const light = ink.createRadialGradient(cx - scale * 0.35, cy - scale * 0.42, scale * 0.2, cx, cy, scale);
      light.addColorStop(0, "rgba(255,255,248,.3)"); light.addColorStop(0.55, "rgba(255,255,248,0)"); light.addColorStop(1, "rgba(45,82,66,.26)");
      ink.fillStyle = light; ink.beginPath(); ink.arc(cx, cy, scale, 0, 7); ink.fill();
    }
    (options.trips ?? []).forEach((trip, index) => {
      const points = arc(trip.from, trip.to).map(({ at, lift }) => place(at, lift));
      ink.beginPath();
      let last: { x: number } | null = null;
      for (const p of points) { if (p.hidden) { last = null; continue; } if (last && Math.abs(last.x - p.x) < width * 0.6) ink.lineTo(p.x, p.y); else ink.moveTo(p.x, p.y); last = p; }
      ink.strokeStyle = trip.id === options.selected ? "#1f4d37" : "#c0803ad0"; ink.lineWidth = trip.id === options.selected ? 2.8 : 1 + trip.weight * 1.6; ink.stroke();
      if (still) return;
      const p = points[Math.floor(((now / 2600 + index * 0.37) % 1) * (points.length - 1))];
      if (!p.hidden) { ink.fillStyle = "#8a5414"; ink.beginPath(); ink.arc(p.x, p.y, 2.7, 0, 7); ink.fill(); }
    });
    const dots = options.dots(level()), most = Math.max(1, ...dots.map((dot) => dot.value)), big = Math.min(options.biggest ?? 34, Math.max(20, width * 0.07));
    drawn = dots.map((dot) => ({ ...dot, ...place(dot.at), r: Math.max(3.5, Math.sqrt(dot.value / most) * big) })).sort((a, b) => b.r - a.r);
    for (const dot of drawn) {
      if (dot.hidden) continue;
      const on = dot.id === options.selected || dot.id === hovered;
      ink.globalAlpha = on ? 0.92 : 0.74; ink.fillStyle = dot.colour ?? (on ? "#1f4d37" : options.colour);
      ink.beginPath(); ink.arc(dot.x, dot.y, dot.r, 0, 7); ink.fill();
      ink.globalAlpha = 1; ink.strokeStyle = "#fff"; ink.lineWidth = on ? 2.6 : 1.5; ink.stroke();
    }
    if (!options.bare) {
      ink.font = "500 12.5px Inter, sans-serif"; ink.textBaseline = "middle"; ink.lineJoin = "round";
      const taken: Box[] = [];
      for (const dot of drawn) {
        if (dot.hidden) continue;
        const text = `${dot.name}  ${dot.label}`, wide = ink.measureText(text).width, x = dot.x + dot.r + 5, spot: Box = [x - 3, dot.y - 9, x + wide + 3, dot.y + 9];
        if (taken.some((t) => spot[0] < t[2] && spot[2] > t[0] && spot[1] < t[3] && spot[3] > t[1])) continue;
        taken.push(spot);
        ink.strokeStyle = "#f4f5ea"; ink.lineWidth = 3.4; ink.strokeText(text, x, dot.y); ink.fillStyle = "#14243b"; ink.fillText(text, x, dot.y);
      }
    }
    rings = rings.filter((ring) => now - ring.since < 1900);
    for (const ring of rings) {
      const p = place(ring.at), done = (now - ring.since) / 1900;
      if (p.hidden) continue;
      ink.strokeStyle = `rgba(31,77,55,${0.75 * (1 - done)})`; ink.lineWidth = 2; ink.beginPath(); ink.arc(p.x, p.y, 6 + done * 34, 0, 7); ink.stroke();
    }
    if (rings.length || (!still && options.trips?.length)) ask();
  }
  function ask() { if (!frame && live) frame = requestAnimationFrame(draw); }
  function move(next: Place, size: number) { centre = [((next[0] + 540) % 360) - 180, Math.max(-80, Math.min(80, next[1]))]; scale = Math.max(60, Math.min(1.5e6, size)); ask(); }
  function fly(next: Place, size: number, now?: boolean) {
    cancelAnimationFrame(flight);
    const from = centre, was = scale, begun = performance.now();
    if (now || still) { move(next, size); options.onMove?.(level()); return; }
    const step = (at: number) => {
      const t = Math.min(1, (at - begun) / 1100), e = 1 - (1 - t) ** 3;
      move([from[0] + (next[0] - from[0]) * e, from[1] + (next[1] - from[1]) * e], was * (size / was) ** e);
      if (t < 1 && live) flight = requestAnimationFrame(step); else options.onMove?.(level());
    };
    flight = requestAnimationFrame(step);
  }
  const under = (x: number, y: number) => drawn.filter((dot) => !dot.hidden && Math.hypot(dot.x - x, dot.y - y) < Math.max(dot.r + 3, 13)).sort((a, b) => a.r - b.r)[0] ?? null;
  let held: { x: number; y: number; moved: boolean } | null = null;
  canvas.addEventListener("pointerdown", (event) => { spinning = false; held = { x: event.offsetX, y: event.offsetY, moved: false }; if (!options.fixed || options.turns) canvas.setPointerCapture(event.pointerId); });
  canvas.addEventListener("pointermove", (event) => {
    if (held && (!options.fixed || options.turns)) {
      const dx = event.offsetX - held.x, dy = event.offsetY - held.y;
      if (!held.moved && Math.hypot(dx, dy) < 4) return;
      held = { x: event.offsetX, y: event.offsetY, moved: true };
      move([centre[0] - dx / scale / RAD / Math.max(0.3, options.globe ? Math.cos(centre[1] * RAD) : 1), centre[1] + dy / scale / RAD * (options.globe ? 1 : Math.cos(centre[1] * RAD))], scale);
      return;
    }
    const dot = under(event.offsetX, event.offsetY);
    if ((dot?.id ?? null) !== hovered) { hovered = dot?.id ?? null; canvas.style.cursor = dot ? "pointer" : "grab"; ask(); }
    options.onHover?.(dot, event.clientX, event.clientY);
  });
  canvas.addEventListener("pointerup", (event) => { const dot = held?.moved ? null : under(event.offsetX, event.offsetY); if (held?.moved) options.onMove?.(level()); held = null; if (dot) options.onPick?.(dot); });
  canvas.addEventListener("pointerleave", () => { hovered = null; options.onHover?.(null, 0, 0); ask(); });
  canvas.addEventListener("wheel", (event) => { if (options.fixed) return; event.preventDefault(); spinning = false; move(centre, scale * Math.exp(-event.deltaY / 400)); }, { passive: false });
  canvas.addEventListener("keydown", (event) => {
    const by = 0.15 / RAD / Math.max(1, scale / 300), turn: Record<string, Place> = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, by], ArrowDown: [0, -by] };
    if (turn[event.key]) { event.preventDefault(); move([centre[0] + turn[event.key][0], centre[1] + turn[event.key][1]], scale); }
    if (event.key === "+" || event.key === "=") engine.zoom(0.6);
    if (event.key === "-") engine.zoom(-0.6);
  });
  const engine: MapEngine = {
    level,
    go(box, now) {
      spinning = false;
      const p = pad(), w = width - p.left - p.right, h = height - p.top - p.bottom;
      if (box[2] - box[0] > 200) { fly([-14, 36], options.globe ? Math.min(w, h) / 2 * 0.93 : Math.min(w / 6.2, h / 4), now); return; }
      const lat = (box[1] + box[3]) / 2, across = (box[2] - box[0]) * RAD * (options.globe ? Math.cos(lat * RAD) : 1), tall = options.globe ? (box[3] - box[1]) * RAD : north(box[3]) - north(box[1]);
      fly([(box[0] + box[2]) / 2, lat], Math.min(w / across, h / tall) * 0.92, now);
    },
    zoom(by) { spinning = false; fly(centre, scale * 2 ** by); },
    set(change) { options = { ...options, ...change }; ask(); },
    ring(at) { if (!still) { rings.push({ at, since: performance.now() }); ask(); } },
    spin() { if (still) return; spinning = true; const turn = () => { if (!spinning || !live) return; if (!document.hidden) move([centre[0] + 0.06, centre[1]], scale); requestAnimationFrame(turn); }; requestAnimationFrame(turn); },
    end() { live = false; cancelAnimationFrame(frame); cancelAnimationFrame(flight); watch.disconnect(); canvas.remove(); },
  };
  const watch = new ResizeObserver(() => {
    const size = host.getBoundingClientRect(), density = Math.min(devicePixelRatio || 1, 2);
    if (!size.width || !size.height) return;
    width = size.width; height = size.height; canvas.width = width * density; canvas.height = height * density;
    ink.setTransform(density, 0, 0, density, 0, 0);
    if (!started || options.fixed) engine.go(options.start, true);
    started = true;
    ask();
  });
  watch.observe(host);
  return engine;
}
