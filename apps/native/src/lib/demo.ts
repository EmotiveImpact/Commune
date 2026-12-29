import { addDays, requestId as newId, todayIso } from "./format";
import type { Backend, WaitingInvite } from "./backend";
import { shortCodeFor, tidyShortCode, type JoinCode, type JoinMode, type JoinRequest, type JoinState } from "./joinCodes";
import { ApiError } from "./backend";
import { demoPlan } from "./demoPlan";
import { covers, planById } from "./plans";
import { FEATURES } from "./features";
import { CODE_MINUTES, whatsAppLink, whatsAppMessage } from "./whatsapp";
import { parsePayLinks, type PayLink, type PayLinkInput, type PayProvider } from "./payLinks";
import { tidyGroupLink } from "./share";
import { demoHomes, SAMPLE_LANDLORD } from "./demoHomes";
import { demoOperators, SAMPLE_OWNER } from "./demoOperators";
import type { Commune, Expense, Operation, PaymentReport, ReminderTarget, Share, Snapshot, User } from "./types";

/** The demo's own number, and a stand-in for Commune's WhatsApp business number (none exists yet). */
const DEMO_PHONE = "+447700900123";
const DEMO_WHATSAPP = "+447700900000";

/**
 * Maya's three communes from the approved phone prototype, kept on the phone.
 * Nothing leaves the device. Used when no server is configured, so the app
 * can be tried and reviewed without an account.
 */
const MAYA: User = { id: "demo-maya", name: "Maya Chen", email: "maya@example.com", emailVerified: true };
const PEOPLE = {
  maya: { userId: MAYA.id, name: "Maya Chen" },
  jordan: { userId: "demo-jordan", name: "Jean Phil" },
  alex: { userId: "demo-alex", name: "Mei" },
  sam: { userId: "demo-sam", name: "Theo" },
};
type Person = keyof typeof PEOPLE;
const id = (p: Person) => PEOPLE[p].userId;

