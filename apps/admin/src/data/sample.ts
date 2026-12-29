import districts from "../map/districts.json";
import townPlaces from "../map/towns.json";
import type { Board, Check, District, Found, Health, LocalArea, Me, Money, Overview, Person, Role, Switches, Team, Town, Watch, Work } from "./types";

// Made-up numbers for looking at the admin without a database, one year in and
// on day one. The towns and postcode districts are real; every count, name and
// landlord is invented. It answers the same functions the database does.

const DAY = 86_400_000;
const now = Date.now();
const iso = (days: number) => new Date(now - days * DAY).toISOString();
const monday = (() => { const date = new Date(now); date.setUTCHours(0, 0, 0, 0); date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7)); return date.getTime(); })();
const week = (back: number) => new Date(monday - back * 7 * DAY).toISOString().slice(0, 10);
let seed = 11;
const chance = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

// name, communes, the week it began, homes landlords let, country
const TOWNS: [string, number, number, number, string?][] = [
  ["London", 3120, 0, 540], ["Manchester", 1040, 3, 612], ["Leeds", 720, 2, 486], ["Birmingham", 690, 6, 214], ["Bristol", 640, 1, 310], ["Glasgow", 480, 8, 96], ["Edinburgh", 430, 7, 0],
  ["Liverpool", 410, 9, 170], ["Sheffield", 390, 5, 248], ["Nottingham", 370, 6, 236], ["Brighton", 350, 2, 0], ["Newcastle", 330, 10, 148], ["Cardiff", 290, 11, 80], ["Oxford", 170, 4, 0], ["Leicester", 160, 12, 0],
  ["Cambridge", 160, 5, 0], ["Southampton", 150, 13, 0], ["Belfast", 140, 16, 0], ["Coventry", 130, 14, 0], ["York", 120, 12, 0], ["Exeter", 120, 13, 0], ["Norwich", 110, 15, 0], ["Reading", 100, 14, 0], ["Bath", 90, 10, 0],
  ["Portsmouth", 90, 17, 0], ["Plymouth", 80, 20, 0], ["Aberdeen", 75, 19, 0], ["Swansea", 70, 21, 0], ["Durham", 70, 18, 0], ["Bournemouth", 70, 20, 0], ["Dundee", 60, 22, 0], ["Hull", 60, 23, 0], ["Canterbury", 50, 22, 0],
  ["Derby", 45, 24, 0], ["Lincoln", 45, 25, 0], ["Lancaster", 40, 24, 0], ["Milton Keynes", 40, 26, 0], ["Truro", 22, 28, 0], ["Inverness", 12, 31, 0], ["Dublin", 210, 18, 0, "Ireland"], ["Cork", 24, 30, 0, "Ireland"], ["New York", 95, 36, 0, "United States"],
  ["Lisbon", 45, 33, 0, "Portugal"], ["Berlin", 50, 34, 0, "Germany"], ["Amsterdam", 40, 34, 0, "Netherlands"], ["Barcelona", 40, 35, 0, "Spain"], ["Paris", 35, 36, 0, "France"], ["Los Angeles", 45, 38, 0, "United States"],
  ["Austin", 40, 39, 0, "United States"], ["Boston", 30, 40, 0, "United States"], ["Chicago", 30, 40, 0, "United States"], ["Toronto", 25, 40, 0, "Canada"], ["Melbourne", 35, 38, 0, "Australia"], ["Sydney", 30, 39, 0, "Australia"],
  ["Lagos", 25, 41, 0, "Nigeria"], ["Accra", 20, 42, 0, "Ghana"], ["Cape Town", 14, 42, 0, "South Africa"], ["Singapore", 12, 43, 0, "Singapore"], ["Dubai", 11, 44, 0, "United Arab Emirates"],
];
const curve = (at: number) => 1 / (1 + Math.exp(-(at - 34) / 8));
/** How many started in each of the last 53 weeks, adding up to about `total`. */
function starts(total: number, begun: number): number[] {
  const line = Array.from({ length: 53 }, (_, index) => (index < begun ? 0 : curve(index) * (1 - 0.35 * curve(index)))), sum = line.reduce((a, b) => a + b, 0);
  return line.map((value, index) => Math.max(0, Math.round((value / sum) * total * (0.86 + chance() * 0.28) * (index === 52 ? 0.3 : 1))));
}
const towns: Town[] = TOWNS.map(([town, total, begun, homes, country = "United Kingdom"]) => {
  const weeks = starts(total, begun);
  // What the early signals are there to notice.
  if (town === "Leeds") weeks[51] = Math.round(weeks[50] * 2.1);
  if (town === "Cardiff") weeks[51] = Math.round(weeks[50] * 2.6);
  if (town === "Glasgow") weeks[51] = Math.round(weeks[50] * 0.35);
  const communes = weeks.reduce((a, b) => a + b, 0);
  return { town, country, homes, weeks, communes, people: Math.round(communes * 3.84), before: 0 };
}).sort((a, b) => b.communes - a.communes);

