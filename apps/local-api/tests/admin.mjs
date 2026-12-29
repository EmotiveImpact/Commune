import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// The admin app's route, over HTTP, for people who aren't on Commune's team.
// What each role may read and do is in infra/neon/tests/admin.sql. Creates an
// account, so it refuses the normal application API.
const base = process.env.API_BASE;
if (!base) throw new Error("Set API_BASE to an isolated local test API, not the user's database.");
const url = new URL(base);
if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) || !url.port ||
    url.port === "3002" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
  throw new Error("Admin tests require an isolated loopback API port (not 3002).");
}
let cookie = "";
async function post(path, input = {}, signedIn = true) {
  const response = await fetch(`${base}/api${path}`, { method: "POST", body: JSON.stringify(input),
    headers: { "Content-Type": "application/json", ...(signedIn && cookie ? { Cookie: cookie } : {}) } });
  const set = response.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  return { ...(await response.json()), status: response.status };
}
const is = (result, status) => { assert.equal(result.status, status, JSON.stringify(result)); return result; };

is(await post("/auth/signup", { name: "Nosy Neighbour", email: `nosy-${randomUUID().slice(0, 8)}@example.test`, password: "DisposableAdminFixture-2026!" }), 201);

is(await post("/admin/call/admin_overview", {}, false), 401);
// Asking who you are says nothing to somebody outside the team.
assert.equal(is(await post("/admin/call/admin_me"), 200).value, null);
for (const [name, input] of [["admin_overview"], ["admin_watch"], ["admin_money"], ["admin_board"], ["admin_health"], ["admin_switches"], ["admin_local"], ["admin_people"],
  ["admin_find_people", { p_query: "nosy" }], ["invite_admin", { p_email: "nosy@example.test", p_role: "owner" }],
  ["set_admin_switch", { p_switch: "limits", p_on: true, p_reason: "Because I can" }], ["operator_checks"]]) {
  is(await post(`/admin/call/${name}`, input), 403);
}
is(await post("/admin/call/join_admin_team"), 409);
// Each area answers its own functions only, and only with named arguments.
is(await post("/operators/call/admin_me"), 404);
is(await post("/admin/call/my_home_invites"), 404);
is(await post("/admin/call/admin_me", { "p_x) --": 1 }), 400);
console.log("Admin route checks passed");