function demoData(today: string): Snapshot[] {
  const at = (days: number, time = "09:00:00") => `${addDays(today, days)}T${time}Z`;
  const report = (by: Person, amountMinor: number, days: number): PaymentReport => ({
    id: `rep-${by}-${amountMinor}`, reportedBy: id(by), amountMinor, sentOn: addDays(today, days), reference: null,
    reportedAt: at(days, "09:12:00"), status: "pending", resolvedAt: null, resolvedBy: null, note: null, receiptId: null,
  });
  let n = 0;
  const expense = (title: string, category: string, payer: Person, amountMinor: number, due: number | null, created: number,
    people: Person[], settled: Partial<Record<Person, number | "all">> = {}, reports: Partial<Record<Person, PaymentReport>> = {}): Expense => {
    n += 1;
    const each = Math.floor(amountMinor / people.length);
    const spare = amountMinor - each * people.length;
    return {
      id: `exp-${n}`, title, category, amountMinor, paidByUserId: id(payer), dueOn: due === null ? null : addDays(today, due),
      createdAt: at(created), version: 1, voidedAt: null,
      shares: people.map((p, index): Share => {
        const amount = each + (index < spare ? 1 : 0);
        const done = p === payer || settled[p] === "all" ? amount : settled[p] ?? 0;
        return { id: `share-${n}-${p}`, userId: id(p), amountMinor: amount, settledMinor: done, paymentReports: reports[p] ? [reports[p]!] : [] };
      }),
    };
  };
  const members = (people: Person[], admin: Person) => people.map((p) => ({ ...PEOPLE[p], role: p === admin ? "admin" as const : "member" as const, active: true }));
  const op = (opId: string, title: string, days: number, assignee: Person | null, rota: Person[], repeat: Operation["repeat"] = "weekly"): Operation => ({
    id: opId, kind: "task", title, date: addDays(today, days), allDay: true, assigneeId: assignee ? id(assignee) : null,
    rotationIds: rota.map(id), repeat, status: "open",
  });
  const nudges = (expenses: Expense[]): ReminderTarget[] => expenses.flatMap((item) => item.paidByUserId !== MAYA.id || !item.dueOn || item.dueOn > today ? [] :
    item.shares.filter((share) => share.userId !== MAYA.id && share.settledMinor < share.amountMinor).map((share) => ({
      kind: "nudge" as const, sourceId: share.id, recipientUserId: share.userId, amountMinor: share.amountMinor - share.settledMinor,
      currency: "GBP" as const, label: item.title, dueOn: item.dueOn, lastSentAt: null,
    })));
  const links = {
    [id("maya")]: [{ provider: "monzo", handle: "mayachen" }, { provider: "paypal", handle: "mayachen" }],
    [id("sam")]: [{ provider: "monzo", handle: "theo", preferred: true }, { provider: "bank", accountName: "Theo", sortCode: "204577", accountNumber: "41029388" }],
    [id("jordan")]: [{ provider: "paypal", handle: "jeanphil" }, { provider: "revolut", handle: "jeanphil" }],
    [id("alex")]: [{ provider: "bank", accountName: "Mei", sortCode: "040004", accountNumber: "17722610" }],
  };
  const pick = (people: Person[]) => Object.fromEntries(people.map((p) => [id(p), links[id(p)]]));

  const everyone: Person[] = ["maya", "jordan", "alex", "sam"];
  const equal = (amountMinor: number, people: Person[]) => people.map((p, index) => ({
    userId: id(p), amountMinor: Math.floor(amountMinor / people.length) + (index < amountMinor % people.length ? 1 : 0),
  }));
  const parkExpenses = [
    expense("Broadband", "Bills", "alex", 4800, -1, -10, everyone, { jordan: "all", sam: "all" }),
    expense("British Gas", "Bills", "jordan", 16800, 4, -2, everyone, { alex: "all" }),
    expense("Cleaning supplies", "Household", "sam", 2340, 6, -1, everyone),
    expense("Pizza night", "Food", "jordan", 5400, null, -6, everyone, { alex: "all", sam: "all" }),
    expense("Big Tesco shop", "Groceries", "maya", 8640, -3, -3, everyone, {}, { jordan: report("jordan", 2160, 0) }),
    expense("Council tax, October", "Bills", "maya", 15600, 9, -1, everyone),
    expense("Water rates", "Bills", "maya", 9600, -12, -20, everyone, { jordan: "all", alex: "all", sam: "all" }),
  ];
  const studioExpenses = [
    expense("Printer ink", "Supplies", "sam", 3200, -6, -6, ["maya", "sam"]),
    expense("Studio rent, October", "Rent", "maya", 90000, -10, -12, ["maya", "sam"], { sam: "all" }),
  ];
  const lisbonExpenses = [
    expense("Apartment", "Stay", "maya", 64000, 12, -2, ["maya", "alex"]),
  ];
  const commune = (cid: string, name: string, kind: Commune["kind"], currency: Commune["currency"], people: Person[], extra: Partial<Commune> = {}): Commune =>
    ({ id: cid, name, kind, currency, role: "admin", memberCount: people.length, ...extra });
  return [
    {
      commune: commune("demo-park", "14 Park Street", "household", "GBP", everyone, { address: "Walthamstow, London", chatLink: "https://chat.whatsapp.com/ParkStreetDemoGroup14" }),
      members: members(everyone, "maya"),
      expenses: parkExpenses,
      funds: [{
        id: "fund-kitty", name: "Holiday kitty", targetMinor: 40000,
        commitments: everyone.map((p, index) => {
          const paid = p === "maya" ? [2000, 2000] : [2000, 2000, 2000];
          return { id: `commit-${p}`, userId: id(p), amountMinor: 10000, dueOn: addDays(today, 40), contributedMinor: paid.reduce((a, b) => a + b, 0),
            contributions: paid.map((amountMinor, k) => ({ id: `contrib-${p}-${k}`, amountMinor, contributedAt: at(-30 * (k + 1) + index), voidedAt: null })) };
        }),
      }],
      notifications: [
        { id: "note-n-alex", kind: "nudge", sourceId: "share-1-maya", amountMinor: 1200, communeId: "demo-park", senderUserId: id("alex"), expenseId: "exp-1", title: "Broadband", createdAt: at(0, "08:40:00"), readAt: null },
        { id: "note-n-gas", kind: "expense-corrected", sourceId: "exp-2", amountMinor: null, communeId: "demo-park", senderUserId: id("jordan"), expenseId: "exp-2", title: "British Gas", createdAt: at(-1, "18:05:00"), readAt: at(-1, "19:00:00") },
        { id: "note-n-kitty", kind: "chase", sourceId: "commit-maya", amountMinor: 6000, communeId: "demo-park", senderUserId: id("sam"), expenseId: null, title: "Holiday kitty", createdAt: at(-4, "12:30:00"), readAt: at(-4, "13:00:00") },
      ], reminderTargets: nudges(parkExpenses),
      notes: [
        { id: "note-bins", title: "Bin days", pill: "Bins", lede: "Black bin Thursday, recycling every other Monday.", facts: [["Black", "Thursday"], ["Recycling", "Every other Monday"]] },
        { id: "note-wifi", title: "Wi-Fi", pill: "Wi-Fi", lede: "ParkStreet-5G. The password is on the router.", facts: [["Network", "ParkStreet-5G"], ["Password", "plantpot-42"]] },
        { id: "note-boiler", title: "Boiler", pill: "Emergency", lede: "Reset button under the panel. Engineer: 020 7946 0182.", facts: [["Reset", "Button under the panel"], ["Engineer", "020 7946 0182"]] },
      ],
      operations: [
        op("op-bins", "Put the bins out", -1, "maya", ["maya", "jordan", "alex", "sam"]),
        op("op-hoover", "Hoover the stairs", 0, "maya", ["maya", "sam", "jordan", "alex"]),
        op("op-plants", "Water the plants", 3, "jordan", ["jordan", "maya"]),
        op("op-gutters", "Clear the gutters", 5, null, [], "none"),
      ],
      recurringBills: [
        { id: "rb-netflix", title: "Netflix", amountMinor: 1799, paidByUserId: id("maya"), allocations: equal(1799, everyone), frequency: "monthly", nextDueOn: addDays(today, 3), paused: false, version: 1 },
        { id: "rb-council", title: "Council tax", amountMinor: 15600, paidByUserId: id("maya"), allocations: equal(15600, everyone), frequency: "monthly", nextDueOn: addDays(today, 9), paused: false, version: 1 },
        { id: "rb-broadband", title: "Broadband", amountMinor: 4800, paidByUserId: id("alex"), allocations: equal(4800, everyone), frequency: "monthly", nextDueOn: addDays(today, 30), paused: false, version: 1 },
      ],
      splitTemplates: [
        { id: "tpl-1", name: "Everyone equally", method: "Equal", participants: everyone.map((p) => ({ userId: id(p), value: "1" })), archivedAt: null },
        { id: "tpl-2", name: "Rooms by size", method: "Percentage", participants: everyone.map((p, i) => ({ userId: id(p), value: String([30, 25, 25, 20][i]) })), archivedAt: null },
      ],
      payLinks: pick(everyone),
      activityEvents: [
        { id: "ev-1", actorId: id("jordan"), kind: "operations", entityId: "op-plants", title: "Water the plants", description: "Task completed", createdAt: at(-4) },
        { id: "ev-0c", actorId: id("maya"), kind: "operations", entityId: "op-bins", title: "Put the bins out", description: "Task completed", createdAt: at(-8) },
        { id: "ev-0b", actorId: id("maya"), kind: "operations", entityId: "op-hoover", title: "Hoover the stairs", description: "Task completed", createdAt: at(-14) },
        { id: "ev-0a", actorId: id("maya"), kind: "operations", entityId: "op-plants", title: "Water the plants", description: "Task completed", createdAt: at(-18) },
      ],
    },
    {
      commune: commune("demo-studio", "Studio East", "workspace", "GBP", ["maya", "sam"], { address: "Unit 4, Hackney Wick" }),
      members: members(["maya", "sam"], "maya"),
      expenses: studioExpenses,
      funds: [], notifications: [
        { id: "note-n-ink", kind: "nudge", sourceId: "share-8-maya", amountMinor: 1600, communeId: "demo-studio", senderUserId: id("sam"), expenseId: "exp-8", title: "Printer ink", createdAt: at(-2, "15:20:00"), readAt: at(-2, "16:00:00") },
      ], reminderTargets: nudges(studioExpenses),
      notes: [{ id: "note-alarm", title: "Alarm code and opening hours", lede: "Code is on the card in the drawer. Open 8 till 8." }],
      operations: [], recurringBills: [], splitTemplates: [], payLinks: pick(["maya", "sam"]), activityEvents: [],
    },
    {
      commune: commune("demo-lisbon", "Lisbon in September", "trip", "EUR", ["maya", "alex"], { destination: "Lisbon" }),
      members: members(["maya", "alex"], "maya"),
      expenses: lisbonExpenses,
      funds: [], notifications: [], reminderTargets: [],
      notes: [{ id: "note-flights", title: "Flights and the apartment", lede: "Out Friday 07:10 from Gatwick. Rua da Rosa 41, 2nd floor." }],
      operations: [op("op-taxi", "Book the airport taxi", 6, null, [], "none")],
      recurringBills: [], splitTemplates: [], payLinks: pick(["maya", "alex"]),
      activityEvents: [{ id: "ev-2", actorId: id("alex"), kind: "members", entityId: id("alex"), title: "Mei", description: "Joined the commune", createdAt: at(-2) }],
    },
  ];
}

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** 22 Elm Road's sticker in the demo: scanning it asks Theo to let Maya in. */
export const DEMO_ELM_STICKER = "e1a2000000000000000000000000e1a2";

