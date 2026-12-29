import * as ml from "maplibre-gl";
import workerUrl from "virtual:map-worker";
import offline from "virtual:map-tiles";
import interUrl from "../../../web/src/styles/fonts/inter-latin.woff2";
import { apart, arc } from "./sphere";
import { MAP_COLOURS as C, WORLD, type Dot, type MapEngine, type MapOptions, type Place } from "./types";

// The map: MapLibre (BSD) in Commune's colours, as a globe or flat. Land is
// Natural Earth's. Streets, water and names are OpenStreetMap's, as tiles from
// OpenFreeMap (free, no key); a request for one says which square of the world
// is on screen and nothing else. When a square can't be had the land still shows.

ml.setWorkerUrl(workerUrl);
const TILES = "https://tiles.openfreemap.org/planet";
let tileUrl: Promise<string> | undefined;

const bytes = (base64: string) => Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
// One square of land put under every tile, because the tiles only draw the sea and its coast is finer than ours.
const GROUND = bytes("GiV4AgoGZ3JvdW5kKIAgEhYSABgDIhAJnwGfARrAQgAAwEK/QgAP");
const onGround = (tile: Uint8Array) => {
  const both = new Uint8Array(tile.length + GROUND.length);
  both.set(GROUND);
  both.set(tile, GROUND.length);
  return both.buffer;
};
const unzip = async (zipped: Uint8Array<ArrayBuffer>) => new Uint8Array(await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());

ml.addProtocol("commune", async (request, abort) => {
  const key = request.url.slice("commune://".length);
  if (offline[key]) return { data: onGround(await unzip(bytes(offline[key]))) };
  if (!navigator.onLine) throw new Error("offline");
  tileUrl ??= fetch(TILES, { referrerPolicy: "no-referrer" }).then((answer) => answer.json()).then((found: { tiles: string[] }) => found.tiles[0]);
  tileUrl.catch(() => { tileUrl = undefined; });
  const [z, x, y] = key.split("/");
  const answer = await fetch((await tileUrl).replace("{z}", z).replace("{x}", x).replace("{y}", y), { signal: abort.signal, referrerPolicy: "no-referrer" });
  if (!answer.ok) throw new Error(`tile ${answer.status}`);
  return { data: onGround(new Uint8Array(await answer.arrayBuffer())) };
});

type Filter = ml.FilterSpecification;
type Layer = ml.LayerSpecification;
const ofClass = (...names: string[]) => ["match", ["get", "class"], names, true, false] as unknown as Filter;
const grows = (...stops: number[]) => ["interpolate", ["exponential", 1.5], ["zoom"], ...stops] as unknown as number;
const label = ["coalesce", ["get", "name:en"], ["get", "name"]];
const road = (id: string, filter: Filter, colour: string, width: number, minzoom: number, dash?: number[]): Layer => ({
  id, type: "line", source: "streets", "source-layer": "transportation", minzoom, filter,
  layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": colour, "line-width": width, ...(dash ? { "line-dasharray": dash } : {}) },
});
const placeName = (id: string, filter: Filter, size: unknown, minzoom: number, maxzoom: number): Layer => ({
  id, type: "symbol", source: "streets", "source-layer": "place", minzoom, maxzoom, filter,
  layout: { "text-field": label as never, "text-font": ["Inter"], "text-size": size as number, "text-max-width": 7, "text-padding": 6, "symbol-sort-key": ["coalesce", ["get", "rank"], 20] },
  paint: { "text-color": C.name, "text-halo-color": "#eef2e4", "text-halo-width": 1.4 },
});
type Shape = { type: "Feature"; properties: Record<string, unknown>; geometry: { type: "Point"; coordinates: Place } | { type: "Polygon"; coordinates: number[][][] } };
const collection = (features: Shape[]) => ({ type: "FeatureCollection" as const, features });