const AREAS: Record<string, string> = { London: "E|EC|N|NW|SE|SW|W|WC", Manchester: "M", Leeds: "LS", Birmingham: "B", Bristol: "BS", Glasgow: "G", Edinburgh: "EH", Liverpool: "L", Sheffield: "S", Nottingham: "NG", Brighton: "BN", Newcastle: "NE", Cardiff: "CF" };
// Numbers from 50 up are mostly post office boxes, where nobody lives.
const areas: District[] = towns.flatMap((town) => {
  if (!AREAS[town.town]) return [];
  const [lat, lon] = (townPlaces as unknown as Record<string, number[]>)[town.town], wide = town.town === "London" ? 0.085 : 0.045;
  const found = Object.entries(districts as unknown as Record<string, number[]>).filter(([name]) => new RegExp(`^(${AREAS[town.town]})\\d+$`).test(name) && Number(/\d+$/.exec(name)) < 50 && name !== "CF30")
    .map(([district, at]) => ({ district, pull: Math.exp(-((Math.hypot((at[1] - lon) * 0.6, at[0] - lat) / wide) ** 2)) * (0.25 + chance() * 1.5) })).sort((a, b) => b.pull - a.pull).slice(0, town.town === "London" ? 80 : 24);
  const sum = found.reduce((total, area) => total + area.pull, 0);
  return found.map((area) => { const communes = Math.round((area.pull / sum) * town.communes); return { district: area.district, town: town.town, communes, people: Math.round(communes * 3.84) }; }).filter((area) => area.communes >= 5);
}).sort((a, b) => b.communes - a.communes);

const ROUTES: [string, string, number][] = [["London", "Lisbon", 34], ["Manchester", "Barcelona", 29], ["Leeds", "Krakow", 22], ["Brighton", "Berlin", 19], ["Bristol", "Marrakech", 17], ["Edinburgh", "Chamonix", 16], ["London", "Accra", 14], ["Melbourne", "Bali", 13], ["Glasgow", "Reykjavik", 12], ["New York", "Mexico City", 11], ["Dublin", "New York", 10], ["London", "Tokyo", 9], ["Birmingham", "Lagos", 8], ["London", "Cape Town", 7]];
const COUNTRY: Record<string, string> = { Lisbon: "Portugal", Barcelona: "Spain", Krakow: "Poland", Berlin: "Germany", Marrakech: "Morocco", Chamonix: "France", Accra: "Ghana", Bali: "Indonesia", Reykjavik: "Iceland", "Mexico City": "Mexico", "New York": "United States", Tokyo: "Japan", Lagos: "Nigeria", "Cape Town": "South Africa" };

const placed = towns.reduce((sum, town) => sum + town.communes, 0), noPlace = 1848, smallPlaces = 206, trips = 612, total = placed + noPlace + smallPlaces + trips;
const weekly = Array.from({ length: 53 }, (_, index) => Math.round(towns.reduce((sum, town) => sum + town.weeks[index], 0) * (total / placed)));
const overview: Overview = {
  today: new Date(now).toISOString().slice(0, 10), communes: weekly.reduce((a, b) => a + b, 0), people: Math.round(total * 3.42), kinds: { household: total - trips - 940, workspace: 940, trip: trips }, noPlace, smallPlaces,
  landlords: 218, homes: 3140, before: 0, weeks: weekly.map((communes, index) => ({ start: week(52 - index), communes, people: Math.round(communes * 3.6), left: Math.round(communes * 0.42) })), towns, districts: areas,
  trips: ROUTES.map(([, to, communes]) => ({ to, country: COUNTRY[to], communes })), routes: ROUTES.map(([from, to, communes]) => ({ from, to, communes })),
};

