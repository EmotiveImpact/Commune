// @vitest-environment node
import { describe, expect, it } from "vitest";
import { emailOf, hostAddGuest, hostSet, hostSync, join, LIMITS, mailed, markPaid, maskEmail, members, newTable, remindersDue, setEmail, sharesDue, tick, view, type TableData } from "../src/table";
import { renderMail } from "../src/email";

let counter = 0;
const nextId = () => `id${(counter += 1)}`;

const body = (change: Record<string, unknown> = {}) => ({
  title: "The Crown", day: "2026-12-20", currency: "GBP",
  host: { name: "Edem Smith", member: "user-edem" },
  pay: { provider: "monzo", handle: "edem", sortCode: "12-34-56", accountNumber: "12345678" },
  items: {
    lines: [
      { name: "Fish and chips", minor: 1550, group: 0, unit: 0, units: 2 },
      { name: "Fish and chips", minor: 1550, group: 0, unit: 1, units: 2 },
      { name: "Burger", minor: 1400, group: 1, unit: 0, units: 1 },
      { name: "Nachos", minor: 900, group: 2, unit: 0, units: 1 },
    ],
    extras: [{ kind: "service", name: "Service 12.5%", minor: 675 }],
  },
  totalMinor: 6075,
  ...change,
});

function table(change: Record<string, unknown> = {}): TableData {
  const made = newTable(body(change), 1_000, "host-seat", nextId);
  if (typeof made === "string") throw new Error(made);
  return made;
}

function joined(at: TableData, who: Parameters<typeof join>[1]) {
  const result = join(at, who, nextId);
  if (typeof result === "string") throw new Error(result);
  return result;
}

describe("making a table", () => {
  it("keeps the first name only and never the bank details", () => {
    const made = table();
    expect(made.host.name).toBe("Edem");
    expect(made.pay).toEqual({ provider: "monzo", handle: "edem", accountName: null, sortCode: null, accountNumber: null });
    expect(made.order).toEqual([made.hostId]);
    expect(made.people[made.hostId].seat).toBe("host-seat");
  });

  it("gives the host a random id, so their Commune id is not on the page", () => {
    const made = table();
    expect(made.hostId).not.toContain("user-edem");
    expect(JSON.stringify(view(made))).not.toContain("user-edem");
  });

  it("refuses a bank account as the way to pay", () => {
    expect(table({ pay: { provider: "bank", handle: null, sortCode: "12-34-56", accountNumber: "12345678" } }).pay).toBeNull();
  });

  it("says what is wrong with a broken table", () => {
    expect(newTable(null, 0, "s", nextId)).toMatch(/JSON/);
    expect(newTable(body({ currency: "JPY" }), 0, "s", nextId)).toMatch(/missing/);
    expect(newTable(body({ totalMinor: -5 }), 0, "s", nextId)).toMatch(/missing/);
    expect(newTable(body({ title: "x".repeat(LIMITS.title + 1) }), 0, "s", nextId)).toMatch(/missing/);
    expect(newTable(body({ items: { lines: [], extras: [] } }), 0, "s", nextId)).toMatch(/missing/);
    expect(newTable(body({ items: { lines: [{ name: "A", minor: 100, group: 0, unit: 2, units: 2 }], extras: [] } }), 0, "s", nextId)).toMatch(/missing/);
  });
});

