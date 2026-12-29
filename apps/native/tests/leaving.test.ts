// @vitest-environment node
import { describe, expect, it } from "vitest";
import { demoBackend } from "../src/lib/demo";
import { firstName } from "../src/lib/format";
import { landlordLine, partingLine, partings, unsettledLine } from "../src/lib/leaving";
import type { OperatorAccount } from "../src/lib/operators";
import type { Member, Snapshot } from "../src/lib/types";

const commune = (members: Member[]): Snapshot => ({ commune: { id: "c", name: "Park Street", kind: "household", currency: "GBP", role: "admin" }, members, expenses: [] } as unknown as Snapshot);
const me: Member = { userId: "me", name: "Maya Ferreira", role: "admin" };
const theo: Member = { userId: "theo", name: "Theo Marsh", role: "member" };
const phil: Member = { userId: "phil", name: "Jean Phil Boa", role: "member" };
const line = (members: Member[]) => partingLine(partings([commune(members)], "me")[0]);

describe("what deleting an account does to each commune", () => {
  it("deletes one that nobody else is in, even if someone once was", () => {
    expect(partings([commune([me])], "me")[0]).toMatchObject({ goes: true, heir: null });
    expect(line([me, { ...theo, active: false }])).toBe("Only you are in it, so it’s deleted too");
  });

  it("hands one over to whoever has been there longest when no other admin is left", () => {
    expect(line([me, phil, theo])).toBe("Jean Phil becomes the admin");
    expect(line([{ ...theo, active: false }, me, phil])).toBe("Jean Phil becomes the admin");
  });

  it("changes nothing else for one that keeps an admin", () => {
    expect(line([me, theo, { ...phil, role: "admin" }])).toBe("Carries on without you");
    expect(line([{ ...me, role: "member" }, { ...theo, role: "admin" }])).toBe("Carries on without you");
    // An admin who has left doesn't count.
    expect(line([me, theo, { ...phil, role: "admin", active: false }])).toBe("Theo becomes the admin");
  });

  it("says what happens to a landlord's account", () => {
    const account = (team: [string, string][], homes: string[] = []) => landlordLine({ today: "2026-12-29", me: { id: "me", name: "Maya Ferreira", role: "owner" },
      team: [["me", "owner"], ...team].map(([name, role]) => ({ id: name, name, role })), homes: homes.map((state) => ({ state })) } as unknown as OperatorAccount);
    expect(account([])).toBe("Only you are on its team, so it closes too.");
    expect(account([], ["new", "on"])).toBe("Only you are on its team, so it closes too. Its homes stay covered until Thursday 31 December.");
    expect(account([["Bea Hill", "repairs"], ["Cal Reed", "homes"]], ["on"])).toBe("Bea becomes the owner");
    expect(account([["Bea Hill", "repairs"], ["Cal Reed", "owner"]])).toBe("Carries on without you");
  });

  it("points out what isn't settled, either way round, and nothing when all is", () => {
    expect(unsettledLine("", "")).toBeNull();
    expect(unsettledLine("£24.50", "")).toMatch(/^You still owe £24\.50\. Deleting/);
    expect(unsettledLine("", "£12")).toMatch(/^You’re still owed £12\. Deleting/);
    expect(unsettledLine("£24.50", "£12")).toMatch(/^You still owe £24\.50 and are owed £12\. Deleting/);
  });

  it("never calls someone who has gone just “Former”", () => {
    expect(firstName("Former member")).toBe("Former member");
    expect(firstName("A former member")).toBe("A former member");
    expect(firstName("Formeria Members")).toBe("Formeria");
  });

  it("signs the sample account out, and it comes back as it was", async () => {
    const backend = demoBackend();
    await backend.signIn("", "");
    const before = (await backend.communes()).length;
    await backend.deleteAccount();
    expect(await backend.me()).toBeNull();
    await backend.signIn("", "");
    expect(await backend.communes()).toHaveLength(before);
  });
});
