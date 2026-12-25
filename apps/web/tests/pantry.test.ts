// @vitest-environment node
import { expect, it } from "vitest";
import { addPrice, change, evidence, initialPantry, items, savingFor, shops, visiblePosts } from "../src/local/pantry/model";
import { readShelf, type Shelf } from "../src/local/pantry/household";

const now = Date.UTC(2030, 4, 1);
const region = { area: "Brixton", radius: 1 } as const;
const state = initialPantry(now);
it("applies the spend condition exactly and removes expired offers even from saved", () => {
  const post = state.posts[0];
  if (post.kind !== "coupon") throw Error();
  expect(savingFor(post, "39.99", now)).toBe(0);
  expect(savingFor(post, "40", now)).toBe(500);
  expect(savingFor(post, "55", post.expires)).toBe(0);
  const saved = change(state, region, post.id, "save", now);
  expect(visiblePosts(saved, region, now, true)).toEqual([post]);
  expect(visiblePosts(saved, region, post.expires, true)).toEqual([]);
  expect(change(state, region, post.id, "save", post.expires)).toBe(state);
});
it("requires two distinct checks and never lets a reporter verify their own price", () => {
  const updated = addPrice(state, region.area, shops[1], items[2], "1.99", now);
  if (typeof updated === "string") throw Error(updated);
  const p = updated.posts[0];
  if (p.kind !== "price") throw Error();
  expect(change(updated, region, p.id, "check", now)).toBe(updated);
  expect(evidence({ ...p, checks: [...p.checks, ...p.checks] }, now).verified).toBe(false);
  expect(typeof addPrice(updated, region.area, shops[1], items[2], "3", now)).toBe("string");
  const verified = change(state, region, "shop", "check", now);
  const shop = verified.posts.find(a => a.id === "shop");
  if (shop?.kind !== "price") throw Error();
  expect(evidence(shop, now)).toMatchObject({ verified: true, last: now });
  expect(evidence(shop, now + 86_400_000).verified).toBe(false);
  expect(change(state, { ...region, radius: 0.5 }, "shop", "check", now)).toBe(state);
});
it("keeps private stock and shopping in one active group, out of all local projections", () => {
  const shelf: Shelf = { groupId: "A", members: [{ id: "one", active: true }, { id: "two", active: false }],
    stock: [{ item: "private stock", quantity: 2 }], shopping: ["private shopping"] };
  const shelves = [shelf, { ...shelf, groupId: "B", members: [{ id: "other", active: true }] }];
  expect(readShelf(shelves, "A", "one")).toEqual({ stock: shelf.stock, shopping: shelf.shopping });
  expect(readShelf(shelves, "A", "two")).toBeNull();
  expect(readShelf(shelves, "A", "other")).toBeNull();
  expect(readShelf(shelves, "B", "one")).toBeNull();
  expect(readShelf(shelves, "missing", "one")).toBeNull();
  const contaminated = { ...state, shelves, expenses: ["private bill"] };
  expect(JSON.stringify(visiblePosts(contaminated, region, now))).not.toMatch(/private|members|shopping|expenses/);
});