describe("joining", () => {
  it("lets a friend in by first name, and back in with their seat", () => {
    const at = table();
    const kofi = joined(at, { name: "  Kofi Mensah " });
    expect(at.people[kofi.id]).toMatchObject({ name: "Kofi", member: null, paid: false });
    expect(joined(at, { name: "anything", seat: kofi.seat })).toEqual(kofi);
    expect(at.order).toHaveLength(2);
  });

  it("lets the host back in with the seat the app was given", () => {
    const at = table();
    expect(joined(at, { name: "", seat: "host-seat" }).id).toBe(at.hostId);
  });

  it("keeps a housemate to one place at the table", () => {
    const at = table();
    joined(at, { name: "Mei", member: "user-mei" });
    expect(join(at, { name: "Mei", member: "user-mei" }, nextId)).toMatch(/already joined/);
    expect(join(at, { name: "Someone", member: "user-edem" }, nextId)).toMatch(/already joined/);
  });

  it("needs a name, refuses markup, and stops at a closed or full table", () => {
    const at = table();
    expect(join(at, { name: "   " }, nextId)).toMatch(/first name/);
    expect(join(at, { name: "<b>" }, nextId)).toMatch(/first name/);
    expect(at.people[joined(at, { name: "Jean Phil Mensah" }).id].name).toBe("Jean Phil");
    at.closed = true;
    expect(join(at, { name: "Late" }, nextId)).toMatch(/closed/);
    const full = table();
    for (let i = 1; i < LIMITS.people; i += 1) joined(full, { name: `P${i}` });
    expect(join(full, { name: "One more" }, nextId)).toMatch(/full/);
  });

  it("tells only the host which ids are housemates", () => {
    const at = table();
    const mei = joined(at, { name: "Mei", member: "user-mei" });
    joined(at, { name: "Kofi" });
    expect(members(at)).toEqual({ [at.hostId]: "user-edem", [mei.id]: "user-mei" });
    expect(view(at).people.map((p) => p.member)).toEqual([true, true, false]);
  });
});

describe("ticking and sharing", () => {
  it("ticks, unticks and shares a line to the penny", () => {
    const at = table();
    const kofi = joined(at, { name: "Kofi" }).id;
    const mei = joined(at, { name: "Mei", member: "user-mei" }).id;
    expect(tick(at, kofi, 0, true)).toBe(true);
    expect(tick(at, kofi, 0, true)).toBe(false);
    expect(tick(at, mei, 3, undefined)).toBe(true);
    expect(tick(at, kofi, 3, true)).toBe(true);
    expect(tick(at, at.hostId, 1, true)).toBe(true);
    expect(tick(at, at.hostId, 2, true)).toBe(true);
    const seen = view(at);
    expect(seen.lineShares[3]).toEqual({ [mei]: 450, [kofi]: 450 });
    expect(seen.untaken).toBe(0);
    expect(seen.ready).toBe(true);
    const owed = Object.values(seen.parts).reduce((sum, part) => sum + part.itemsMinor + part.extrasMinor, 0);
    expect(owed).toBe(6075);
    expect(seen.parts[kofi]).toEqual({ itemsMinor: 2000, extrasMinor: 250 });
    expect(tick(at, kofi, 3, false)).toBe(true);
    expect(view(at).lineShares[3]).toEqual({ [mei]: 900 });
  });

  it("ignores lines that aren't there and people who haven't joined", () => {
    const at = table();
    expect(tick(at, "g:nobody", 0, true)).toBe(false);
    expect(tick(at, at.hostId, 9, true)).toBe(false);
    expect(tick(at, at.hostId, 1.5, true)).toBe(false);
    at.closed = true;
    expect(tick(at, at.hostId, 0, true)).toBe(false);
  });

  it("gives each friend without Commune a pay link for their part, and none to housemates", () => {
    const at = table();
    const kofi = joined(at, { name: "Kofi" }).id;
    const mei = joined(at, { name: "Mei", member: "user-mei" }).id;
    tick(at, kofi, 0, true);
    tick(at, mei, 1, true);
    tick(at, at.hostId, 2, true);
    expect(view(at).pay).toEqual({});
    tick(at, at.hostId, 3, true);
    const seen = view(at);
    expect(seen.ready).toBe(true);
    expect(seen.pay[kofi]).toBe("https://monzo.me/edem/17.44?d=The%20Crown");
    expect(seen.pay[mei]).toBeUndefined();
    expect(seen.pay[at.hostId]).toBeUndefined();
  });

  it("lets a friend say they've paid, but not the host", () => {
    const at = table();
    const kofi = joined(at, { name: "Kofi" }).id;
    expect(markPaid(at, kofi, true)).toBe(true);
    expect(markPaid(at, kofi, true)).toBe(false);
    expect(markPaid(at, at.hostId, true)).toBe(false);
    expect(view(at).people.find((p) => p.id === kofi)?.paid).toBe(true);
  });
});

