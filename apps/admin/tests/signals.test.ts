import { describe, expect, it } from "vitest";
import { ahead, findSignals, median, settledWeeks, unusual } from "../src/data/signals";
import { answer, emptyOverview, sampleYear } from "../src/data/sample";
import districts from "../src/map/districts.json";
import towns from "../src/map/towns.json";
import migration from "../../../infra/neon/migrations/0062_admin.sql?raw";
import { apart, arc } from "../src/map/sphere";
import type { LocalArea, Overview, Watch, WatchWeek } from "../src/data/types";

const week = (index: number, change: Partial<WatchWeek> = {}): WatchWeek => ({ start: new Date(Date.UTC(2026, 5, 1 + index * 7)).toISOString().slice(0, 10), started: 100, billed: 60, used: 500, invited: 300, accepted: 210, settleDays: 5, chased: 20, bounced: 3, errors: 5, ...change });
const watch = (change: Partial<Watch> = {}, last: Partial<WatchWeek> = {}): Watch => ({ weeks: Array.from({ length: 26 }, (_, index) => week(index, index === 25 ? last : {})), habits: [], kept: [], quiet: { communes: 0, paying: 0, towns: [] }, carry: { communes: 0, oneCarries: 0 }, hours: [], ...change });
// Long enough after the last week that everybody in it has had their chance.
const overview = (change: Partial<Overview> = {}): Overview => ({ ...emptyOverview(), today: "2026-12-20", ...change });
const town = (name: string, line: number[], homes = 0) => ({ town: name, country: "United Kingdom", communes: line.reduce((a, b) => a + b, 0), people: 0, homes, before: 0, weeks: line });
const ids = (o: Overview, w: Watch, l: LocalArea[] = []) => findSignals(o, w, l).map((signal) => signal.id);

describe("early signals", () => {
  it("says nothing when every week is like the last", () => {
    expect(findSignals(overview({ towns: [town("Leeds", Array(53).fill(8), 3)] }), watch())).toEqual([]);
  });
  it("holds a town to its own normal, not another's", () => {
    const quiet = Array(53).fill(1), busy = Array(53).fill(40);
    quiet[51] = 7; busy[51] = 46;
    expect(ids(overview({ towns: [town("Truro", quiet), town("London", busy, 9)] }), watch())).toEqual(["up-Truro"]);
  });
  it("leaves out the week that isn't over", () => {
    const line = Array(53).fill(10); line[52] = 0;
    expect(ids(overview({ towns: [town("Leeds", line, 1)] }), watch())).toEqual([]);
  });
  it("sees a town cooling, but not from two to none", () => {
    const line = Array(53).fill(20), tiny = Array(53).fill(2); line[51] = 6; tiny[51] = 0;
    expect(ids(overview({ towns: [town("Glasgow", line, 1), town("Hull", tiny, 1)] }), watch())).toEqual(["down-Glasgow"]);
  });
  it("sees a step people have stopped taking, and not in a week too small to tell", () => {
    expect(ids(overview(), watch({}, { billed: 40 }))).toEqual(["first-bill"]);
    expect(ids(overview(), watch({}, { started: 10, billed: 2 }))).toEqual([]);
    expect(ids(overview(), watch({}, { accepted: 150 }))).toEqual(["invites"]);
  });
  it("waits until everybody has had the time a step takes", () => {
    const weeks = watch({}, { accepted: 10 }).weeks, last = weeks[25].start;
    const soon = new Date(Date.parse(last) + 9 * 86_400_000).toISOString().slice(0, 10);
    expect(settledWeeks(weeks, soon, 7)).toHaveLength(25);
    expect(ids(overview({ today: soon }), watch({}, { accepted: 10 }))).toEqual([]);
  });
  it("sees slower settling, quiet communes, one person carrying, and what goes with staying", () => {
    const found = findSignals(overview(), watch({ quiet: { communes: 12, paying: 1, towns: [] }, carry: { communes: 100, oneCarries: 30 }, habits: [{ habit: "bill", with: 100, withStayed: 80, without: 100, withoutStayed: 40 }, { habit: "note", with: 100, withStayed: 55, without: 100, withoutStayed: 50 }] }, { settleDays: 7 }));
    expect(found.map((signal) => signal.id)).toEqual(["settling", "quiet", "habit", "carry"]);
    expect(found[1].why).toContain("1 is paying");
    expect(found[2].title).toBe("Communes that add a bill within three days stay");
  });
  it("offers an area for Local once, until somebody decides about it", () => {
    const area: LocalArea = { district: "LS6", town: "Leeds", communes: 60, people: 200, active: 40, state: null, note: null };
    expect(ids(overview(), watch(), [area])).toEqual(["local"]);
    expect(ids(overview(), watch(), [{ ...area, state: "paused" }, { ...area, active: 10 }])).toEqual([]);
  });
  it("looks ahead only with eight weeks to go on", () => {
    const weeks = Array.from({ length: 53 }, (_, index) => ({ start: "", communes: index > 43 ? [10, 12, 8, 11, 9, 10, 10, 30, 3][index - 44] : 0, people: 0, left: 0 }));
    expect(ahead(overview({ communes: 100, weeks }), 10)).toEqual({ low: 190, likely: 200, high: 220 });
    expect(ahead(overview(), 10)).toBeNull();
  });
  it("counts in medians", () => {
    expect([median([]), median([3, 1, 2]), median([4, 1, 2, 3])]).toEqual([0, 2, 2.5]);
    expect(unusual([4, 4, 4, 4, 4, 4, 4, 4, 10])).toEqual({ now: 10, normal: 4, steps: 3 });
  });
});