const watchWeeks = Array.from({ length: 26 }, (_, index) => {
  const started = weekly[26 + index], invited = Math.round(started * 3.1), wobble = () => 1 + (chance() - 0.5) * 0.06, last = index === 25;
  return {
    start: week(26 - index), started, billed: Math.round(started * (last || index === 24 ? 0.49 : 0.62) * wobble()), used: Math.round(weekly.slice(0, 27 + index).reduce((a, b) => a + b, 0) * 0.71 * wobble()), invited,
    accepted: Math.round(invited * 0.68 * wobble()), settleDays: Math.round((last ? 7.1 : index > 22 ? 5.6 : 4.8 + (chance() - 0.5) * 0.7) * 10) / 10, chased: Math.round(started * 0.9 * wobble()), bounced: Math.round(6 + chance() * 6), errors: Math.round(14 + chance() * 9),
  };
});
const watch: Watch = {
  weeks: watchWeeks,
  habits: [
    { habit: "bill", with: 6410, withStayed: 4936, without: 3980, withoutStayed: 1552 }, { habit: "chore", with: 3120, withStayed: 2402, without: 7270, withoutStayed: 4086 }, { habit: "note", with: 2240, withStayed: 1523, without: 8150, withoutStayed: 4965 },
    { habit: "people", with: 5890, withStayed: 4889, without: 4500, withoutStayed: 1599 }, { habit: "repeat", with: 1980, withStayed: 1703, without: 8410, withoutStayed: 4785 },
  ],
  kept: Array.from({ length: 7 }, (_, index) => {
    const month = new Date(Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() - 7 + index, 1)), started = [610, 790, 1010, 1240, 1420, 1510, 1580][index];
    return { month: month.toISOString().slice(0, 10), started, after: Array.from({ length: 6 }, (_, later) => (index + later < 6 ? Math.round(started * [0.72, 0.64, 0.59, 0.56, 0.54, 0.53][later] * (1 + (index - 3) * 0.018)) : null)) };
  }),
  quiet: { communes: 214, paying: 31, towns: [{ town: "Glasgow", communes: 38 }, { town: "London", communes: 34 }, { town: "Birmingham", communes: 17 }] },
  carry: { communes: 5230, oneCarries: 1412 },
  hours: Array.from({ length: 7 }, (_, day) => Array.from({ length: 24 }, (_, hour): [number, number, number] => {
    const evening = Math.exp(-(((hour - 20) / 2.6) ** 2)), noon = Math.exp(-(((hour - 12.5) / 2) ** 2)) * 0.45, payday = day === 4 ? 1.15 : 1;
    return [day + 1, hour, Math.round((evening * (day === 6 ? 1.5 : 1) + noon * (day > 4 ? 1.3 : 0.8) + 0.04) * 820 * payday * (0.92 + chance() * 0.16))];
  })).flat(),
};

const NAMES: Record<string, [string, Role]> = { ada: ["Augustus", "owner"], nadia: ["Nadia Cole", "support"], ife: ["Ife Balogun", "support"], tom: ["Tom Hale", "checks"], grace: ["Grace Lin", "money"], owen: ["Owen Price", "viewer"] };
type State = { team: Team["team"]; invites: Team["invites"]; log: Team["log"]; work: Work[]; checks: Check[]; switches: Switches; local: Record<string, { state: LocalArea["state"]; note: string }>; people: Person[] };
const job = (id: string, kind: Work["kind"], title: string, detail: string, state: Work["state"], holder: string | null, dueIn: number | null, more: Partial<Work> = {}): Work => ({
  id, kind, subject: null, title, detail, town: null, state, holder, dueAt: dueIn === null ? null : iso(-dueIn), createdAt: iso(1), doneAt: state === "done" ? iso(0.1) : null, version: 1, notes: [], ...more,
});
const check = (id: string, name: string, kind: Check["kind"], status: Check["status"], person: string, homes: number, homesOn: number, sent: number, more: Partial<Check> = {}): Check => ({
  id, name, kind, status, version: 1, companyNumber: null, redressScheme: null, redressNumber: null, documentId: null, person, email: `${person.split(" ")[0].toLowerCase()}@${name.split(" ")[0].toLowerCase().replace(".", "")}.example`, sentAt: iso(sent), decidedAt: status === "checking" ? null : iso(sent - 1), note: null, homes, homesOn, ...more,
});
const person = (id: string, name: string, plan: Person["plan"], communes: Person["communes"], more: Partial<Person> = {}): Person => ({ id, name, email: `${name.split(" ")[0].toLowerCase()}@example.com`, confirmed: true, phone: true, plan, refusedMail: null, communes, mail: [{ kind: "reminder", state: "sent", at: iso(2) }, { kind: "invitation", state: "sent", at: iso(9) }], ...more });

