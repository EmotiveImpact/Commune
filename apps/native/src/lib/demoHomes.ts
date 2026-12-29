import { ApiError } from "./apiError";
import { addDays, requestId as newId } from "./format";
import type { HomeInvite, Homes, MyHome, MyHomeWork } from "./homes";

/** The sample build has no landlord unless it is made with EXPO_PUBLIC_SAMPLE_LANDLORD=true, to show what one adds. */
export const SAMPLE_LANDLORD = process.env.EXPO_PUBLIC_SAMPLE_LANDLORD === "true";

const NAME = "Maple Housing";
const gone = () => new ApiError("That is no longer here", 404);

/** A pretend letting agent for the sample build: one invitation, then a home with something of everything. Nothing leaves the phone. */
export function demoHomes({ on, today, me, start }: { on: boolean; today(): string; me: string; start(name: string): Promise<string> }): Homes & { landlord(communeId: string): string | null } {
  const at = (days: number, time = "09:00:00") => `${addDays(today(), days)}T${time}Z`;
  let invite: HomeInvite | null = on ? { id: "home-invite", operator: NAME, reference: "Flat 2", building: "Maple House", startsOn: null, expiresAt: at(12) } : null;
  let held: { communeId: string; home: MyHome; work: MyHomeWork } | null = null;
  const photos = new Map<string, string>();
  const mine = (communeId: string) => (held?.communeId === communeId ? held : null);
  const here = (communeId: string) => { const found = mine(communeId); if (!found) throw gone(); return found; };
  // Copies go out, so a screen never sees a change it didn't ask for.
  const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

  const work = (): MyHomeWork => ({
    today: today(),
    repairs: [
      { id: "hr-1", title: "Bathroom fan is noisy", detail: "It rattles when the light is on.", urgent: false, fileId: null, sentAt: at(-4), sentBy: "demo-sam", status: "booked", bookedOn: addDays(today(), 2), bookedFrom: 10, reply: "Our electrician can come on that day.", fixedOn: null, version: 2, passedTo: "Bright Electrics" },
      { id: "hr-2", title: "Back gate won’t latch", detail: "", urgent: false, fileId: null, sentAt: at(-21), sentBy: me, status: "fixed", bookedOn: null, bookedFrom: null, reply: "New latch fitted.", fixedOn: addDays(today(), -15), version: 3, passedTo: null },
    ],
    visits: [{ id: "hv-1", why: "Yearly gas check", on: addDays(today(), 8), from: 9, status: "asked", otherOn: null, otherFrom: null, version: 1 }],
    notices: [{ id: "hn-1", title: "Stairwell painting", body: "Decorators are in the stairwell all next week. Please keep it clear of bikes and shoes.", sentAt: at(-1) }],
    certificates: [
      { kind: "gas", checkedOn: addDays(today(), -350), dueOn: addDays(today(), 15), fileId: "hf-gas" },
      { kind: "electrics", checkedOn: addDays(today(), -700), dueOn: addDays(today(), 1126), fileId: "hf-electrics" },
    ],
    pack: [
      { title: "Heating and hot water", body: "The boiler is in the kitchen cupboard. If it shows a fault, hold Reset for five seconds." },
      { title: "Bins", body: "General waste goes out on Thursday, recycling every other Monday. The store is behind the bike racks." },
      { title: "Water stopcock", body: "Under the kitchen sink, on the left. Turn it clockwise to shut the water off." },
    ],
  });

  return {
    landlord: (communeId) => (mine(communeId) ? NAME : null),
    async invites() { return { homes: invite ? [copy(invite)] : [], teams: [], operator: false }; },
    async answer(input) {
      if (!invite || invite.id !== input.inviteId) throw gone();
      const { reference, building } = invite;
      if (!input.accept) { invite = null; return {}; }
      const communeId = input.communeId ?? await start(input.name ?? "New commune");
      invite = null;
      held = { communeId, home: { operator: NAME, reference, building, since: today(), endsOn: null, canChange: true, elsewhere: [...input.elsewhere] }, work: work() };
      return { communeId };
    },
    async home(communeId) { return copy(mine(communeId)?.home ?? null); },
    async work(communeId) { return copy(mine(communeId)?.work ?? null); },
    async setLivesHere(communeId, userId, livesHere) {
      const { home } = here(communeId);
      home.elsewhere = livesHere ? home.elsewhere.filter((item) => item !== userId) : [...new Set([...home.elsewhere, userId])];
    },
    async leave(communeId) { here(communeId); held = null; },
    async report(communeId, input) {
      here(communeId).work.repairs.unshift({ id: `hr-${newId()}`, title: input.title, detail: input.detail, urgent: input.urgent, fileId: input.fileId, sentAt: new Date().toISOString(), sentBy: me,
        status: "new", bookedOn: null, bookedFrom: null, reply: null, fixedOn: null, version: 1, passedTo: null });
    },
    async changeRepair(repair, action) {
      const found = held?.work.repairs.find((item) => item.id === repair.id);
      if (!held || !found) throw gone();
      if (action === "withdraw") held.work.repairs = held.work.repairs.filter((item) => item !== found);
      else Object.assign(found, { status: "new", fixedOn: null, bookedOn: null, bookedFrom: null, reply: null, version: found.version + 1 });
    },
    async answerVisit(visit, other) {
      const found = held?.work.visits.find((item) => item.id === visit.id);
      if (!found) throw gone();
      Object.assign(found, { status: other ? "other" : "yes", otherOn: other?.on ?? null, otherFrom: other?.from ?? null, version: found.version + 1 });
    },
    async landlordOf() { return null; },
    async keepPhoto(base64) { const id = `hf-${newId()}`; photos.set(id, `data:image/jpeg;base64,${base64}`); return id; },
    async file(id) {
      const photo = photos.get(id);
      if (!photo) throw new ApiError("The sample build has no certificate to open.", 404);
      return photo;
    },
  };
}
