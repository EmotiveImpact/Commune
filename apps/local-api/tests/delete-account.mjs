import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Deleting an account from the app: only the person themselves, on every
// device at once, with their own commune gone and a shared one carrying on.
// Creates accounts, so it refuses the normal application API.
const base = process.env.API_BASE;
if (!base) throw new Error("Set API_BASE to an isolated local test API, not the user's database.");
const url = new URL(base);
if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) || !url.port ||
    url.port === "3002" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
  throw new Error("Account deletion tests require an isolated loopback API port (not 3002).");
}
const suffix = randomUUID().slice(0, 8);
const password = "DisposablePasswordFixture-2026!";
function device() {
  let cookie = "";
  return async (method, path, input, viewer) => {
    const response = await fetch(`${base}/api${path}`, {
      method,
      headers: { ...(input === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}),
        ...(viewer === undefined ? {} : { "X-Commune-Viewer": viewer }) },
      body: input === undefined ? undefined : JSON.stringify(input),
    });
    const set = response.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return { ...(await response.json()), status: response.status };
  };
}
const ok = (result) => { assert.ok(result.status < 300, JSON.stringify(result)); return result; };

const emailA = `delete-a-${suffix}@example.test`;
const laptop = device();
const avery = ok(await laptop("POST", "/auth/signup", { name: "Avery Leaving", email: emailA, password })).user;
const phone = device();
ok(await phone("POST", "/auth/login", { email: emailA, password }));
const blakes = device();
const emailB = `delete-b-${suffix}@example.test`;
const blake = ok(await blakes("POST", "/auth/signup", { name: "Blake Staying", email: emailB, password })).user;

// One commune with both of them and a debt between them, one with Avery alone.
const shared = ok(await laptop("POST", "/communes", { name: "Shared", kind: "household", currency: "GBP" })).id;
const alone = ok(await laptop("POST", "/communes", { name: "Alone", kind: "trip", currency: "GBP" })).id;
const invite = ok(await laptop("POST", `/communes/${shared}/invites`, { email: emailB, role: "member" }));
ok(await blakes("POST", `/invites/${invite.token}/accept`, {}));
ok(await laptop("POST", `/communes/${shared}/expenses`, { title: "Broadband", amountMinor: 3000, category: "Utilities", dueOn: null, paidByUserId: avery.id,
  requestId: randomUUID(), shares: [{ userId: avery.id, amountMinor: 1500 }, { userId: blake.id, amountMinor: 1500 }] }));

// Nobody else can do it: not signed out, and not from a tab showing another account.
assert.equal((await device()("DELETE", "/auth/account")).status, 401);
assert.equal((await laptop("DELETE", "/auth/account", undefined, blake.id)).status, 401);
assert.equal(ok(await phone("GET", "/auth/me")).user.id, avery.id);

ok(await phone("DELETE", "/auth/account"));

// Signed out everywhere, and the sign-in is gone for good.
for (const session of [phone, laptop]) {
  assert.equal((await session("GET", "/auth/me")).user, null);
  assert.equal((await session("GET", "/communes")).status, 401);
}
assert.equal((await device()("POST", "/auth/login", { email: emailA, password })).status, 401);

// Blake runs the shared home now. The bill is as it was, without the name.
const snapshot = ok(await blakes("GET", `/communes/${shared}/snapshot`));
assert.equal(snapshot.commune.role, "admin");
assert.equal(snapshot.members.find((member) => member.userId === avery.id)?.name, "Former member");
const [bill] = snapshot.expenses;
assert.equal(bill.amountMinor, 3000);
assert.equal(bill.paidByUserId, avery.id);
assert.equal(JSON.stringify(snapshot).includes("Avery"), false);
assert.equal(JSON.stringify(snapshot).includes(emailA), false);

// The address is free again, and starts with nothing.
const again = device();
const fresh = ok(await again("POST", "/auth/signup", { name: "Avery Again", email: emailA, password })).user;
assert.notEqual(fresh.id, avery.id);
assert.equal((await again("GET", `/communes/${shared}/snapshot`)).status >= 400, true);
assert.equal((await again("GET", `/communes/${alone}/snapshot`)).status >= 400, true);
console.log("Account deletion: ok");