const fullYear = (): State => ({
  team: Object.entries(NAMES).map(([id, [name, role]], index) => ({ id, name, email: `${name.split(" ")[0].toLowerCase()}@commune.example`, role, addedAt: iso(300 - index * 40), seenAt: iso([0.001, 0.002, 0.004, 0.003, 0.005, 1][index]), holds: 0 })),
  invites: [{ id: "i1", email: "ravi@commune.example", role: "support", expiresAt: iso(-5) }],
  log: [
    { at: iso(0.05), by: "Tom Hale", action: "approved", subject: "Harbour Lets", detail: null }, { at: iso(0.1), by: "Nadia Cole", action: "opened_person", subject: "Priya Nair", detail: null },
    { at: iso(0.11), by: "Nadia Cole", action: "allowed_mail", subject: "Priya Nair", detail: "They cleared their inbox and asked again" }, { at: iso(2), by: "Augustus", action: "turned_on", subject: "remind", detail: "Payments opened" }, { at: iso(6), by: "Augustus", action: "local_next", subject: "SW2", detail: "Closest to the first test area" },
  ],
  work: [
    job("w1", "landlord", "Check Fernlea Lettings", "Letting agent. 26 homes", "new", null, -1, { subject: "l1", town: "Manchester" }), job("w2", "landlord", "Check M. Osborne", "Landlord. 3 homes", "doing", "tom", 0.6, { subject: "l2", town: "Sheffield" }), job("w3", "landlord", "Check Coldharbour Living", "Company. 40 homes", "new", null, 0.9, { subject: "l3", town: "London" }),
    job("w4", "payment", "Maple Housing’s payment failed", "Landlord", "doing", "grace", 2, { subject: "l4", town: "Bristol", notes: [{ by: "Grace Lin", body: "Rang Alex. New card coming on Monday.", at: iso(0.2) }] }), job("w5", "person", "38 invitations in a day", "Rob Tranter. 0 accepted.", "new", null, 0.2, { subject: "p5", town: "Birmingham" }),
    job("w6", "other", "Harriet Stone wants to try two homes first", "24 shared houses in Leeds. Asked by email what it would cost.", "doing", "ife", 0.4, { town: "Leeds" }), job("w7", "other", "Send a copy of their data", "Sam Whitby. The law gives a month.", "waiting", "nadia", 21), job("w8", "other", "Students’ union in Leeds wants a talk", "Freshers’ week, about 300 people.", "waiting", "ada", 9, { town: "Leeds" }),
    job("w9", "landlord", "Check Harbour Lets", "Letting agent. 15 homes", "done", "tom", 0.5, { subject: "l5", town: "Liverpool" }), job("w10", "person", "Priya Nair couldn’t get a sign-in code", "Her email company had turned Commune away.", "done", "nadia", 0.5, { subject: "p1", town: "Leeds" }),
  ],
  checks: [
    check("l1", "Fernlea Lettings", "agent", "checking", "Dana Whitlock", 26, 0, 2, { companyNumber: "EXAMPLE1", redressScheme: "tpo", redressNumber: "D00001" }), check("l2", "M. Osborne", "landlord", "checking", "Martin Osborne", 3, 0, 0.3, { documentId: "sample" }), check("l3", "Coldharbour Living", "company", "checking", "Isla Grant", 40, 0, 0.1, { companyNumber: "EXAMPLE2" }),
    check("l4", "Maple Housing", "agent", "approved", "Alex Reed", 48, 33, 200, { companyNumber: "EXAMPLE3" }), check("l5", "Harbour Lets", "agent", "approved", "Fay Dunmore", 15, 12, 1.1, { companyNumber: "EXAMPLE4" }), check("l6", "Kestrel Rooms", "company", "approved", "Joel Marsh", 112, 104, 260, { companyNumber: "EXAMPLE5" }),
    check("l7", "Swift Property Deals", "agent", "refused", "R. Voss", 0, 0, 30, { note: "The redress scheme has no member with that number." }),
  ],
  switches: { remind: true, limits: true, pauseFrom: null, hosts: 8912 },
  local: { SW2: { state: "next", note: "Closest to the first test area" }, SE24: { state: "watching", note: "" }, LS6: { state: "watching", note: "Students. Quiet in July and August." } },
  people: [
    person("p1", "Priya Nair", { plan: "standard", status: "active", store: "app_store", endsAt: iso(-21) }, [{ name: "Alder Road", kind: "household", host: true, since: iso(210), people: 5 }], { mail: [{ kind: "reminder", state: "sent", at: iso(0.1) }, { kind: "reminder", state: "failed", at: iso(1) }, { kind: "reminder", state: "failed", at: iso(1.2) }] }),
    person("p2", "Marcus Bell", { plan: "standard", status: "trial", store: "play_store", endsAt: iso(-2) }, [{ name: "Flat 9", kind: "household", host: true, since: iso(5), people: 3 }]),
    person("p3", "Jo Adeyemi", { plan: "pro", status: "billing_issue", store: "app_store", endsAt: iso(-3) }, [{ name: "The Old Dairy", kind: "household", host: true, since: iso(320), people: 11 }, { name: "Lisbon in May", kind: "trip", host: true, since: iso(20), people: 6 }]),
    person("p4", "Maya Lindqvist", null, [{ name: "14 Park Street", kind: "household", host: false, since: iso(140), people: 4 }], { refusedMail: { reason: "bounce", at: iso(1) }, mail: [{ kind: "reminder", state: "failed", at: iso(1) }] }),
    person("p5", "Rob Tranter", null, [{ name: "House share", kind: "household", host: true, since: iso(1), people: 1 }], { phone: false, refusedMail: null, mail: [] }), person("p6", "Elena Rossi", null, [{ name: "Top floor", kind: "household", host: false, since: iso(90), people: 4 }]),
  ],
});
const dayOne = (): State => ({ team: [{ id: "ada", name: "Augustus", email: "augustus@commune.example", role: "owner", addedAt: iso(0), seenAt: iso(0), holds: 0 }], invites: [], log: [], work: [], checks: [], switches: { remind: false, limits: false, pauseFrom: null, hosts: 0 }, local: {}, people: [] });

