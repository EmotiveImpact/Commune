// @vitest-environment node
import { describe, expect, it } from "vitest";
import { demoBackend } from "../src/lib/demo";
import { daysLeft } from "../src/lib/joinCodes";
import { shareLink } from "../src/lib/inviteLink";

describe("inviting one person from contacts (demo)", () => {
  it("makes a link for them and lists them as waiting", async () => {
    const backend = demoBackend();
    await backend.signIn("maya@example.com", "x");
    const [commune] = await backend.communes();
    const { url } = await backend.invitePerson(commune.id, "  Theo   Lambert ", "whatsapp");
    expect(shareLink(url)).toMatch(/^https:\/\/app\.ourcommune\.io\/join\/demo/);
    const waiting = await backend.waitingInvites(commune.id);
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({ name: "Theo Lambert", email: false, sentVia: "whatsapp" });
  });

  it("joins from an invitation that reached you, once", async () => {
    const backend = demoBackend();
    await backend.signIn("maya@example.com", "x");
    const [invite] = await backend.myInvites();
    expect(invite).toMatchObject({ communeName: "22 Elm Road", invitedByName: "Sam" });
    const id = await backend.acceptMyInvite(invite.id);
    expect((await backend.communes()).some((commune) => commune.id === id)).toBe(true);
    expect(await backend.myInvites()).toEqual([]);
  });

  it("keeps a no for 30 days: undo it, or join after all", async () => {
    const backend = demoBackend();
    await backend.signIn("maya@example.com", "x");
    const [invite] = await backend.myInvites();
    await backend.declineMyInvite(invite.id);
    expect(await backend.myInvites()).toEqual([]);
    const [kept] = await backend.declinedInvites();
    expect(kept).toMatchObject({ communeName: "22 Elm Road", invitedByName: "Sam" });
    expect(daysLeft(kept.keepUntil, Date.parse(kept.declinedAt))).toBe("30 days left");
    await backend.restoreMyInvite(invite.id);
    expect(await backend.myInvites()).toHaveLength(1);
    expect(await backend.declinedInvites()).toEqual([]);
    await backend.declineMyInvite(invite.id);
    await backend.acceptMyInvite(kept.id);
    expect(await backend.declinedInvites()).toEqual([]);
  });

  it("counts the days left in words", () => {
    const now = Date.parse("2026-12-22T09:00:00Z");
    expect(daysLeft("2026-12-24T08:00:00Z", now)).toBe("2 days left");
    expect(daysLeft("2026-12-22T20:00:00Z", now)).toBe("Last day");
  });

  it("needs a name", async () => {
    const backend = demoBackend();
    await backend.signIn("maya@example.com", "x");
    const [commune] = await backend.communes();
    await expect(backend.invitePerson(commune.id, "   ", "text")).rejects.toThrow(/name/);
  });
});
