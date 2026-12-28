// @vitest-environment node
import { describe, expect, it } from "vitest";
import { enqueue, flush, isNetworkError, ownQueue, parseOutbox, tryAgainLater, queuedPhotos, retryAfter, toSend, turnedDown, type Queued } from "../src/lib/outbox";

const report = (id: string): Queued => ({
  id, kind: "report", communeId: "c1", shareId: `s-${id}`, label: "Theo",
  input: { amountMinor: 1200, sentOn: "2026-11-07", reference: null, requestId: id },
});
const offline = Object.assign(new Error("Commune can’t be reached."), { status: 0 });
const refused = Object.assign(new Error("Already settled"), { status: 409 });

describe("outbox", () => {
  it("never sends a refused record again, and keeps it until its owner is told", () => {
    const list = parseOutbox(JSON.stringify([{ ...report("a"), refused: "Already settled" }, report("b")]));
    expect(toSend(list).map((item) => item.id)).toEqual(["b"]);
    expect(turnedDown(list)).toEqual([{ label: "Theo", reason: "Already settled" }]);
  });

  it("waits longer after each try that didn't get through, up to five minutes", () => {
    expect([0, 1, 2, 3, 40].map(retryAfter)).toEqual([5_000, 15_000, 60_000, 300_000, 300_000]);
  });

  it("queues a request id only once", () => {
    const once = enqueue([], report("a"));
    expect(enqueue(once, report("a"))).toHaveLength(1);
    expect(enqueue(once, report("b"))).toHaveLength(2);
  });

  it("knows a dropped connection from a refusal", () => {
    expect(isNetworkError(offline)).toBe(true);
    expect(isNetworkError(refused)).toBe(false);
    expect(isNetworkError(null)).toBe(false);
  });

  it("sends in order and keeps the rest when the signal drops again", async () => {
    const seen: string[] = [];
    const result = await flush([report("a"), report("b"), report("c")], async (item) => {
      if (item.id === "b") throw offline;
      seen.push(item.id);
    });
    expect(seen).toEqual(["a"]);
    expect(result.sent.map((item) => item.id)).toEqual(["a"]);
    expect(result.left.map((item) => item.id)).toEqual(["b", "c"]);
  });

  it("drops a record the server refuses instead of retrying it forever", async () => {
    const result = await flush([report("a"), report("b")], async (item) => { if (item.id === "a") throw refused; });
    expect(result.failed.map((entry) => entry.item.id)).toEqual(["a"]);
    expect(result.sent.map((item) => item.id)).toEqual(["b"]);
    expect(result.left).toEqual([]);
  });

  it("reads back only what looks like a queue", () => {
    expect(parseOutbox(null)).toEqual([]);
    expect(parseOutbox("not json")).toEqual([]);
    expect(parseOutbox(JSON.stringify([report("a"), { id: 3 }, { id: "x", kind: "other" }]))).toHaveLength(1);
  });

  it("carries every photo of a long receipt with a waiting bill, and reads one saved before receipts came in parts", () => {
    const bill = (receipt?: string | string[]): Queued => ({
      id: "e", kind: "expense", communeId: "c1", label: "Shop",
      input: { title: "Shop", amountMinor: 10851, category: "Food", dueOn: null, paidByUserId: "u1", shares: [], requestId: "e" },
      ...(receipt ? { receipt } : {}),
    });
    expect(queuedPhotos(bill(["receipt-e.jpg", "receipt-e-2.jpg"]))).toEqual(["receipt-e.jpg", "receipt-e-2.jpg"]);
    expect(queuedPhotos(bill("receipt-e.jpg"))).toEqual(["receipt-e.jpg"]);
    expect(queuedPhotos(bill())).toEqual([]);
    expect(queuedPhotos(report("a"))).toEqual([]);
  });

  it("keeps a record when nobody has said no to it: a sign-in that ended, too many tries or a server fault", async () => {
    for (const status of [401, 429, 500, 503]) {
      const result = await flush([report("a"), report("b")], async () => { throw Object.assign(new Error("Later"), { status }); });
      expect(result.failed).toEqual([]);
      expect(result.left).toHaveLength(2);
    }
    expect(tryAgainLater(refused)).toBe(false);
    expect(tryAgainLater(new Error("odd"))).toBe(false);
  });

  it("sends only what the signed-in account made", () => {
    const list = [{ ...report("a"), account: "u1" }, { ...report("b"), account: "u2" }, report("c")];
    expect(ownQueue(list, "u1").map((item) => item.id)).toEqual(["a", "c"]);
    expect(ownQueue(list, null)).toEqual([]);
  });
});