const money: Money = {
  plans: [{ plan: "standard", status: "active", hosts: 6702 }, { plan: "standard", status: "trial", hosts: 512 }, { plan: "pro", status: "active", hosts: 1418 }, { plan: "pro", status: "trial", hosts: 68 }, { plan: "collective", status: "active", hosts: 204 }, { plan: "collective", status: "trial", hosts: 8 }, { plan: "standard", status: "billing_issue", hosts: 63 }, { plan: "standard", status: "ending", hosts: 141 }, { plan: "standard", status: "lapsed", hosts: 1240 }],
  landlordMonths: [310, 520, 840, 1130, 1490, 1860, 2230, 2610, 2920].map((homes, index) => { const totalMinor = homes * 342, month = new Date(Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() - 8 + index, 1)).toISOString().slice(0, 10); return { month, homes, totalMinor, paidMinor: index === 8 ? Math.round(totalMinor * 0.98) : totalMinor }; }),
  hostsFailed: 63,
  landlords: [{ id: "l4", name: "Maple Housing", failedAt: iso(1), lastMinor: 14167, owesMinor: 14167 }, { id: "l5", name: "Harbour Lets", failedAt: null, lastMinor: 5788, owesMinor: 0 }, { id: "l6", name: "Kestrel Rooms", failedAt: null, lastMinor: 36686, owesMinor: 0 }],
};
const health: Health = {
  errors: [
    { message: "Couldn’t open the camera", route: "/bills/new", people: 14, times: 22, browsers: 1, release: "33c31cd2", last: iso(0.04) }, { message: "The list of people didn’t load", route: "/settle", people: 6, times: 7, browsers: 3, release: "33c31cd2", last: iso(0.4) }, { message: "A note took too long to save", route: "/notes", people: 2, times: 2, browsers: 2, release: "fdf36f4e", last: iso(3) },
  ],
  days: Array.from({ length: 30 }, (_, index) => ({ day: iso(29 - index).slice(0, 10), errors: Math.round(1 + chance() * 4 + (index === 26 ? 9 : 0)), openMs: Math.round(980 + chance() * 160 + (index > 25 ? 60 : 0)) })),
  mail: { waiting: 12, oldest: iso(0.002), sentWeek: 29480, failedWeek: 61, refused: [{ company: "Outlook and Hotmail", addresses: 21 }, { company: "Gmail", addresses: 9 }, { company: "Everyone else", addresses: 7 }, { company: "Yahoo", addresses: 3 }] },
  databaseBytes: 1.9e9,
};

