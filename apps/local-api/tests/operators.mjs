import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// A landlord's account and the files kept for it, over HTTP: who may call
// what before anyone at Commune has checked them. What each side can see once
// a home has joined is in infra/neon/tests/operators.sql and home_work.sql.
// Creates accounts and records, so it refuses the normal application API.
const base = process.env.API_BASE;
if (!base) throw new Error("Set API_BASE to an isolated local test API, not the user's database.");
const url = new URL(base);
if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) || !url.port ||
    url.port === "3002" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
  throw new Error("Operator tests require an isolated loopback API port (not 3002).");
}
const suffix = randomUUID().slice(0, 8);
function session() {
  let cookie = "";
  const send = async (method, path, body, type) => {
    const response = await fetch(`${base}/api${path}`, { method, headers: { ...(type ? { "Content-Type": type } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body });
    const set = response.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return response;
  };
  return {
    send,
    json: async (method, path, input) => {
      const response = await send(method, path, input === undefined ? undefined : JSON.stringify(input), input === undefined ? undefined : "application/json");
      return { ...(await response.json()), status: response.status };
    },
    async call(name, input = {}) { return this.json("POST", `/operators/call/${name}`, input); },
  };
}
const ok = (result, status = 200) => { assert.equal(result.status, status, JSON.stringify(result)); return result; };
const landlord = session(), resident = session(), nobody = session();
for (const [who, name] of [[landlord, "Lena Landlord"], [resident, "Rory Resident"]]) {
  ok(await who.json("POST", "/auth/signup", { name, email: `${name.split(" ")[0].toLowerCase()}-${suffix}@example.test`, password: "DisposableOperatorFixture-2026!" }), 201);
}

// Signed out, or not one of the functions the app uses.
ok(await nobody.call("operator_account"), 401);
ok(await landlord.call("my_communes"), 404);
ok(await landlord.call("operator_account", { "p_x) --": 1 }), 400);

// An account, sent twice, is made once.
assert.equal(ok(await landlord.call("operator_account")).value, null);
const start = { p_name: `Maple ${suffix}`, p_kind: "agent", p_company_number: "01234567", p_redress_scheme: "tpo", p_redress_number: "T01234", p_document_id: null, p_request_id: randomUUID() };
ok(await landlord.call("start_operator", start));
ok(await landlord.call("start_operator", start));
const account = ok(await landlord.call("operator_account")).value;
assert.deepEqual([account.operator.name, account.operator.status, account.me.role], [`Maple ${suffix}`, "checking", "owner"]);

// Homes can be listed while the check waits. Nobody can be invited until it is done.
ok(await landlord.call("add_operator_homes", { p_homes: [{ reference: "Flat 1", building: "Maple House" }], p_request_id: randomUUID() }));
const [home] = ok(await landlord.call("operator_account")).value.homes;
assert.equal(home.reference, "Flat 1");
const early = await landlord.call("invite_to_homes", { p_invites: [{ homeId: home.id, email: `rory-${suffix}@example.test` }], p_request_id: randomUUID() });
assert.ok([403, 409].includes(early.status), JSON.stringify(early));
assert.deepEqual(ok(await resident.call("my_home_invites")).value.homes, []);

// Nobody checks themselves in, and nobody else's account opens.
ok(await landlord.call("operator_checks"), 403);
ok(await landlord.call("decide_operator", { p_operator_id: account.operator.id, p_decision: "approve", p_note: null, p_expected_version: 1 }), 403);
assert.equal(ok(await resident.call("operator_account")).value, null);
ok(await resident.call("add_operator_homes", { p_homes: [{ reference: "Flat 2" }], p_request_id: randomUUID() }), 403);

// Paying: nothing to pay without a price, and no card taken without Stripe's keys.
assert.deepEqual(ok(await landlord.call("operator_billing")).value, { next: null, started: false, card: null, failed: null, bills: [] });
assert.equal(ok(await resident.call("operator_billing")).value, null);
assert.equal(ok(await landlord.json("POST", "/operators/billing", { action: "card" }), 503).error, "Payments haven’t opened yet.");
ok(await nobody.json("POST", "/operators/billing", { action: "card" }), 401);

// A commune with no landlord has nothing extra.
const communeId = ok(await resident.json("POST", "/communes", { name: `Plain ${suffix}`, kind: "household", currency: "GBP" }), 201).id;
assert.equal(ok(await resident.json("GET", "/communes")).communes.find((item) => item.id === communeId).landlord, null);
assert.equal(ok(await resident.call("my_home", { p_commune_id: communeId })).value, null);

// A document opens for the person who sent it and nobody else, as the type it was sent as.
const pdf = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
ok(await landlord.call("new_home_file", { p_kind: "repair", p_content_type: "application/pdf", p_size_bytes: pdf.length }), 400);
const fileId = ok(await landlord.call("new_home_file", { p_kind: "document", p_content_type: "application/pdf", p_size_bytes: pdf.length })).value;
assert.equal((await resident.send("PUT", `/files/${fileId}`, pdf, "application/pdf")).ok, false);
assert.equal((await landlord.send("PUT", `/files/${fileId}`, new TextEncoder().encode("<html></html>"), "application/pdf")).ok, false);
assert.equal((await landlord.send("PUT", `/files/${fileId}`, pdf, "application/pdf")).ok, true);
const opened = await landlord.send("GET", `/files/${fileId}`);
assert.equal(opened.headers.get("content-type"), "application/pdf");
assert.deepEqual(new Uint8Array(await opened.arrayBuffer()), pdf);
assert.equal((await resident.send("GET", `/files/${fileId}`)).ok, false);
assert.equal((await nobody.send("GET", `/files/${fileId}`)).status, 401);

// A repair passed on by link: a link nobody was given opens nothing, signed in or not, and only the landlord makes one.
const guess = "0".repeat(64);
for (const who of [nobody, landlord]) {
  ok(await who.json("GET", `/jobs/${guess}`), 404);
  ok(await who.json("GET", `/jobs/${guess}/photo`), 404);
  ok(await who.json("POST", `/jobs/${guess}`, { version: 1, fixed: true }), 404);
}
ok(await nobody.json("GET", "/jobs/short"), 404);
ok(await nobody.json("POST", `/jobs/${guess}`, { version: 1, on: "soon", from: 9 }), 400);
ok(await resident.call("pass_home_repair", { p_repair_id: randomUUID(), p_to: "A plumber", p_note: null, p_request_id: randomUUID() }), 403);

console.log("Operators over HTTP: ok");
