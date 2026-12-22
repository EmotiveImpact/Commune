import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Signing in with an emailed code, naming the new account, and joining with a
// typed short code (0048). Creates accounts and records, so it refuses the
// normal API. The local API sends no email: its reply carries the code.
const base = process.env.API_BASE;
if (!base) throw new Error("Set API_BASE to an isolated local test API, not the user's database.");
const url = new URL(base);
if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) || !url.port ||
    url.port === "3002" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
  throw new Error("These tests require an isolated loopback API port (not 3002).");
}
const other = (code) => (code === "000000" ? "000001" : "000000");
const suffix = randomUUID().slice(0, 8);
function session() {
  let cookie = "";
  return async (method, path, input) => {
    const response = await fetch(`${base}/api${path}`, {
      method,
      headers: { ...(input === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
      body: input === undefined ? undefined : JSON.stringify(input),
    });
    const set = response.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return { ...(await response.json()), http: response.status };
  };
}
const ok = (result, status = 200) => { assert.equal(result.http, status, JSON.stringify(result)); return result; };
const host = session(), guest = session(), again = session();
const hostEmail = `code-host-${suffix}@example.test`, guestEmail = `code-guest-${suffix}@example.test`;

// No code asked for yet: nothing signs in, and nobody is made.
assert.equal((await host("POST", "/auth/email-code/verify", { email: hostEmail, code: "123456" })).http, 401);
assert.equal(ok(await host("GET", "/auth/me")).user, null);
assert.equal((await host("POST", "/auth/email-code/verify", { email: hostEmail, code: "12" })).http, 400);

// A wrong code is refused; the right one makes the account and signs in.
const code = ok(await host("POST", "/auth/email-code", { email: hostEmail })).devCode;
assert.match(code, /^\d{6}$/);
assert.equal((await host("POST", "/auth/email-code/verify", { email: hostEmail, code: other(code) })).http, 401);
const made = ok(await host("POST", "/auth/email-code/verify", { email: hostEmail, code }));
assert.equal(made.fresh, true);
assert.equal(made.user.email, hostEmail);
assert.equal(ok(await host("GET", "/auth/me")).user.id, made.user.id);

// A code works once.
assert.equal((await again("POST", "/auth/email-code/verify", { email: hostEmail, code })).http, 401);

// The new account takes a name; a blank one is refused.
assert.equal((await host("POST", "/auth/name", { name: "  " })).http, 400);
assert.equal(ok(await host("POST", "/auth/name", { name: "Ada Code" })).user.name, "Ada Code");
assert.equal((await again("POST", "/auth/name", { name: "Nobody" })).http, 401);

// Coming back with a new code is the same account, and not fresh.
const second = ok(await again("POST", "/auth/email-code", { email: hostEmail })).devCode;
const back = ok(await again("POST", "/auth/email-code/verify", { email: hostEmail, code: second }));
assert.equal(back.fresh, false);
assert.equal(back.user.id, made.user.id);
assert.equal(back.user.name, "Ada Code");

// The host starts a commune and makes a code; it comes with a short code to type.
const id = ok(await host("POST", "/communes", { name: `Park Street ${suffix}`, kind: "household", currency: "GBP" }), 201).id;
const sticker = ok(await host("POST", `/communes/${id}/join-codes`, { kind: "sticker" }), 201);
assert.match(sticker.code, /^PARK-[A-HJKMNP-Z2-9]{5}$/);
assert.equal(ok(await host("GET", `/communes/${id}/join`)).codes[0].code, sticker.code);

// The guest signs up by code, types the short code however it comes, and asks to join.
assert.equal((await guest("POST", "/join-code-lookups", { code: sticker.code })).http, 401);
const guestCode = ok(await guest("POST", "/auth/email-code", { email: guestEmail })).devCode;
ok(await guest("POST", "/auth/email-code/verify", { email: guestEmail, code: guestCode }));
ok(await guest("POST", "/auth/name", { name: "Priya Code" }));
assert.equal(ok(await guest("POST", "/join-code-lookups", { code: sticker.code })).token, sticker.token);
assert.equal(ok(await guest("POST", "/join-code-lookups", { code: ` ${sticker.code.toLowerCase().replace("-", " ")} ` })).token, sticker.token);
assert.equal(ok(await guest("POST", "/join-code-lookups", { code: "PARK-22222" })).token, null);
assert.equal((await guest("POST", "/join-code-lookups", {})).http, 400);
assert.equal(ok(await guest("GET", `/join/${sticker.token}`)).preview.communeName, `Park Street ${suffix}`);
const asked = ok(await guest("POST", `/join/${sticker.token}`, { requestId: randomUUID() }));
assert.equal(asked.status, "pending");
assert.equal(ok(await host("GET", `/communes/${id}/join`)).requests[0].name, "Priya Code");
ok(await host("POST", `/join-requests/${asked.requestId}/approve`, {}));
assert.equal(ok(await guest("GET", "/communes")).communes.length, 1);

// A code that is turned off finds nothing.
ok(await host("POST", `/join-codes/${sticker.id}/revoke`, {}));
assert.equal(ok(await guest("POST", "/join-code-lookups", { code: sticker.code })).token, null);

console.log("email codes and short join codes: ok");