describe("what only the host can change", () => {
  it("replaces the list and hand-outs, dropping anyone not at the table", () => {
    const at = table();
    const kofi = joined(at, { name: "Kofi" }).id;
    const ok = hostSync(at, {
      items: { lines: [{ name: "Fish and chips", minor: 3100, group: 0, unit: 0, units: 1 }], extras: [] },
      totalMinor: 3100, claims: { 0: [kofi, kofi, "g:stranger"], 5: [kofi] }, extrasBy: "equally",
    });
    expect(ok).toBe(true);
    expect(at.claims).toEqual({ 0: [kofi] });
    expect(at.extrasBy).toBe("equally");
    expect(hostSync(at, { totalMinor: 0 })).toBe(false);
    expect(hostSync(at, { items: { lines: "no" } })).toBe(false);
  });

  it("hands out one line without touching the others", () => {
    const at = table();
    const kofi = joined(at, { name: "Kofi" }).id;
    tick(at, kofi, 0, true);
    expect(hostSet(at, 2, [at.hostId, kofi, "g:stranger", at.hostId])).toBe(true);
    expect(at.claims).toEqual({ 0: [kofi], 2: [at.hostId, kofi] });
    expect(hostSet(at, 2, [at.hostId, kofi])).toBe(false);
    expect(hostSet(at, 0, [])).toBe(true);
    expect(at.claims).toEqual({ 2: [at.hostId, kofi] });
    expect(hostSet(at, 7, [kofi])).toBe(false);
  });

  it("adds someone with no phone by name", () => {
    const at = table();
    const id = hostAddGuest(at, "Gran", nextId);
    expect(id && at.people[id].name).toBe("Gran");
    expect(hostAddGuest(at, "", nextId)).toBeNull();
  });

  it("lets a housemate the host put at the table take their own place", () => {
    const at = table();
    const theo = hostAddGuest(at, "Theo", nextId, "user-theo")!;
    tick(at, theo, 2, true);
    expect(members(at)[theo]).toBe("user-theo");
    expect(view(at).people.find((p) => p.id === theo)?.added).toBe(true);
    const own = joined(at, { name: "Theodore", member: "user-theo" });
    expect(own.id).toBe(theo);
    expect(at.people[theo].name).toBe("Theodore");
    expect(at.people[theo].added).toBeUndefined();
    expect(at.claims[2]).toEqual([theo]);
    expect(join(at, { name: "Theo", member: "user-theo" }, nextId)).toMatch(/already joined/);
  });
});