export function demoBackend(now: () => string = todayIso, landlord = SAMPLE_LANDLORD, owner = SAMPLE_OWNER): Backend {
  let signedIn = true;
  let data = demoData(now());
  // Personal invitations made in this session, by commune; nothing leaves the phone.
  const demoInvites = new Map<string, WaitingInvite[]>();
  // Sam has Maya's number and invited her to 22 Elm Road.
  let samAsked = true;
  // When you said no to Sam, or null.
  let samNoAt: number | null = null;
  let fresh = false;
  // A new person's empty account carries the name they typed.
  let name: string | null = null;
  // The email a new person typed after signing up by WhatsApp or text, and the one they have confirmed.
  let pending: string | null = null;
  let confirmed: string | null = null;
  // What a completion changed, so Undo can put it back.
  const undone = new Map<string, { snapshot: Snapshot; before: Operation; events: NonNullable<Snapshot["activityEvents"]> }>();
  const find = (shareId: string) => {
    for (const snapshot of data) for (const item of snapshot.expenses) {
      const share = item.shares.find((candidate) => candidate.id === shareId);
      if (share) return { snapshot, expense: item, share };
    }
    throw new ApiError("That share is no longer here", 404);
  };
  const findReport = (reportId: string) => {
    for (const snapshot of data) for (const item of snapshot.expenses) for (const share of item.shares) {
      const report = share.paymentReports?.find((candidate) => candidate.id === reportId);
      if (report) return { snapshot, expense: item, share, report };
    }
    throw new ApiError("That payment report is no longer here", 404);
  };
  // Join codes: Park Street has Ama waiting; the sticker below is 22 Elm
  // Road's, for trying the scan on the phone (Help > Preview joining by QR).
  const joinModes = new Map<string, JoinMode>();
  let joinCodes: Array<JoinCode & { communeId: string }> = [];
  let joinRequests: Array<JoinRequest & { communeId: string }> = [
    { id: "jr-priya", communeId: "demo-park", userId: "demo-priya", name: "Ama", email: "ama@example.com",
      createdAt: new Date(Date.now() - 40 * 60000).toISOString(), codeKind: "sticker" },
  ];
  // The WhatsApp check sends nothing here: the message "arrives" a moment after the screen starts looking for it.
  let whatsApp: { code: string; purpose: "signup" | "signin" | "confirm"; firstLook: number | null } | null = null;
  // When you asked to join 22 Elm Road. Someone there says yes twenty seconds later.
  let elmAsked: number | null = null;
  const joinStateOf = (communeId: string): JoinState => {
    const snapshot = data.find((candidate) => candidate.commune.id === communeId);
    if (!snapshot) throw new ApiError("Not a commune member", 403);
    const mode = joinModes.get(communeId) ?? "approve";
    if (snapshot.commune.role !== "admin") return { joinMode: mode, codes: [], requests: [] };
    const live = joinCodes.filter((code) => code.communeId === communeId && (!code.expiresAt || new Date(code.expiresAt) > new Date()));
    return {
      joinMode: mode,
      codes: live.map(({ communeId: _, ...code }) => code),
      requests: joinRequests.filter((item) => item.communeId === communeId).map(({ communeId: _, ...item }) => item),
    };
  };
  const hex = () => Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  const myLinks = () => parsePayLinks(data[0].payLinks?.[MAYA.id]);
  const setMyLinks = (links: PayLink[]) => {
    for (const snapshot of data) snapshot.payLinks = { ...snapshot.payLinks, [MAYA.id]: links };
    return links;
  };
  const viewer = (): User => (!name ? MAYA : pending ? { ...MAYA, name, email: "", emailVerified: false, pendingEmail: pending }
    : { ...MAYA, name, email: confirmed ?? `${name.split(" ")[0].toLowerCase()}@example.com` });
  const homes = demoHomes({ on: landlord, today: now, me: MAYA.id, start: (called) => self.createCommune({ name: called, kind: "household", currency: "GBP", address: null, destination: null }) });
  const operators = demoOperators({ on: owner, today: now, me: { id: MAYA.id, name: MAYA.name } });
  const self: Backend = {
    mode: "demo",
    homes: { ...homes, invites: async () => ({ ...await homes.invites(), operator: operators.active() }) },
    operators,
    // The sample build shows every way in; none of them sends anything.
    ways: { code: true, password: false, apple: true, google: true, number: true, whatsapp: FEATURES.whatsappSignIn },
    async me() { return signedIn ? viewer() : null; },
    async signIn() { signedIn = true; if (!fresh) { name = null; pending = null; confirmed = null; } data = fresh ? [] : demoData(now()); fresh = false; return viewer(); },
    async sendCode() { return { devCode: "482913" }; },
    async signInWithCode() { const wasFresh = fresh; return { user: await this.signIn("", ""), fresh: wasFresh }; },
    async setName(as) { name = as.trim() || null; return viewer(); },
    async startWhatsApp(purpose) {
      const code = "482913";
      whatsApp = { code, purpose, firstLook: null };
      const message = whatsAppMessage(purpose, code);
      return { code, message, link: whatsAppLink(DEMO_WHATSAPP, message), expiresAt: new Date(Date.now() + CODE_MINUTES * 60000).toISOString() };
    },
    async checkWhatsApp(code) {
      if (!whatsApp || whatsApp.code !== code) return { status: "expired" };
      const at = Date.now();
      whatsApp.firstLook ??= at;
      if (at - whatsApp.firstLook < 1800) return { status: "waiting" };
      return { status: "confirmed", phone: DEMO_PHONE, fresh: whatsApp.purpose === "signup" };
    },
    async addEmail(email) { pending = email; confirmed = null; },
    // Nothing was sent, so the button always works. The sample account's own email shows one that is already in use.
    async confirmEmail() {
      const email = pending ?? confirmed;
      if (!email) return { status: "expired" };
      if (email === MAYA.email) return { status: "taken", email };
      confirmed = email; pending = null;
      return { status: "confirmed", email };
    },
    async signOut() { signedIn = false; },
    // Nothing to delete anywhere: signing in again opens the sample account as it began.
    async deleteAccount() { signedIn = false; },
    startFresh(as, typed) { fresh = true; name = as?.trim() || null; pending = typed ?? null; confirmed = null; },
    async communes() { return data.map((snapshot) => ({ ...clone(snapshot.commune), landlord: homes.landlord(snapshot.commune.id) })); },
    async snapshot(commune) {
      const found = data.find((snapshot) => snapshot.commune.id === commune.id);
      if (!found) throw new ApiError("Not a commune member", 403);
      return clone(found);
    },
    async reportPayment(shareId, input) {
      const { share } = find(shareId);
      if (share.userId !== MAYA.id) throw new ApiError("Only the person who owes a share can report paying it", 403);
      if (share.paymentReports?.some((report) => report.status === "pending")) return;
      if (input.amountMinor > share.amountMinor - share.settledMinor) throw new ApiError("That is more than is left to pay", 400);
      share.paymentReports = [{
        id: `rep-${input.requestId}`, reportedBy: MAYA.id, amountMinor: input.amountMinor, sentOn: input.sentOn, reference: input.reference,
        reportedAt: new Date().toISOString(), status: "pending", resolvedAt: null, resolvedBy: null, note: null, receiptId: null,
      }, ...(share.paymentReports ?? [])];
    },
    async resolveReport(reportId, decision, _requestId, note) {
      const { expense, share, report } = findReport(reportId);
      if (expense.paidByUserId !== MAYA.id) throw new ApiError("Only the bill payer can confirm this", 403);
      if (report.status !== "pending") return;
      report.status = decision === "confirm" ? "confirmed" : "declined";
      report.resolvedAt = new Date().toISOString();
      report.resolvedBy = MAYA.id;
      report.note = note ?? null;
      if (decision === "confirm") share.settledMinor = Math.min(share.amountMinor, share.settledMinor + report.amountMinor);
    },
    async withdrawReport(reportId) {
      const { report } = findReport(reportId);
      if (report.status === "pending") report.status = "withdrawn";
    },
    async completeTask(operationId, input) {
      for (const snapshot of data) {
        const item = snapshot.operations?.find((candidate) => candidate.id === operationId);
        if (!item) continue;
        if (item.status !== "open") throw new ApiError("This task is already done", 409);
        if (input.expectedDate !== item.date) throw new ApiError("This task has already moved on. Refresh to see who has it now.", 409);
        if (item.assigneeId && item.assigneeId !== MAYA.id && !input.doneBy) {
          throw new ApiError("Say whether you did it or they did.", 400);
        }
        const occurrenceId = `occ-${newId()}`;
        undone.set(occurrenceId, { snapshot, before: clone(item), events: snapshot.activityEvents ?? [] });
        const rota = item.rotationIds ?? [];
        if (item.repeat === "none" || !rota.length) item.status = "done";
        else {
          item.assigneeId = rota[(rota.indexOf(item.assigneeId ?? "") + 1) % rota.length];
          item.date = addDays(item.date, item.repeat === "weekly" ? 7 : 30);
        }
        item.undoOccurrenceId = occurrenceId;
        snapshot.activityEvents = [{ id: newId(), actorId: MAYA.id, kind: "operations", entityId: item.id, title: item.title, description: "Task completed", createdAt: new Date().toISOString() }, ...(snapshot.activityEvents ?? [])];
        return occurrenceId;
      }
      throw new ApiError("That task is no longer here", 404);
    },
    async undoCompletion(occurrenceId) {
      const saved = undone.get(occurrenceId);
      if (!saved) throw new ApiError("That can no longer be undone", 409);
      undone.delete(occurrenceId);
      saved.snapshot.operations = (saved.snapshot.operations ?? []).map((item) => (item.id === saved.before.id ? saved.before : item));
      saved.snapshot.activityEvents = saved.events;
    },
    async addExpense(communeId, input) {
      const snapshot = data.find((candidate) => candidate.commune.id === communeId);
      if (!snapshot) throw new ApiError("Not a commune member", 403);
      const expenseId = `exp-${newId()}`;
      snapshot.expenses.unshift({
        id: expenseId, title: input.title, category: input.category, amountMinor: input.amountMinor, paidByUserId: input.paidByUserId,
        dueOn: input.dueOn, createdAt: new Date().toISOString(), version: 1, voidedAt: null,
        shares: input.shares.map((share) => ({
          id: `share-${newId()}`, userId: share.userId, amountMinor: share.amountMinor,
          settledMinor: share.userId === input.paidByUserId ? share.amountMinor : 0, paymentReports: [],
        })),
      });
      return expenseId;
    },
    async addNote(communeId, input) {
      const snapshot = data.find((candidate) => candidate.commune.id === communeId);
      if (!snapshot) throw new ApiError("Not a commune member", 403);
      snapshot.notes = [...(snapshot.notes ?? []), { id: `note-${newId()}`, title: input.title, pill: input.pill ?? undefined, lede: input.lede ?? undefined, body: input.body ?? undefined, facts: input.facts }];
    },
    async addTask(communeId, input) {
      const snapshot = data.find((candidate) => candidate.commune.id === communeId);
      if (!snapshot) throw new ApiError("Not a commune member", 403);
      const assigneeId = input.assigneeId ?? input.rotationIds?.[0] ?? null;
      snapshot.operations = [...(snapshot.operations ?? []), { id: `op-${newId()}`, kind: "task", title: input.title, date: input.date, allDay: true,
        assigneeId, rotationIds: input.rotationIds, repeat: input.repeat, status: "open", notes: input.notes ?? undefined }];
    },
    async contribute(commitmentId, amountMinor) {
      for (const snapshot of data) for (const fund of snapshot.funds) {
        const commitment = fund.commitments.find((item) => item.id === commitmentId);
        if (!commitment) continue;
        if (commitment.userId !== MAYA.id) throw new ApiError("You can only record your own contributions", 403);
        if (amountMinor <= 0 || commitment.contributedMinor + amountMinor > commitment.amountMinor) throw new ApiError("That is more than is left on your pledge", 400);
        const contributionId = `contrib-${newId()}`;
        commitment.contributions = [{ id: contributionId, amountMinor, contributedAt: new Date().toISOString(), voidedAt: null }, ...(commitment.contributions ?? [])];
        commitment.contributedMinor += amountMinor;
        return contributionId;
      }
      throw new ApiError("Pledge not found", 404);
    },
    async voidContribution(contributionId) {
      for (const snapshot of data) for (const fund of snapshot.funds) for (const commitment of fund.commitments) {
        const item = commitment.contributions?.find((candidate) => candidate.id === contributionId);
        if (!item || item.voidedAt) continue;
        item.voidedAt = new Date().toISOString();
        commitment.contributedMinor -= item.amountMinor;
        return;
      }
      throw new ApiError("Contribution not found", 404);
    },
    async setRecurringPaused(billId, paused) {
      const bill = data.flatMap((snapshot) => snapshot.recurringBills ?? []).find((item) => item.id === billId);
      if (!bill) throw new ApiError("Bill not found", 404);
      if (bill.paused !== paused) { bill.paused = paused; bill.version = (bill.version ?? 1) + 1; }
    },
    async saveRecurring(communeId, input) {
      const snapshot = data.find((candidate) => candidate.commune.id === communeId);
      const bill = snapshot?.recurringBills?.find((item) => item.id === input.id);
      if (!bill) throw new ApiError("Bill not found", 404);
      if ((bill.version ?? 1) !== input.expectedVersion) throw new ApiError("Someone changed this bill while you were editing. Open it again.", 409);
      if (input.allocations.reduce((sum, item) => sum + item.amountMinor, 0) !== input.amountMinor) throw new ApiError("The shares must add up to the amount", 400);
      Object.assign(bill, { title: input.title, amountMinor: input.amountMinor, paidByUserId: input.paidByUserId, allocations: input.allocations,
        frequency: input.frequency, nextDueOn: input.nextDueOn, version: (bill.version ?? 1) + 1 });
    },
    async announce(communeId, input) {
      const snapshot = data.find((candidate) => candidate.commune.id === communeId);
      if (!snapshot) throw new ApiError("Not a commune member", 403);
      snapshot.announcements = [{ id: `ann-${newId()}`, title: input.title, body: input.body, authorId: MAYA.id, createdAt: new Date().toISOString(),
        needsAcknowledgement: input.needsAcknowledgement, acknowledgements: [] }, ...(snapshot.announcements ?? [])];
    },
    async claimTask(operationId, input) {
      for (const snapshot of data) {
        const item = snapshot.operations?.find((candidate) => candidate.id === operationId);
        if (!item) continue;
        if (item.status !== "open") throw new ApiError("This task is already done", 409);
        if (input.expectedDate !== item.date || item.assigneeId) throw new ApiError("This task has already moved on. Refresh to see who has it now.", 409);
        item.assigneeId = input.toMemberId;
        return;
      }
      throw new ApiError("This task has been removed", 404);
    },
    async createCommune(input) {
      const id = `demo-${newId()}`;
      data.push({
        commune: { id, name: input.name, kind: input.kind, currency: input.currency, role: "admin", memberCount: 1,
          address: input.address ?? undefined, destination: input.destination ?? undefined },
        members: [{ ...PEOPLE.maya, name: viewer().name, role: "admin", active: true }],
        expenses: [], funds: [], notifications: [], reminderTargets: [], notes: [], operations: [],
        recurringBills: [], splitTemplates: [], payLinks: {}, activityEvents: [],
      });
      return id;
    },
    async invite(communeId, email) {
      if (!data.some((snapshot) => snapshot.commune.id === communeId)) throw new Error("That commune isn’t here any more.");
      const token = Array.from(email.trim().toLowerCase()).reduce((hash, ch) => (hash * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, "0");
      return { url: `https://app.ourcommune.io/invite?token=demo${token}` };
    },
    async invitePerson(communeId, name, sentVia) {
      if (!data.some((snapshot) => snapshot.commune.id === communeId)) throw new Error("That commune isn’t here any more.");
      const tidy = name.trim().replace(/\s+/g, " ");
      if (!tidy || tidy.length > 80) throw new ApiError("Give their name, up to 80 characters", 400);
      const token = `demo${newId().replace(/[^0-9a-z]/gi, "").slice(0, 12)}`;
      const list = demoInvites.get(communeId) ?? [];
      list.unshift({ id: token, name: tidy, email: false, sentVia, createdAt: new Date().toISOString() });
      demoInvites.set(communeId, list);
      return { url: `https://app.ourcommune.io/invite?token=${token}` };
    },
    async myInvites() {
      if (!samAsked || !data.some((item) => item.commune.id === "demo-park") || data.some((item) => item.commune.id === "demo-elm")) return [];
      const at = Date.now();
      return [{ id: "mi-elm", communeId: "demo-elm", communeName: "22 Elm Road", invitedByName: "Sam",
        createdAt: new Date(at - 2 * 3600000).toISOString(), expiresAt: new Date(at + 6 * 86400000).toISOString() }];
    },
    async acceptMyInvite(inviteId) {
      if (inviteId !== "mi-elm" || (!samAsked && samNoAt === null)) throw new ApiError("This invitation is no longer open", 403);
      samAsked = false; samNoAt = null;
      return await this.acceptInvite("demo");
    },
    async declineMyInvite() { samAsked = false; samNoAt = Date.now(); },
    async declinedInvites() {
      if (samNoAt === null || data.some((item) => item.commune.id === "demo-elm")) return [];
      return [{ id: "mi-elm", communeId: "demo-elm", communeName: "22 Elm Road", invitedByName: "Sam",
        declinedAt: new Date(samNoAt).toISOString(), keepUntil: new Date(samNoAt + 30 * 86400000).toISOString() }];
    },
    async restoreMyInvite() { if (samNoAt !== null) { samAsked = true; samNoAt = null; } },
    async waitingInvites(communeId) { return [...(demoInvites.get(communeId) ?? [])]; },
    async emailInvitation(token) {
      // The demo sends nothing; it only checks the invitation came from here.
      if (!token.startsWith("demo")) throw new Error("That invitation isn’t here any more.");
    },
    async nudge(shareId) {
      for (const snapshot of data) {
        const target = snapshot.reminderTargets.find((item) => item.sourceId === shareId);
        if (target) { target.lastSentAt = new Date().toISOString(); return; }
      }
      throw new ApiError("Nothing to nudge", 404);
    },
    async markRead(notificationId) {
      for (const snapshot of data) for (const item of snapshot.notifications) if (item.id === notificationId) item.readAt ??= new Date().toISOString();
    },
    async myPayLinks() { return myLinks(); },
    async myPlan() {
      const p = demoPlan.get();
      return { plan: p.plan, status: p.status, endsOn: p.endsOn, trialUsed: demoPlan.weekUsed() };
    },
    async communePlan(communeId) {
      const snapshot = data.find((item) => item.commune.id === communeId);
      const people = snapshot?.members.length ?? 1;
      const payer = homes.landlord(communeId);
      if (payer) return { hostName: "Maya", youAreHost: true, plan: null, status: "none", endsOn: null, covered: true, paused: null, people, peopleUsed: null, peopleLimit: null, paidBy: { name: payer, endsOn: null } };
      const sample = communeId.startsWith("demo-");
      // The plan's total: everyone in this host's communes, not only this one.
      const peopleUsed = data.filter((item) => item.commune.id.startsWith("demo-") === sample).reduce((sum, item) => sum + item.members.length, 0);
      // The sample communes are Maya's, on Pro. A commune made in this build is yours, on the plan you picked here.
      if (sample) return { hostName: "Maya", youAreHost: true, plan: "pro", status: "active", endsOn: addDays(todayIso(), 23), covered: true, paused: null, people, peopleUsed, peopleLimit: planById("pro").people, paidBy: null };
      const p = demoPlan.get();
      const covered = covers(p);
      return { hostName: "You", youAreHost: true, plan: p.plan, status: p.status, endsOn: p.endsOn, covered, paused: null, people, peopleUsed: covered ? peopleUsed : null, peopleLimit: p.plan ? planById(p.plan).people : null, paidBy: null };
    },
    async savePayLink(provider: PayProvider, input: PayLinkInput) {
      const handle = (input.handle ?? "").trim().replace(/^(https?:\/\/)?(www\.)?(monzo\.me|paypal\.me|revolut\.me)\//i, "").replace(/^@/, "").replace(/\/.*$/, "");
      const sortCode = (input.sortCode ?? "").replace(/[\s-]/g, "");
      const accountNumber = (input.accountNumber ?? "").replace(/\s/g, "");
      if (provider === "bank") {
        if (!input.accountName?.trim()) throw new ApiError("Enter the name on the account, up to 60 characters", 400);
        if (!/^\d{6}$/.test(sortCode)) throw new ApiError("Enter a six-digit sort code, for example 20-45-77", 400);
        if (!/^\d{8}$/.test(accountNumber)) throw new ApiError("Enter an eight-digit account number", 400);
      } else if (!/^[A-Za-z0-9._-]{1,40}$/.test(handle)) {
        throw new ApiError("Enter your username: letters, numbers, dots, dashes or underscores, up to 40", 400);
      }
      const kept = myLinks().find((item) => item.provider === provider)?.preferred ?? false;
      const link: PayLink = provider === "bank"
        ? { provider, handle: null, accountName: input.accountName!.trim(), sortCode, accountNumber, preferred: kept }
        : { provider, handle, accountName: null, sortCode: null, accountNumber: null, preferred: kept };
      return setMyLinks(parsePayLinks([...myLinks().filter((item) => item.provider !== provider), link]));
    },
    async removePayLink(provider) { return setMyLinks(myLinks().filter((item) => item.provider !== provider)); },
    async setPreferredPayLink(provider) {
      if (provider && !myLinks().some((item) => item.provider === provider)) throw new ApiError("Add that way to be paid before making it your favourite", 400);
      return setMyLinks(parsePayLinks(myLinks().map((item) => ({ ...item, preferred: item.provider === provider }))));
    },
    async setChatLink(communeId, link) {
      const snapshot = data.find((candidate) => candidate.commune.id === communeId);
      if (!snapshot) throw new ApiError("Not a commune member", 403);
      if (snapshot.commune.role !== "admin") throw new ApiError("Only a commune admin can change the group chat link", 403);
      const tidy = tidyGroupLink(link);
      if (tidy === null) throw new ApiError("Paste a WhatsApp group invite link. It starts with https://chat.whatsapp.com/", 400);
      snapshot.commune.chatLink = tidy;
      return tidy;
    },
    // "demo" is the invitation the Help screen's "Preview joining" opens: Theo
    // asks Maya to join 22 Elm Road. Joining adds a commune with one bill and
    // one chore that are hers from today, and nothing from before.
    async previewInvite(token) {
      if (token !== "demo") return null;
      if (data.some((snapshot) => snapshot.commune.id === "demo-elm")) return null;
      return { communeName: "22 Elm Road", kind: "household", inviterName: "Theo", people: ["Theo", "Jean Phil", "Mei"] };
    },
    async acceptInvite(token) {
      if (token !== "demo") throw new ApiError("This invitation has expired or been used", 410);
      if (data.some((snapshot) => snapshot.commune.id === "demo-elm")) return "demo-elm";
      const today = now();
      const people = [MAYA.id, "demo-sam", "demo-jordan", "demo-alex"];
      const share = (n: number, userId: string, amountMinor: number, paid: boolean): Share =>
        ({ id: `share-elm-${n}-${userId}`, userId, amountMinor, settledMinor: paid ? amountMinor : 0, paymentReports: [] });
      data.push({
        commune: { id: "demo-elm", name: "22 Elm Road", kind: "household", currency: "GBP", role: "member", memberCount: 4 },
        members: [
          { ...PEOPLE.sam, role: "admin", active: true }, { ...PEOPLE.jordan, role: "member", active: true },
          { ...PEOPLE.alex, role: "member", active: true }, { ...PEOPLE.maya, name: viewer().name, role: "member", active: true },
        ],
        expenses: [{
          id: "exp-elm-1", title: "Broadband", category: "Bills", amountMinor: 4000, paidByUserId: "demo-sam",
          dueOn: addDays(today, 3), createdAt: `${today}T08:00:00Z`, version: 1, voidedAt: null,
          shares: people.map((userId) => share(1, userId, 1000, userId === "demo-sam")),
        }],
        funds: [], notifications: [], reminderTargets: [],
        notes: [{ id: "note-elm-wifi", title: "Wi-Fi and bins", lede: "Network ElmRoad5G. Bins go out on Thursday night." }],
        operations: [{ id: "op-elm-bins", kind: "task", title: "Put the bins out", date: addDays(today, 2), allDay: true,
          assigneeId: MAYA.id, rotationIds: [MAYA.id, "demo-jordan", "demo-alex", "demo-sam"], repeat: "weekly", status: "open" }],
        recurringBills: [], splitTemplates: [], payLinks: {}, activityEvents: [],
      });
      return "demo-elm";
    },
    async joinState(communeId) { return joinStateOf(communeId); },
    async setJoinMode(communeId, mode) {
      if (joinStateOf(communeId) && data.find((item) => item.commune.id === communeId)?.commune.role !== "admin") {
        throw new ApiError("Only an admin can change how people join", 403);
      }
      joinModes.set(communeId, mode);
      if (mode === "off") joinCodes = joinCodes.filter((code) => code.communeId !== communeId);
      return joinStateOf(communeId);
    },
    async createJoinCode(communeId, kind) {
      const state = joinStateOf(communeId);
      if (state.joinMode === "off") throw new ApiError("Joining by code is turned off for this commune", 409);
      if (kind === "sticker") joinCodes = joinCodes.filter((code) => !(code.communeId === communeId && code.kind === "sticker"));
      const code = { id: `jc-${newId()}`, communeId, kind, token: hex(), code: shortCodeFor(data.find((item) => item.commune.id === communeId)?.commune.name ?? ""), createdAt: new Date().toISOString(),
        expiresAt: kind === "now" ? new Date(Date.now() + 3600_000).toISOString() : null };
      joinCodes.push(code);
      const { communeId: _, ...shown } = code;
      return shown;
    },
    async revokeJoinCode(codeId) { joinCodes = joinCodes.filter((code) => code.id !== codeId); },
    async findJoinCode(typed) {
      const short = tidyShortCode(typed);
      if (!short) return null;
      const own = joinCodes.find((item) => item.code === short && (!item.expiresAt || new Date(item.expiresAt) > new Date()));
      // Any other well-formed code opens the sample house next door, so joining can be tried.
      return own?.token ?? DEMO_ELM_STICKER;
    },
    async previewJoinCode(token) {
      if (token === DEMO_ELM_STICKER) {
        if (elmAsked && Date.now() - elmAsked > 20_000) await this.acceptInvite("demo");
        if (data.some((snapshot) => snapshot.commune.id === "demo-elm")) {
          return { communeName: "22 Elm Road", communeKind: "household", memberCount: 4, joinMode: "approve", alreadyMember: true, waiting: false };
        }
        return { communeName: "22 Elm Road", communeKind: "household", memberCount: 3, joinMode: "approve", alreadyMember: false, waiting: elmAsked !== null };
      }
      const code = joinCodes.find((item) => item.token === token && (!item.expiresAt || new Date(item.expiresAt) > new Date()));
      const snapshot = code && data.find((item) => item.commune.id === code.communeId);
      if (!code || !snapshot || (joinModes.get(code.communeId) ?? "approve") === "off") return null;
      return { communeName: snapshot.commune.name, communeKind: snapshot.commune.kind, memberCount: snapshot.members.length,
        joinMode: joinModes.get(code.communeId) ?? "approve", alreadyMember: true, waiting: false };
    },
    async requestToJoin(token) {
      if (token === DEMO_ELM_STICKER) {
        if (data.some((snapshot) => snapshot.commune.id === "demo-elm")) return { status: "already_member", communeId: "demo-elm" };
        elmAsked ??= Date.now();
        return { status: "pending", requestId: "jr-maya-elm" };
      }
      const code = joinCodes.find((item) => item.token === token);
      if (!code) throw new ApiError("This code no longer works. Ask for a new one.", 410);
      return { status: "already_member", communeId: code.communeId };
    },
    async decideJoinRequest(requestId, decision) {
      const request = joinRequests.find((item) => item.id === requestId);
      if (!request) throw new ApiError("This request was already answered", 409);
      joinRequests = joinRequests.filter((item) => item.id !== requestId);
      if (decision === "approve") {
        const snapshot = data.find((item) => item.commune.id === request.communeId)!;
        snapshot.members = [...snapshot.members, { userId: request.userId, name: request.name, email: request.email ?? undefined, role: "member", active: true }];
        snapshot.commune.memberCount = snapshot.members.length;
      }
      return joinStateOf(request.communeId);
    },

    // ---- Editing ----
    async updateCommune(communeId, input) {
      const snapshot = data.find((candidate) => candidate.commune.id === communeId);
      if (!snapshot) throw new ApiError("Not a commune member", 403);
      if (snapshot.commune.role !== "admin") throw new ApiError("Only an admin can change the commune", 403);
      if (input.currency !== snapshot.commune.currency && snapshot.expenses.length) throw new ApiError("The currency can’t change once there are bills", 409);
      Object.assign(snapshot.commune, { name: input.name, kind: input.kind, currency: input.currency, address: input.address ?? undefined,
        destination: input.destination ?? undefined, stayName: input.stayName, stayAddress: input.stayAddress });
    },
    async leaveCommune(communeId) {
      const index = data.findIndex((candidate) => candidate.commune.id === communeId);
      if (index < 0) throw new ApiError("Not a commune member", 403);
      if (data.length === 1) throw new ApiError("You can’t leave your only commune in the demo", 409);
      data.splice(index, 1);
    },
    async correctExpense(expenseId, input) {
      const found = data.flatMap((snapshot) => snapshot.expenses).find((item) => item.id === expenseId);
      if (!found || found.voidedAt) throw new ApiError("That bill is no longer here", 404);
      if ((found.version ?? 1) !== input.expectedVersion) throw new ApiError("Someone changed this bill while you were editing. Open it again.", 409);
      if (input.shares.reduce((sum, item) => sum + item.amountMinor, 0) !== input.amountMinor) throw new ApiError("The shares must add up to the amount", 400);
      if (!input.reason.trim()) throw new ApiError("Say why it changed", 400);
      const settled = new Map(found.shares.map((share) => [share.userId, share]));
      found.shares = input.shares.map((share) => {
        const before = settled.get(share.userId);
        return before ? { ...before, amountMinor: share.amountMinor, settledMinor: share.userId === input.paidByUserId ? share.amountMinor : Math.min(before.settledMinor, share.amountMinor) }
          : { id: `share-${newId()}`, userId: share.userId, amountMinor: share.amountMinor, settledMinor: share.userId === input.paidByUserId ? share.amountMinor : 0, paymentReports: [] };
      });
      Object.assign(found, { title: input.title, amountMinor: input.amountMinor, category: input.category, dueOn: input.dueOn,
        paidByUserId: input.paidByUserId, version: (found.version ?? 1) + 1 });
    },
    async voidExpense(expenseId, input) {
      for (const snapshot of data) {
        const found = snapshot.expenses.find((item) => item.id === expenseId && !item.voidedAt);
        if (!found) continue;
        if ((found.version ?? 1) !== input.expectedVersion) throw new ApiError("Someone changed this bill while you were editing. Open it again.", 409);
        Object.assign(found, { voidedAt: new Date().toISOString(), version: (found.version ?? 1) + 1 });
        return;
      }
      throw new ApiError("That bill is no longer here", 404);
    },
    async updateTask(operation, input) {
      const found = data.flatMap((snapshot) => snapshot.operations ?? []).find((item) => item.id === operation.id);
      if (!found) throw new ApiError("This task has been removed", 404);
      if ((found.version ?? 1) !== input.expectedVersion) throw new ApiError("Someone changed this while you were editing. Open it again.", 409);
      Object.assign(found, { title: input.title, date: input.date, assigneeId: input.assigneeId ?? input.rotationIds?.[0] ?? null,
        rotationIds: input.rotationIds, repeat: input.repeat, notes: input.notes ?? undefined, version: (found.version ?? 1) + 1 });
    },
    async removeTask(operationId) {
      for (const snapshot of data) {
        if (!snapshot.operations?.some((item) => item.id === operationId)) continue;
        snapshot.operations = snapshot.operations.filter((item) => item.id !== operationId);
        return;
      }
      throw new ApiError("This task has been removed", 404);
    },
    async updateNote(noteId, input) {
      const found = data.flatMap((snapshot) => snapshot.notes ?? []).find((item) => item.id === noteId);
      if (!found) throw new ApiError("This note has been removed", 404);
      if ((found.version ?? 1) !== input.expectedVersion) throw new ApiError("Someone changed this note while you were editing. Open it again.", 409);
      Object.assign(found, { title: input.title, pill: input.pill ?? undefined, lede: input.lede ?? undefined, body: input.body ?? undefined,
        facts: input.facts, version: (found.version ?? 1) + 1 });
    },
    async removeNote(noteId) {
      for (const snapshot of data) {
        if (!snapshot.notes?.some((item) => item.id === noteId)) continue;
        snapshot.notes = snapshot.notes.filter((item) => item.id !== noteId);
        return;
      }
      throw new ApiError("This note has been removed", 404);
    },
    async archiveAnnouncement(announcementId) {
      for (const snapshot of data) {
        if (!snapshot.announcements?.some((item) => item.id === announcementId)) continue;
        snapshot.announcements = snapshot.announcements.filter((item) => item.id !== announcementId);
        return;
      }
      throw new ApiError("That announcement is no longer here", 404);
    },
  };
  return self;
}