// Towards the right edge of the globe a name goes on the inside, where no panel covers it.
const names = (id: string, east: boolean): Layer => ({
  id, type: "symbol", source: "dots", filter: ["all", ["has", "name"], [east ? "==" : "!=", ["get", "east"], true]], layout: {
    "text-field": ["format", ["get", "name"], { "text-color": "#14243b" }, "  ", {}, ["get", "label"], { "text-color": "#50605b" }], "text-font": ["Inter"], "text-size": 12.5,
    "text-variable-anchor": east ? ["right", "left", "bottom", "top"] : ["left", "right", "bottom", "top", "bottom-left", "top-left", "bottom-right", "top-right"], "text-radial-offset": ["get", "offset"], "text-justify": "auto", "text-max-width": 30, "symbol-sort-key": ["get", "order"], "text-padding": 3,
  }, paint: { "text-halo-color": "#f4f5ea", "text-halo-width": 1.8 },
});

const style = (land: number[][][][]): ml.StyleSpecification => ({
  version: 8,
  projection: { type: "globe" },
  "font-faces": { Inter: interUrl },
  sources: {
    land: { type: "geojson", tolerance: 0.3, data: collection(land.map((coordinates) => ({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates } }))) },
    streets: { type: "vector", tiles: ["commune://{z}/{x}/{y}"], minzoom: 5, maxzoom: 12 },
    dots: { type: "geojson", data: collection([]) },
  },
  layers: [
    { id: "sea", type: "background", paint: { "background-color": C.sea } },
    { id: "land", type: "fill", source: "land", paint: { "fill-color": C.land } },
    { id: "coast", type: "line", source: "land", maxzoom: 6, paint: { "line-color": C.coast, "line-width": 0.8 } },
    { id: "ground", type: "fill", source: "streets", "source-layer": "ground", minzoom: 6, paint: { "fill-color": C.land, "fill-antialias": false } },
    { id: "park", type: "fill", source: "streets", "source-layer": "park", minzoom: 6, paint: { "fill-color": C.park, "fill-opacity": 0.65 } },
    { id: "water", type: "fill", source: "streets", "source-layer": "water", minzoom: 6, paint: { "fill-color": C.sea } },
    { id: "river", type: "line", source: "streets", "source-layer": "waterway", minzoom: 8, paint: { "line-color": "#c8d8d5", "line-width": grows(8, 0.6, 13, 2.4) } },
    { id: "border", type: "line", source: "streets", "source-layer": "boundary", minzoom: 6, filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]], paint: { "line-color": "#a3b392", "line-width": 1, "line-dasharray": [3, 2] } },
    road("minor", ofClass("minor"), C.road, grows(11.5, 0.4, 14, 3.2), 11.5),
    road("tertiary", ofClass("tertiary"), C.road, grows(10, 0.4, 14, 4.6), 10),
    road("secondary", ofClass("secondary"), C.road, grows(8.5, 0.4, 14, 6), 8.5),
    road("primary", ofClass("primary"), C.road, grows(7, 0.4, 14, 7.5), 7),
    road("rail", ofClass("rail"), "#aab39c", grows(9, 0.5, 14, 1.4), 9, [3, 2]),
    road("motorway-edge", ofClass("motorway", "trunk"), "#c9bd98", grows(5, 0.9, 10, 3.6, 14, 11), 6),
    road("motorway", ofClass("motorway", "trunk"), "#ecd9ae", grows(5, 0.5, 10, 2.4, 14, 9), 6),
    placeName("suburbs", ofClass("suburb"), 11, 10.5, 24),
    placeName("towns", ofClass("town", "village"), ["match", ["get", "class"], "town", 12, 10.5], 7.4, 24),
    placeName("cities", ofClass("city"), 12.5, 6, 12),
    { id: "dots", type: "circle", source: "dots", layout: { "circle-sort-key": ["-", 0, ["get", "r"]] }, paint: { "circle-radius": ["get", "r"], "circle-color": ["get", "colour"], "circle-opacity": ["get", "opacity"], "circle-stroke-color": "#fff", "circle-stroke-width": ["get", "ring"] } },
    names("labels", false),
    names("labels-east", true),
    // Every circle but the smallest holds its ground, so that no name is written across one. Last here is placed first.
    { id: "solid", type: "symbol", source: "dots", filter: [">", ["get", "r"], 7], layout: { "icon-image": "blank", "icon-size": ["*", 0.1, ["get", "r"]], "icon-allow-overlap": true, "icon-ignore-placement": false, "icon-padding": 0 } },
  ],
});