describe("a guest's share by email", () => {
  /** Kofi (a friend) and Mei (a housemate) at a table where everything is picked. */
  function picked() {
    const at = table();
    const kofi = joined(at, { name: "Kofi" }).id;
    const mei = joined(at, { name: "Mei", member: "user-mei" }).id;
    tick(at, kofi, 0, true); tick(at, mei, 1, true); tick(at, at.hostId, 2, true); tick(at, at.hostId, 3, true);
    return { at, kofi, mei };
  }

  it("takes an address from a guest only, and never shows it", () => {
    const { at, kofi, mei } = picked();
    expect(setEmail(at, kofi, "  Kofi@Example.com ")).toEqual({ to: "k•••@example.com" });
    expect(at.people[kofi].email).toBe("kofi@example.com");
    expect(setEmail(at, mei, "mei@example.com")).toMatch(/Only guests/);
    expect(setEmail(at, at.hostId, "edem@example.com")).toMatch(/Only guests/);
    expect(JSON.stringify(view(at))).not.toContain("example.com");
  });

  it("refuses things that aren't addresses", () => {
    for (const bad of ["kofi", "kofi@", "@x.com", "a b@x.com", "<a>@x.com", "a@x", 5, null]) expect(emailOf(bad)).toBeNull();
    expect(emailOf("first.last+meal@mail.co.uk")).toBe("first.last+meal@mail.co.uk");
    expect(maskEmail("kofi@example.com")).toBe("k•••@example.com");
  });

  it("stops one phone emailing address after address", () => {
    const { at, kofi } = picked();
    for (let n = 1; n <= LIMITS.emailSets; n += 1) expect(setEmail(at, kofi, `k${n}@example.com`)).toEqual({ to: `k•••@example.com` });
    expect(setEmail(at, kofi, "k9@example.com")).toMatch(/too many/);
    expect(setEmail(at, kofi, "")).toEqual({ to: null });
    expect(at.people[kofi].email).toBeUndefined();
  });

  it("sends the share only once everything is picked, once per address", () => {
    const at = table();
    const kofi = joined(at, { name: "Kofi" }).id;
    tick(at, kofi, 0, true);
    setEmail(at, kofi, "kofi@example.com");
    expect(sharesDue(at)).toEqual([]);
    tick(at, at.hostId, 1, true); tick(at, at.hostId, 2, true); tick(at, at.hostId, 3, true);
    const [mail] = sharesDue(at);
    expect(mail).toMatchObject({ id: kofi, kind: "share", to: "kofi@example.com", amountMinor: 1744, payHref: "https://monzo.me/edem/17.44?d=The%20Crown" });
    expect(mail.lines).toEqual([{ name: "Fish and chips", minor: 1550, shared: false }]);
    mailed(at, mail, 5_000);
    expect(sharesDue(at)).toEqual([]);
    setEmail(at, kofi, "kofi@work.example.com");
    expect(sharesDue(at)).toHaveLength(1);
  });

  it("sends nothing to someone who has said they've paid", () => {
    const { at, kofi } = picked();
    setEmail(at, kofi, "kofi@example.com");
    markPaid(at, kofi, true);
    expect(sharesDue(at)).toEqual([]);
  });

  it("reminds once, a while after the share, and only if not paid", () => {
    const { at, kofi } = picked();
    setEmail(at, kofi, "kofi@example.com");
    mailed(at, sharesDue(at)[0], 10_000);
    expect(remindersDue(at, 10_500, 1_000)).toEqual([]);
    const [reminder] = remindersDue(at, 11_000, 1_000);
    expect(reminder).toMatchObject({ kind: "reminder", to: "kofi@example.com", amountMinor: 1744 });
    mailed(at, reminder, 11_000);
    expect(remindersDue(at, 99_000, 1_000)).toEqual([]);
    const other = picked();
    setEmail(other.at, other.kofi, "kofi@example.com");
    mailed(other.at, sharesDue(other.at)[0], 10_000);
    markPaid(other.at, other.kofi, true);
    expect(remindersDue(other.at, 99_000, 1_000)).toEqual([]);
  });

  it("writes an email about the bill, with names kept as text and a small line about Commune", () => {
    const { at, kofi } = picked();
    at.people[kofi].name = "Kofi<b>";
    setEmail(at, kofi, "kofi@example.com");
    const mail = sharesDue(at)[0];
    const share = renderMail(mail, { title: "The Crown", host: "Edem", day: "2026-12-20", currency: "GBP", payWith: "monzo", tableUrl: "https://tables.example/t/abc" });
    expect(share.subject).toBe("Your share of The Crown: £17.44 to Edem");
    expect(share.html).toContain("Pay with Monzo");
    expect(share.html).toContain('href="https://monzo.me/edem/17.44?d=The%20Crown"');
    expect(share.html).toContain("Kofi&lt;b&gt;");
    expect(share.html).not.toContain("Kofi<b>");
    expect(share.html).toContain("Want to try it?");
    expect(share.text).toContain("Open the table: https://tables.example/t/abc");
    expect(share.html).not.toMatch(/\u2014/);
    const reminder = renderMail({ ...mail, kind: "reminder" }, { title: "The Crown", host: "Edem", day: "2026-12-20", currency: "GBP", payWith: "monzo", tableUrl: "javascript:alert(1)" });
    expect(reminder.subject).toBe("Reminder: £17.44 to Edem for The Crown");
    expect(reminder.html).toContain("This is the only reminder.");
    expect(reminder.html).not.toContain("javascript:");
  });
});
