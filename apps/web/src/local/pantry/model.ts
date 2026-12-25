import { readMoneyInput } from "@commune/core";
import { areas, nearby, type Area, type Region } from "../model";

export const shops = ["Morrisons", "Market stall", "Corner shop"] as const;
export const items = ["Bananas · 1 kg", "Whole milk · 2 pints", "Tomatoes · 500 g"] as const;
type Check = { by: string; at: number };
type Common = { id: string; area: Area; expires: number };
type Price = Common & {
  kind: "price"; shop: typeof shops[number]; item: typeof items[number]; price: number; checks: Check[];
};
type Coupon = Common & {
  kind: "coupon"; shop: string; saving: number; spend: number; code: string; terms: string;
};
type Share = Common & { kind: "surplus"; name: string; description: string };
export type Listing = Price | Coupon | Share;
export type Pantry = { posts: Listing[]; saved: string[]; requested: string[] };
const day = 86_400_000;
const viewer = "demo-viewer";

export function initialPantry(now: number): Pantry {
  return {
    saved: [], requested: [],
    posts: [
      { id: "groceries", kind: "coupon", area: "Brixton", shop: "Morrisons", saving: 500, spend: 4000,
        code: "DEMO-SHOP-5", terms: "Sample only. One code per grocery basket. Excludes delivery.", expires: now + 5 * day },
      { id: "market", kind: "price", area: "Brixton", shop: shops[1], item: items[0], price: 89,
        checks: [{ by: "sample-a", at: now - 3600000 }, { by: "sample-b", at: now - 1800000 }], expires: now + day },
      { id: "shop", kind: "price", area: "Herne Hill", shop: shops[2], item: items[1], price: 135,
        checks: [{ by: "sample-a", at: now - 1200000 }], expires: now + day },
      { id: "bread", kind: "surplus", area: "Brixton", name: "Spare sourdough",
        description: "One loaf · Contains wheat · Collection this afternoon", expires: now + 6 * 3600000 },
    ],
  };
}

export function visiblePosts(state: Pantry, region: Region, now: number, savedOnly = false) {
  return state.posts.filter(p => p.expires > now && nearby(region, p.area) && (!savedOnly || state.saved.includes(p.id)));
}

export function savingFor(post: Coupon, basket: string, now: number) {
  const minor = readMoneyInput(basket, "GBP").minor;
  return post.expires > now && minor !== null && minor >= post.spend ? post.saving : 0;
}

export function evidence(post: Price, now: number) {
  const recent = post.checks.filter(check => check.at <= now && now - check.at < day);
  return {
    verified: post.expires > now && new Set(recent.map(c => c.by)).size >= 2,
    checked: post.checks.some(c => c.by === viewer),
    last: recent.reduce((latest, entry) => Math.max(latest, entry.at), 0),
  };
}

export function addPrice(state: Pantry, area: Area, shop: Price["shop"], item: Price["item"], amount: string, now: number): Pantry | string {
  const price = readMoneyInput(amount, "GBP").minor;
  if (!price || price > 10000) return "Enter a sample price up to £100.";
  if (!areas.includes(area) || !shops.includes(shop) || !items.includes(item)) return "Choose a sample shop and item.";
  if (state.posts.some(p => p.kind === "price" && p.area === area && p.shop === shop && p.item === item && p.expires > now))
    return "That item already has a price here. Check the existing listing.";
  const entry: Price = { id: `price-${now}-${state.posts.length}`, kind: "price", area, shop, item, price,
    expires: now + day, checks: [{ by: viewer, at: now }] };
  return { ...state, posts: [entry, ...state.posts] };
}

function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id];
}
export function change(state: Pantry, region: Region, id: string, action: "check" | "save" | "request", now: number): Pantry {
  const post = visiblePosts(state, region, now).find(p => p.id === id);
  if (!post) return state;
  if (action === "save") return { ...state, saved: toggle(state.saved, id) };
  if (action === "request" && post.kind === "surplus") return { ...state, requested: toggle(state.requested, id) };
  if (action !== "check" || post.kind !== "price" || evidence(post, now).checked) return state;
  const next = { ...post, checks: [...post.checks, { by: viewer, at: now }] };
  return { ...state, posts: state.posts.map(p => p.id === id ? next : p) };
}