describe("the sample", () => {
  it("adds up, and has something to notice", async () => {
    const [o, w, l] = await Promise.all([answer("admin_overview", {}), answer("admin_watch", {}), answer("admin_local", {})]) as [Overview, Watch, LocalArea[]];
    expect(o.communes).toBe(o.weeks.reduce((sum, item) => sum + item.communes, 0));
    for (const item of o.towns) expect(item.communes).toBe(item.weeks.reduce((a, b) => a + b, 0));
    expect(o.towns.every((item) => item.communes >= 5) && o.districts.every((item) => item.communes >= 5)).toBe(true);
    const found = ids(o, w, l);
    for (const id of ["up-Leeds", "down-Glasgow", "first-bill", "settling", "quiet", "habit", "local", "trips", "landlords", "carry"]) expect(found).toContain(id);
  });
  it("has nothing to say on day one", async () => {
    sampleYear(false);
    expect(ids(await answer("admin_overview", {}) as Overview, await answer("admin_watch", {}) as Watch, [])).toEqual([]);
    sampleYear(true);
  });
});

describe("places", () => {
  it("puts every town the database can name on the map, and nothing else", () => {
    const named = [...migration.matchAll(/'((?:AB|Dublin):[^']+)'/g)].flatMap((match: RegExpMatchArray) => match[1].split(",").map((pair: string) => (pair.split(":")[1] in towns ? pair.split(":")[1] : pair.split(":")[0])));
    expect([...new Set(named)].sort()).toEqual(Object.keys(towns).sort());
  });
  it("keeps every place on the right side of the world", () => {
    for (const [lat, lon] of Object.values(districts as unknown as Record<string, number[]>)) expect(lat > 49.8 && lat < 60.9 && lon > -8.7 && lon < 1.9).toBe(true);
  });
  it("draws a trip from one end to the other, lifted in the middle", () => {
    const points = arc([-0.13, 51.5], [139.65, 35.68]);
    expect(apart(points[0].at, [-0.13, 51.5])).toBeLessThan(0.001);
    expect(apart(points[points.length - 1].at, [139.65, 35.68])).toBeLessThan(0.001);
    expect(points[23].lift).toBeGreaterThan(points[2].lift);
  });
});