// Who is looking, and when: the strip across the top of the sample sets these.
let role: Role = "owner", full = true, state = fullYear();
export const sampleRole = (next: Role) => { role = next; };
export const sampleYear = (next: boolean) => { full = next; state = next ? fullYear() : dayOne(); };
export const emptyOverview = (): Overview => ({ ...overview, communes: 0, people: 0, kinds: {}, noPlace: 0, smallPlaces: 0, landlords: 0, homes: 0, weeks: overview.weeks.map((item) => ({ ...item, communes: 0, people: 0, left: 0 })), towns: [], districts: [], trips: [], routes: [] });

const SEES: Record<Role, Work["kind"][]> = { owner: ["landlord", "payment", "person", "other"], support: ["person", "other"], checks: ["landlord"], money: ["payment"], viewer: [] };
const self = () => Object.entries(NAMES).find(([, [, its]]) => its === role)![0];
const log = (action: string, subject: string | null, detail: unknown = null) => { state.log.unshift({ at: new Date().toISOString(), by: NAMES[self()][0], action, subject, detail: (detail as string) || null }); };
const refuse = (message: string): never => { throw new Error(message); };

type Args = Record<string, never>;
const ANSWERS: Record<string, (args: Args) => unknown> = {
  admin_me: (): Me => ({ id: self(), name: NAMES[self()][0], role, invitedAs: null }),
  admin_overview: () => (full ? overview : emptyOverview()),
  admin_watch: (): Watch => (full ? watch : { weeks: watch.weeks.map((item) => ({ ...item, started: 0, billed: 0, used: 0, invited: 0, accepted: 0, settleDays: null, chased: 0, bounced: 0, errors: 0 })), habits: [], kept: [], quiet: { communes: 0, paying: 0, towns: [] }, carry: { communes: 0, oneCarries: 0 }, hours: [] }),
  admin_money: (): Money => (full ? { ...money, landlords: role === "viewer" ? null : money.landlords } : { plans: [], landlordMonths: [], hostsFailed: 0, landlords: role === "viewer" ? null : [] }),
  admin_health: (): Health => (full ? health : { errors: [], days: health.days.map((item) => ({ ...item, errors: 0, openMs: null })), mail: { waiting: 0, oldest: null, sentWeek: 0, failedWeek: 0, refused: [] }, databaseBytes: 1.2e7 }),
  admin_switches: () => ({ ...state.switches }),
  admin_local: (): LocalArea[] => (full ? areas.map((area, index) => ({ ...area, active: Math.round(area.communes * (0.58 + ((index * 7) % 10) / 40)), state: state.local[area.district]?.state ?? null, note: state.local[area.district]?.note ?? null })) : []),
  admin_board: (): Board => ({ work: structuredClone(state.work.filter((item) => SEES[role].includes(item.kind) || item.holder === self())), people: state.team.map((member) => ({ id: member.id, name: member.name, role: member.role, here: Date.parse(member.seenAt ?? "") > Date.now() - 600_000 })) }),
  admin_people: (): Team => structuredClone({ team: state.team.map((member) => ({ ...member, holds: state.work.filter((item) => item.holder === member.id && item.state !== "done").length })), invites: state.invites, log: state.log }),
  operator_checks: () => structuredClone(state.checks),
  admin_find_people: ({ p_query }): Found[] => { const query = String(p_query).toLowerCase(); return state.people.filter((item) => (item.name + item.email).toLowerCase().includes(query)).map((item) => ({ id: item.id, name: item.name, email: item.email, plan: item.plan?.plan ?? null, status: item.plan?.status ?? null, blocked: Boolean(item.refusedMail) })); },
  admin_person: ({ p_user_id }) => { const found = state.people.find((item) => item.id === p_user_id) ?? refuse("That account no longer exists"); log("opened_person", (found as Person).name); return structuredClone(found); },
  admin_allow_mail: ({ p_user_id, p_reason }) => { const found = state.people.find((item) => item.id === p_user_id)!; found.refusedMail = null; log("allowed_mail", found.name, p_reason); },
  add_admin_work: ({ p_title, p_detail, p_town, p_holder }) => { const id = `w${Date.now()}`; state.work.push(job(id, "other", p_title, p_detail, p_holder ? "doing" : "new", p_holder, null, { town: p_town || null, createdAt: new Date().toISOString() })); return id; },
  move_admin_work: ({ p_work_id, p_state, p_holder }) => {
    const item = state.work.find((one) => one.id === p_work_id)!;
    if (p_state === "done" && (item.kind === "landlord" || item.kind === "payment")) refuse(item.kind === "landlord" ? "Approve or refuse them and this finishes itself" : "This finishes itself when they pay");
    Object.assign(item, { state: p_state, holder: p_state === "new" ? null : p_holder ?? self(), doneAt: p_state === "done" ? new Date().toISOString() : null, version: item.version + 1 });
  },
  note_admin_work: ({ p_work_id, p_body }) => { state.work.find((one) => one.id === p_work_id)!.notes.push({ by: NAMES[self()][0], body: p_body, at: new Date().toISOString() }); },
  decide_operator: ({ p_operator_id, p_decision, p_note }) => {
    const found = state.checks.find((item) => item.id === p_operator_id)!, status = ({ approve: "approved", refuse: "refused", close: "closed" } as Record<string, Check["status"]>)[p_decision];
    Object.assign(found, { status, note: p_note, decidedAt: new Date().toISOString(), version: found.version + 1 });
    const item = state.work.find((one) => one.kind === "landlord" && one.subject === found.id && one.state !== "done");
    if (item) Object.assign(item, { state: "done", holder: item.holder ?? self(), doneAt: new Date().toISOString() });
    log(status, found.name, p_note);
  },
  set_admin_switch: ({ p_switch, p_on, p_reason }) => {
    if (p_switch === "pause" && p_on && !(state.switches.limits && state.switches.remind)) refuse("Turn on the reminder and the limits first");
    if (p_switch !== "pause" && !p_on && state.switches.pauseFrom) refuse("Turn off pausing first");
    if (p_switch === "pause") state.switches.pauseFrom = p_on ? iso(-7) : null; else state.switches[p_switch as "remind"] = p_on;
    log(p_on ? "turned_on" : "turned_off", p_switch, p_reason);
  },
  set_local_area: ({ p_district, p_state, p_note }) => { state.local[p_district] = { state: p_state, note: p_note }; log(`local_${p_state as string}`, p_district, p_note); },
  invite_admin: ({ p_email, p_role }) => { state.invites.push({ id: `i${Date.now()}`, email: p_email, role: p_role, expiresAt: iso(-7) }); log("invited", p_email, p_role); },
  withdraw_admin_invite: ({ p_invite_id }) => { const found = state.invites.find((item) => item.id === p_invite_id)!; state.invites = state.invites.filter((item) => item !== found); log("withdrew", found.email); },
  change_admin: ({ p_user_id, p_role }) => {
    const found = state.team.find((item) => item.id === p_user_id)!;
    if (found.role === "owner" && p_role !== "owner" && state.team.filter((item) => item.role === "owner").length === 1) refuse("Commune needs at least one owner");
    if (p_role) found.role = p_role; else state.team = state.team.filter((item) => item !== found);
    for (const item of state.work) if (item.holder === found.id && item.state !== "done" && (!p_role || !SEES[p_role as Role].includes(item.kind))) Object.assign(item, { holder: null, state: "new" });
    log(p_role ? "changed_role" : "removed", found.name, p_role);
  },
};
export async function answer(name: string, args: Record<string, unknown>): Promise<unknown> {
  const found = ANSWERS[name];
  if (!found) throw new Error(`No sample for ${name}`);
  return found(args as Args) ?? null;
}