const RAD = Math.PI / 180;

export async function createMap(host: HTMLElement, first: MapOptions): Promise<MapEngine> {
  const land = (await import("./land.json")).default as number[][][][];
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const box = document.createElement("div"), over = document.createElement("canvas");
  box.className = "map-gl";
  over.className = "map-over";
  host.append(box, over);
  const ink = over.getContext("2d")!;
  let map: ml.Map;
  try {
    map = new ml.Map({ container: box, style: style(land), center: [-6, 48], zoom: 1.4, minZoom: -0.5, maxZoom: 14.2, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, fadeDuration: still ? 0 : 160 });
    await new Promise<void>((ready, failed) => { map.once("style.load", () => ready()); setTimeout(() => failed(new Error("The map took too long")), 8000); });
  } catch (error) {
    box.remove();
    over.remove();
    throw error;
  }
  map.addImage("blank", { width: 14, height: 14, data: new Uint8Array(14 * 14 * 4) });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.getCanvas().setAttribute("aria-label", first.label);

  let options = first, globe = first.globe, hovered: string | null = null, live = true, frame = 0, spinning = false;
  let width = 1, height = 1, density = 1, started = false, levelNow = "";
  let drawn: (Dot & { r: number; x: number; y: number; hidden: boolean })[] = [];
  let rings: { at: Place; since: number }[] = [];
  const inset = () => ({ left: 0, right: 0, top: 0, bottom: 0, ...options.inset });
  const radius = () => 512 * 2 ** map.getZoom() / (2 * Math.PI) / Math.cos(map.getCenter().lat * RAD);
  const round = () => globe && map.getZoom() < 11;
  const centre = (): Place => [map.getCenter().lng, map.getCenter().lat];
  const horizon = () => { const r = radius(); return Math.acos(r / (r + 1.5 * height)); };
  const behind = (at: Place) => round() && apart(at, centre()) > horizon() - 0.01;
  const level = () => (map.getZoom() < 3.1 ? "country" : map.getZoom() > 7.7 ? "district" : "town");

  function paintDots() {
    levelNow = level();
    const dots = options.dots(level()), most = Math.max(1, ...dots.map((dot) => dot.value)), big = Math.min(options.biggest ?? 34, Math.max(20, width * 0.07)) * (levelNow === "country" ? 0.75 : 1);
    drawn = dots.map((dot) => ({ ...dot, r: Math.max(3.5, Math.sqrt(dot.value / most) * big), x: 0, y: 0, hidden: false }));
    map.getSource<ml.GeoJSONSource>("dots")!.setData(collection(drawn.map((dot) => {
      const on = dot.id === options.selected || dot.id === hovered;
      return { type: "Feature", geometry: { type: "Point", coordinates: dot.at }, properties: { r: dot.r, colour: dot.colour ?? (on ? "#1f4d37" : options.colour), opacity: on ? 0.92 : 0.74, ring: on ? 2.6 : 1.5, offset: dot.r / 12.5 + 0.5, order: -dot.value, east: levelNow === "country" && dot.at[0] > 40, ...(options.bare ? {} : { name: dot.name, label: dot.label }) } };
    })));
    // A place with a circle has its name there already.
    const named = ["!", ["in", label, ["literal", [...new Set(drawn.map((dot) => dot.name)), ""]]]];
    map.setFilter("cities", ["all", ofClass("city"), named] as unknown as Filter);
    map.setFilter("towns", ["all", ofClass("town", "village"), named] as unknown as Filter);
  }

  // Above the map: the light on the globe, trips as lifted arcs, and a ring where something just happened.
  function paintOver(now = performance.now()) {
    frame = 0;
    if (!live) return;
    for (const dot of drawn) { const p = map.project(dot.at); dot.x = p.x; dot.y = p.y; dot.hidden = behind(dot.at); }
    ink.setTransform(density, 0, 0, density, 0, 0);
    ink.clearRect(0, 0, width, height);
    const pad = inset(), cx = (width + pad.left - pad.right) / 2, cy = (height + pad.top - pad.bottom) / 2, ground = radius(), eye = 1.5 * height, ball = round();
    const r = ball ? eye * Math.tan(Math.asin(Math.min(0.999, ground / (ground + eye)))) : 0;
    const strength = Math.min(1, Math.max(0, 1.7 - (r / width) * 1.4));
    if (ball && strength > 0) {
      let light = ink.createRadialGradient(cx - r * 0.35, cy - r * 0.42, r * 0.2, cx, cy, r);
      light.addColorStop(0, `rgba(255,255,248,${0.3 * strength})`);
      light.addColorStop(0.55, "rgba(255,255,248,0)");
      light.addColorStop(0.86, `rgba(45,82,66,${0.07 * strength})`);
      light.addColorStop(1, `rgba(45,82,66,${0.26 * strength})`);
      ink.fillStyle = light;
      ink.beginPath(); ink.arc(cx, cy, r, 0, 7); ink.fill();
      light = ink.createRadialGradient(cx, cy, r, cx, cy, r * 1.13);
      light.addColorStop(0, `rgba(120,156,134,${0.3 * strength})`);
      light.addColorStop(1, "rgba(120,156,134,0)");
      ink.fillStyle = light;
      ink.beginPath(); ink.arc(cx, cy, r * 1.13, 0, 2 * Math.PI); ink.moveTo(cx + r, cy); ink.arc(cx, cy, r, 2 * Math.PI, 0, true); ink.fill();
    }
    let moving = false;
    (options.trips ?? []).forEach((trip, index) => {
      const points = arc(trip.from, trip.to).map(({ at, lift }) => {
        const p = map.project(at);
        if (!ball) return { x: p.x, y: p.y - lift * ground * 0.35, hidden: false };
        const x = cx + (p.x - cx) * (1 + lift), y = cy + (p.y - cy) * (1 + lift);
        return { x, y, hidden: apart(at, centre()) > horizon() && Math.hypot(x - cx, y - cy) < r };
      });
      const on = trip.id === options.selected;
      ink.lineWidth = on ? 2.8 : 1 + Math.min(1.6, trip.weight);
      ink.strokeStyle = on ? "#1f4d37" : "#c0803ad0";
      ink.lineCap = "round";
      ink.beginPath();
      let last: { x: number } | null = null;
      for (const point of points) {
        if (point.hidden) { last = null; continue; }
        // Across the edge of a flat map the line starts again on the other side.
        if (last && Math.abs(point.x - last.x) < width * 0.6) ink.lineTo(point.x, point.y); else ink.moveTo(point.x, point.y);
        last = point;
      }
      ink.stroke();
      if (still) return;
      const along = ((now / 2600 + index * 0.37) % 1) * (points.length - 1), step = Math.floor(along), a = points[step], b = points[step + 1] ?? a;
      if (!a.hidden && Math.abs(a.x - b.x) < width * 0.6) { ink.fillStyle = "#8a5414"; ink.beginPath(); ink.arc(a.x + (b.x - a.x) * (along - step), a.y + (b.y - a.y) * (along - step), 2.7, 0, 7); ink.fill(); }
      moving = true;
    });
    rings = rings.filter((ring) => now - ring.since < 1900);
    for (const ring of rings) {
      if (behind(ring.at)) continue;
      const p = map.project(ring.at), done = (now - ring.since) / 1900;
      ink.strokeStyle = `rgba(31,77,55,${0.75 * (1 - done)})`;
      ink.lineWidth = 2;
      ink.beginPath(); ink.arc(p.x, p.y, 6 + done * 34, 0, 7); ink.stroke();
    }
    if (rings.length || moving) ask();
  }
  function ask() { if (!frame && live && !document.hidden) frame = requestAnimationFrame(paintOver); }
  document.addEventListener("visibilitychange", ask);

  const under = (p: { x: number; y: number }) => drawn.filter((dot) => !dot.hidden).map((dot) => ({ dot, far: Math.hypot(dot.x - p.x, dot.y - p.y) }))
    .filter(({ dot, far }) => far < Math.max(dot.r + 3, 13)).sort((a, b) => (a.far - a.dot.r * 0.2) - (b.far - b.dot.r * 0.2))[0]?.dot ?? null;
  map.on("render", () => paintOver());
  map.on("zoom", () => { if (level() !== levelNow) paintDots(); });
  map.on("moveend", () => { if (live) options.onMove?.(level()); });
  map.on("error", () => { /* A square that can't be had leaves plain land. */ });
  map.on("mousemove", (event) => {
    const dot = under(event.point);
    if ((dot?.id ?? null) !== hovered) { hovered = dot?.id ?? null; map.getCanvas().style.cursor = dot ? "pointer" : ""; paintDots(); ask(); }
    options.onHover?.(dot, event.originalEvent.clientX, event.originalEvent.clientY);
  });
  map.on("mouseout", () => { if (hovered) { hovered = null; paintDots(); } options.onHover?.(null, 0, 0); });
  map.on("click", (event) => { const dot = under(event.point); if (dot) options.onPick?.(dot); });
  for (const touch of ["mousedown", "touchstart", "wheel"] as const) map.on(touch, () => { spinning = false; });

  const engine: MapEngine = {
    level,
    go(box4, now) {
      spinning = false;
      const quick = now || still, pad = inset();
      if (box4[2] - box4[0] > 200 && globe) {
        // The whole globe, filling the space the panels leave.
        const room = Math.min(height - pad.top - pad.bottom, width - pad.left - pad.right) / 2 * 0.93, eye = 1.5 * height, tilt = Math.sin(Math.atan(room / eye)), r = eye * tilt / (1 - tilt), middle: Place = [-14, 36];
        map.easeTo({ center: middle, zoom: Math.log2(2 * Math.PI * r * Math.cos(middle[1] * RAD) / 512), duration: quick ? 0 : 1500 });
        return;
      }
      const view = map.cameraForBounds([[box4[0], box4[1]], [box4[2], box4[3]]], { padding: 10 });
      if (!view) return;
      if (quick) map.jumpTo(view); else map.flyTo({ ...view, speed: 1.5, curve: 1.5, maxDuration: 2600 });
    },
    zoom(by) { spinning = false; map.zoomTo(map.getZoom() + by, { duration: still ? 0 : 280 }); },
    set(change) {
      options = { ...options, ...change };
      if (change.globe !== undefined && change.globe !== globe) { globe = change.globe; map.setProjection({ type: globe ? "globe" : "mercator" }); if (map.getZoom() < 3.1) engine.go(WORLD); }
      paintDots();
      ask();
    },
    ring(at) { if (live && !still) { rings.push({ at, since: performance.now() }); ask(); } },
    spin() {
      if (still) return;
      spinning = true;
      const turn = () => {
        if (!spinning || !live) return;
        if (!document.hidden && !map.isMoving()) map.jumpTo({ center: [map.getCenter().lng + 0.06, map.getCenter().lat] });
        requestAnimationFrame(turn);
      };
      requestAnimationFrame(turn);
    },
    end() {
      live = false;
      document.removeEventListener("visibilitychange", ask);
      watch.disconnect();
      map.remove();
      box.remove();
      over.remove();
    },
  };
  const watch = new ResizeObserver(() => {
    const size = host.getBoundingClientRect();
    if (!size.width || !size.height || !live) return;
    width = size.width; height = size.height; density = Math.min(devicePixelRatio || 1, 2);
    over.width = width * density; over.height = height * density;
    map.resize();
    map.setPadding(inset());
    if (!started || options.fixed) engine.go(options.start, true);
    started = true;
    paintDots();
    ask();
  });
  if (!globe) map.setProjection({ type: "mercator" });
  if (options.fixed) for (const handler of ["scrollZoom", "doubleClickZoom", "boxZoom", "keyboard", "touchZoomRotate", ...(options.turns ? [] : ["dragPan"])] as ("scrollZoom")[]) map[handler].disable();
  watch.observe(host);
  return engine;
}
