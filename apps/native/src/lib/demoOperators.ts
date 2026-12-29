import { ApiError } from "./apiError";
import { addDays, requestId as newId } from "./format";
import { monthEnd } from "./operatorLogic";
import type { CertificateKind, LogEntry, OperatorAccount, OperatorBilling, OperatorHome, OperatorKind, Operators, OperatorWork, StaffRole } from "./operators";

/** The landlord's side of the sample build, made with EXPO_PUBLIC_SAMPLE_LANDLORD=owner: Maple Housing, its homes and its team. */
export const SAMPLE_OWNER = process.env.EXPO_PUBLIC_SAMPLE_LANDLORD === "owner";

type Args = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const gone = () => new ApiError("That is no longer here", 404);
const RATES: [number, number][] = [[10, 499], [40, 399], [Infinity, 299]];

/**
 * A pretend letting agent that answers the database's own commands. It keeps
 * just enough of their rules for every button to do what it says. Nothing
 * leaves the phone.
 */
export function demoOperators({ on, today, me }: { on: boolean; today(): string; me: { id: string; name: string } }): Operators & { active(): boolean } {
  const at = (days: number, time = "09:00:00") => `${addDays(today(), days)}T${time}Z`;
  const files = new Map<string, string>();
  let account: OperatorAccount | null = on ? sample() : null;
  let work: OperatorWork = on ? sampleWork() : { repairs: [], visits: [], notices: [], certificates: [], packs: {} };
  let card: OperatorBilling["card"] = on ? { brand: "Visa", last4: "4242" } : null;

  function home(reference: string, building: string, state: OperatorHome["state"], people: string[] | null, more: Partial<OperatorHome> = {}): OperatorHome {
    return { id: `oh-${reference.replace(/\W/g, "").toLowerCase()}`, reference, building, state, since: people ? addDays(today(), -120) : null, endsOn: null, movingOn: null, invite: null, nextSaidYes: false, people, ...more };
  }
  function sample(): OperatorAccount {
    return {
      today: today(),
      operator: { id: "op-maple", name: "Maple Housing", kind: "agent", status: "approved", note: null },
      me: { ...me, role: "owner" },
      team: [{ ...me, role: "owner" }, { id: "op-ben", name: "Ben Ofori", role: "repairs" }, { id: "op-lena", name: "Lena Hart", role: "homes" }],
      teamInvites: [{ id: "oti-1", email: "accounts@maple.example", role: "billing" }],
      homes: [
        home("Flat 1", "Maple House", "on", ["Priya Shah", "Tom Reid"]),
        home("Flat 2", "Maple House", "on", ["Mei Lin", "Ama Boateng", "Leo Costa"]),
        home("Flat 3", "Maple House", "moving", ["Jonah Bell"], { movingOn: addDays(today(), 19) }),
        home("Flat 4", "Maple House", "invited", null, { invite: { email: "resident@example.com", expiresAt: at(1) } }),
        home("Flat 5", "Maple House", "new", null),
        home("Flat 6", "Maple House", "new", null),
        home("P-1001", "Canal Wharf", "on", ["Sara Nowak", "Eli Grant"]),
        home("P-1002", "Canal Wharf", "on", ["Dev Patel"]),
        home("P-1003", "Canal Wharf", "ending", ["Rosa Diaz"], { endsOn: monthEnd(today()) }),
        home("P-1004", "Canal Wharf", "invited", null, { invite: { email: "newlead@example.com", expiresAt: at(5) } }),
        home("P-1005", "Canal Wharf", "back", null),
        home("P-1006", "Canal Wharf", "new", null),
      ],
      log: [
        { at: at(0, "08:12:00"), kind: "repair_urgent", home: "Flat 2", detail: "Kitchen tap leaking", by: null, new: true },
        { at: at(-1), kind: "visit_other", home: "P-1001", detail: "Yearly gas check", by: null, new: true },
        { at: at(-2), kind: "home_yes", home: "P-1002", detail: null, by: null, new: false },
        { at: at(-3), kind: "notice_sent", home: null, detail: "Stairwell painting", by: "Lena Hart", new: false },
      ],
    };
  }
  function sampleWork(): OperatorWork {
    const repair = { fileId: null, bookedOn: null, bookedFrom: null, reply: null, fixedOn: null, version: 1, detail: "", urgent: false, job: null };
    return {
      repairs: [
        { ...repair, id: "or-1", homeId: "oh-flat2", title: "Kitchen tap leaking", detail: "It’s dripping into the cupboard underneath. We’ve put a bowl there and turned the stopcock down.", urgent: true, sentAt: at(0, "08:12:00"), status: "new" },
        { ...repair, id: "or-2", homeId: "oh-p1001", title: "Bathroom fan is noisy", detail: "It rattles when the light is on.", sentAt: at(-1), status: "new" },
        { ...repair, id: "or-3", homeId: "oh-flat1", title: "Back gate won’t latch", sentAt: at(-6), status: "booked", bookedOn: addDays(today(), 2), bookedFrom: 10, reply: "Our joiner can come on that day.", version: 2, job: { id: "oj-1", to: "Hill Joinery", note: "Keys are with us until 5.", token: "sample", endsOn: addDays(today(), 24) } },
        { ...repair, id: "or-4", homeId: "oh-p1002", title: "Hall light flickers", sentAt: at(-20), status: "fixed", fixedOn: addDays(today(), -12), reply: "New fitting put in.", version: 3 },
      ],
      visits: [
        { id: "ov-1", homeId: "oh-p1001", why: "Yearly gas check", on: addDays(today(), 6), from: 9, status: "other", otherOn: addDays(today(), 7), otherFrom: 14, version: 2 },
        { id: "ov-2", homeId: "oh-flat1", why: "Smoke alarm test", on: addDays(today(), 4), from: 11, status: "yes", otherOn: null, otherFrom: null, version: 2 },
      ],
      notices: [{ id: "on-1", title: "Stairwell painting", body: "Decorators are in the stairwell all next week. Please keep it clear of bikes and shoes.", sentAt: at(-3), building: "Maple House", homes: 3 }],
      certificates: [
        { homeId: "oh-flat1", kind: "gas", checkedOn: addDays(today(), -300), dueOn: addDays(today(), 65), fileId: "of-1" },
        { homeId: "oh-flat2", kind: "gas", checkedOn: addDays(today(), -354), dueOn: addDays(today(), 11), fileId: "of-2" },
        { homeId: "oh-flat2", kind: "electrics", checkedOn: addDays(today(), -700), dueOn: addDays(today(), 1126), fileId: "of-3" },
        { homeId: "oh-p1001", kind: "gas", checkedOn: addDays(today(), -322), dueOn: addDays(today(), 43), fileId: "of-4" },
        { homeId: "oh-p1002", kind: "gas", checkedOn: addDays(today(), -120), dueOn: addDays(today(), 245), fileId: "of-5" },
      ],
      packs: { "Maple House": { version: 1, sections: [
        { title: "Bins", body: "General waste goes out on Thursday, recycling every other Monday. The store is behind the bike racks." },
        { title: "Heating and hot water", body: "The boiler is in the kitchen cupboard. If it shows a fault, hold Reset for five seconds." },
      ] } },
    };
  }

  const held = () => { if (!account) throw gone(); return account; };
  const homeOf = (id: string) => { const found = held().homes.find((item) => item.id === id); if (!found) throw gone(); return found; };
  const log = (kind: string, more: Partial<LogEntry> = {}) => { held().log.unshift({ at: new Date().toISOString(), kind, home: null, detail: null, by: held().me.name, new: false, ...more }); };
  const fresh = (item: { version: number }, expected: number) => { if (item.version !== expected) throw new ApiError("This changed while you were looking at it. Have another look.", 409); };
  const paying = () => held().homes.filter((item) => item.state === "on" || item.state === "moving").length;
  // Copies go out, so a screen never sees a change it didn't ask for.
  const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

  const commands: Record<string, (args: Args) => unknown> = {
    start_operator(args) {
      account = { ...sample(), operator: { id: "op-new", name: args.p_name, kind: args.p_kind as OperatorKind, status: "checking", note: null }, me: { ...me, role: "owner" }, team: [{ ...me, role: "owner" }], teamInvites: [], homes: [], log: [] };
      work = { repairs: [], visits: [], notices: [], certificates: [], packs: {} }; card = null;
      log("sent_for_checking");
    },
    mark_operator_seen() { for (const entry of held().log) entry.new = false; },
    add_operator_homes({ p_homes }) {
      for (const item of p_homes as { reference: string; building: string; email?: string }[]) {
        held().homes.push({ ...home(item.reference, item.building, item.email ? "invited" : "new", null), id: `oh-${newId()}`, invite: item.email ? { email: item.email, expiresAt: at(7) } : null });
      }
      log("homes_added", { detail: String(p_homes.length) });
    },
    remove_operator_home({ p_home_id }) { const found = homeOf(p_home_id); held().homes = held().homes.filter((item) => item !== found); log("home_removed", { home: found.reference }); },
    invite_to_homes({ p_invites }) {
      for (const { homeId, email } of p_invites as { homeId: string; email: string }[]) {
        const found = homeOf(homeId);
        found.invite = { email, expiresAt: at(7) };
        if (found.state !== "moving") found.state = "invited";
        log("home_invited", { home: found.reference });
      }
    },
    move_operator_home(args) {
      const found = homeOf(args.p_home_id);
      Object.assign(found, { state: "moving", movingOn: args.p_moving_on, nextSaidYes: false, invite: args.p_email ? { email: args.p_email, expiresAt: at(7) } : null });
      log("home_move", { home: found.reference });
    },
    change_operator_home({ p_home_id, p_action }) {
      const found = homeOf(p_home_id);
      if (p_action === "stop") Object.assign(found, { state: "ending", endsOn: monthEnd(today()) });
      else if (p_action === "cancel_invite") Object.assign(found, { state: "new", invite: null });
      else Object.assign(found, { state: "on", endsOn: null, movingOn: null, invite: null });
      log(`home_${p_action}`, { home: found.reference });
    },
    answer_home_repair(args) {
      const found = work.repairs.find((item) => item.id === args.p_repair_id);
      if (!found) throw gone();
      fresh(found, args.p_expected_version);
      Object.assign(found, args.p_fixed ? { status: "fixed", fixedOn: today() } : { status: "booked", bookedOn: args.p_on, bookedFrom: args.p_from }, { reply: args.p_message ?? found.reply, version: found.version + 1 });
      if (args.p_fixed) found.job = null;
      log(args.p_fixed ? "repair_fixed" : "repair_booked", { home: homeOf(found.homeId).reference, detail: found.title });
    },
    pass_home_repair(args) {
      const found = work.repairs.find((item) => item.id === args.p_repair_id);
      if (!found) throw gone();
      found.job = { id: `oj-${newId()}`, to: args.p_to, note: args.p_note, token: "sample", endsOn: addDays(today(), 30) };
      log("job_passed", { home: homeOf(found.homeId).reference, detail: `${args.p_to}: ${found.title}` });
    },
    end_repair_job(args) {
      const found = work.repairs.find((item) => item.job?.id === args.p_job_id);
      if (!found?.job) throw gone();
      log("job_ended", { home: homeOf(found.homeId).reference, detail: `${found.job.to}: ${found.title}` });
      found.job = null;
    },
    ask_home_visit(args) {
      const next = { why: args.p_why, on: args.p_on, from: args.p_from, status: "asked" as const, otherOn: null, otherFrom: null };
      const found = work.visits.find((item) => item.id === args.p_visit_id);
      if (found) Object.assign(found, next, { version: found.version + 1 });
      else work.visits.push({ ...next, id: `ov-${newId()}`, homeId: args.p_home_id, version: 1 });
      log("visit_asked", { home: homeOf(args.p_home_id).reference });
    },
    change_home_visit(args) {
      const found = work.visits.find((item) => item.id === args.p_visit_id);
      if (!found) throw gone();
      fresh(found, args.p_expected_version);
      if (args.p_action === "cancel") work.visits = work.visits.filter((item) => item !== found);
      else Object.assign(found, { on: found.otherOn, from: found.otherFrom, status: "yes", otherOn: null, otherFrom: null, version: found.version + 1 });
    },
    send_home_notice(args) {
      const homes = held().homes.filter((item) => item.people && (!args.p_building || item.building === args.p_building)).length;
      work.notices.unshift({ id: `on-${newId()}`, title: args.p_title, body: args.p_body, sentAt: new Date().toISOString(), building: args.p_building, homes });
      log("notice_sent", { detail: args.p_title });
      return { homes };
    },
    add_home_certificate(args) {
      const kind = args.p_kind as CertificateKind;
      const dueOn: string = args.p_due_on ?? addDays(args.p_checked_on, kind === "gas" ? 365 : 1826);
      work.certificates = [...work.certificates.filter((item) => item.homeId !== args.p_home_id || item.kind !== kind), { homeId: args.p_home_id, kind, checkedOn: args.p_checked_on, dueOn, fileId: args.p_file_id }];
      log("certificate_added", { home: homeOf(args.p_home_id).reference });
      return { dueOn };
    },
    save_home_pack(args) { work.packs[args.p_building] = { sections: args.p_sections, version: args.p_expected_version + 1 }; },
    invite_operator_staff(args) { held().teamInvites.push({ id: `oti-${newId()}`, email: args.p_email, role: args.p_role as StaffRole }); log("staff_invited", { detail: args.p_email }); },
    withdraw_operator_staff_invite(args) { held().teamInvites = held().teamInvites.filter((item) => item.id !== args.p_invite_id); },
    change_operator_staff(args) {
      const own = held();
      if (args.p_user_id === own.me.id && own.team.filter((item) => item.role === "owner").length < 2 && args.p_role !== "owner") throw new ApiError("Somebody has to be the owner. Make someone else one first.", 409);
      const found = own.team.find((item) => item.id === args.p_user_id);
      if (!found) throw gone();
      if (args.p_role) found.role = args.p_role; else own.team = own.team.filter((item) => item !== found);
    },
  };

  return {
    active: () => !!account,
    async account() { return copy(account && { ...account, today: today() }); },
    async work() { return copy(work); },
    async billing() {
      const homes = paying();
      let left = homes;
      const lines = RATES.flatMap(([most, eachMinor]) => { const number = Math.min(left, most); left -= number; return number ? [{ homes: number, eachMinor }] : []; });
      const first = addDays(monthEnd(today()), 1);
      return copy({ next: account?.operator.status === "approved" ? { on: first, homes, totalMinor: lines.reduce((sum, line) => sum + line.homes * line.eachMinor, 0), lines } : null, started: on, card, failed: null,
        bills: on ? [{ id: "ob-1", month: `${addDays(first, -32).slice(0, 7)}-01`, homes: 6, totalMinor: 2994, state: "paid" as const, url: null }] : [] });
    },
    async run<T>(name: string, args: Args = {}) {
      const command = commands[name];
      if (!command) throw gone();
      return copy(command(args) ?? null) as T;
    },
    async pressBilling() { throw new ApiError("The sample account takes no payments.", 400); },
    async keepFile(_kind, file) { const id = `of-${newId()}`; files.set(id, `data:${file.type};base64,${file.base64}`); return id; },
    async file(id) {
      const kept = files.get(id);
      if (!kept) throw new ApiError("The sample account has no file to open.", 404);
      return kept;
    },
  };
}
