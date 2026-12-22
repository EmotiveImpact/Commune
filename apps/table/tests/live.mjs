// A table from start to finish against a running copy of the Worker:
//   npx wrangler dev --port 8787 --var TABLE_SECONDS:20   (then, in another terminal)
//   node tests/live.mjs
// BASE picks another address. Uses Node's own fetch and WebSocket (Node 22+).
// With MAIL=1 it also checks the emails, against a Worker started with
// --var MAIL_TEST:1 (emails are kept on the table, never sent).
import assert from "node:assert/strict";

const BASE = process.env.BASE ?? "http://127.0.0.1:8787";
const WAIT_FOR_WIPE = Number(process.env.WIPE_SECONDS ?? 20);
const MAIL = process.env.MAIL === "1";
let passed = 0;
const check = async (name, fn) => { await fn(); passed += 1; console.log(`ok ${passed} ${name}`); };
const mailCheck = (name, fn) => MAIL ? check(name, fn) : Promise.resolve();
const mails = async () => (await fetch(`${BASE}/api/tables/${made.id}/mail`)).json();

/** A live connection with a queue, so each step can wait for the message it expects. */
function connect(id) {
  const socket = new WebSocket(`${BASE.replace(/^http/, "ws")}/t/${id}/live`);
  const queue = [], waiting = [];
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    const at = waiting.findIndex((w) => w.test(message));
    if (at >= 0) { const [w] = waiting.splice(at, 1); clearTimeout(w.timer); w.resolve(message); } else queue.push(message);
  });
  const next = (test = () => true, ms = 3000) => {
    const at = queue.findIndex(test);
    if (at >= 0) return Promise.resolve(queue.splice(at, 1)[0]);
    return new Promise((resolve, reject) => {
      const w = { test, resolve, timer: setTimeout(() => { waiting.splice(waiting.indexOf(w), 1); reject(new Error("Timed out waiting for a message")); }, ms) };
      waiting.push(w);
    });
  };
  const send = (value) => socket.send(JSON.stringify(value));
  const open = new Promise((resolve, reject) => { socket.addEventListener("open", resolve); socket.addEventListener("error", reject); });
  const drain = () => queue.splice(0);
  return { socket, next, send, open, drain };
}
const quiet = (ms = 400) => new Promise((resolve) => setTimeout(resolve, ms));

const table = {
  title: "The Crown", day: "2026-12-20", currency: "GBP",
  host: { name: "Edem", member: "user-edem" },
  pay: { provider: "monzo", handle: "edem" },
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
};

let made, host, kofi, mei, hostId, kofiId, meiId, kofiSeat;

await check("makes a table with an unguessable id", async () => {
  const response = await fetch(`${BASE}/api/tables`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(table) });
  assert.equal(response.status, 201);
  made = await response.json();
  assert.match(made.id, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(made.url, `${BASE}/t/${made.id}`);
  assert.ok(made.seat.length >= 24);
});

await check("refuses a broken table and a huge one", async () => {
  const bad = await fetch(`${BASE}/api/tables`, { method: "POST", body: JSON.stringify({ ...table, totalMinor: "lots" }) });
  assert.equal(bad.status, 400);
  const huge = await fetch(`${BASE}/api/tables`, { method: "POST", body: "x".repeat(70_000) });
  assert.equal(huge.status, 413);
});

await check("shows first names, lines and prices, and no Commune ids", async () => {
  const state = await (await fetch(`${BASE}/api/tables/${made.id}`)).json();
  assert.equal(state.lines.length, 4);
  assert.deepEqual(state.people.map((p) => p.name), ["Edem"]);
  assert.ok(!JSON.stringify(state).includes("user-edem"));
  assert.ok(!JSON.stringify(state).includes(made.seat));
});

await check("serves the page with a strict content policy, and a closed page for an unknown table", async () => {
  const response = await fetch(`${BASE}/t/${made.id}`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy"), /default-src 'none'.*connect-src 'self'/);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.match(await response.text(), /Edem’s table/);
  const gone = await fetch(`${BASE}/t/AAAAAAAAAAAAAAAAAAAAAA`);
  assert.equal(gone.status, 404);
  assert.match(await gone.text(), /This table has closed/);
});

await check("the host's phone comes back as the host, and only it is told who is a housemate", async () => {
  host = connect(made.id);
  await host.open;
  await host.next((m) => m.t === "state");
  host.send({ t: "join", seat: made.seat });
  const you = await host.next((m) => m.t === "you");
  hostId = you.id;
  const state = await host.next((m) => m.t === "state" && m.members);
  assert.equal(state.hostId, hostId);
  assert.deepEqual(state.members, { [hostId]: "user-edem" });
});

await check("a friend joins by first name and the host sees them at once", async () => {
  kofi = connect(made.id);
  await kofi.open;
  await kofi.next((m) => m.t === "state");
  kofi.send({ t: "join", name: "Kofi Mensah" });
  const you = await kofi.next((m) => m.t === "you");
  kofiId = you.id; kofiSeat = you.seat;
  assert.match(kofiId, /^g:/);
  const seen = await host.next((m) => m.t === "state" && m.people.some((p) => p.id === kofiId));
  assert.equal(seen.people.find((p) => p.id === kofiId).name, "Kofi");
  const own = await kofi.next((m) => m.t === "state");
  assert.equal(own.members, undefined);
});

await check("a tick reaches everyone", async () => {
  host.drain(); kofi.drain();
  kofi.send({ t: "tick", line: 0, on: true });
  const seen = await host.next((m) => m.t === "state" && m.claims[0]?.includes(kofiId));
  assert.equal(seen.untaken, 3);
  await kofi.next((m) => m.t === "state" && m.claims[0]?.includes(kofiId));
});

await mailCheck("a friend asks for their share by email, and nothing goes until everything is picked", async () => {
  host.drain();
  kofi.send({ t: "email", email: "not an address" });
  assert.match((await kofi.next((m) => m.t === "emailError")).text, /doesn’t look like/);
  kofi.send({ t: "email", email: "Kofi@Example.com" });
  const said = await kofi.next((m) => m.t === "email");
  assert.deepEqual(said, { t: "email", to: "k•••@example.com", sent: false });
  await quiet();
  assert.ok(!JSON.stringify(host.drain()).includes("example.com"));
  assert.deepEqual(await mails(), []);
});

await check("a friend can't change the list, add people or close the table", async () => {
  host.drain();
  kofi.send({ t: "sync", totalMinor: 1, claims: {} });
  kofi.send({ t: "guest", name: "Ghost" });
  kofi.send({ t: "close" });
  kofi.send("not json");
  await quiet();
  assert.equal(host.drain().length, 0);
  const state = await (await fetch(`${BASE}/api/tables/${made.id}`)).json();
  assert.equal(state.totalMinor, 6075);
  assert.equal(state.closed, false);
  assert.equal(state.people.length, 2);
});

await check("a housemate joins from the app; their Commune id goes to the host only", async () => {
  mei = connect(made.id);
  await mei.open;
  mei.send({ t: "join", name: "Mei", member: "user-mei" });
  meiId = (await mei.next((m) => m.t === "you")).id;
  const seen = await host.next((m) => m.t === "state" && m.members?.[meiId] === "user-mei");
  assert.ok(seen.people.find((p) => p.id === meiId).member);
  const own = await mei.next((m) => m.t === "state" && m.people.length === 3);
  assert.ok(!JSON.stringify(own).includes("user-mei"));
});

await check("nobody can join as the host or as a housemate already there", async () => {
  const fake = connect(made.id);
  await fake.open;
  fake.send({ t: "join", name: "Edem", member: "user-edem" });
  assert.match((await fake.next((m) => m.t === "error")).text, /already joined/);
  fake.send({ t: "join", name: "Mei", member: "user-mei" });
  assert.match((await fake.next((m) => m.t === "error")).text, /already joined/);
  fake.socket.close();
});

await check("a friend's phone comes back as the same person after losing signal", async () => {
  kofi.socket.close();
  kofi = connect(made.id);
  await kofi.open;
  kofi.send({ t: "join", seat: kofiSeat });
  const you = await kofi.next((m) => m.t === "you");
  assert.equal(you.id, kofiId);
  if (MAIL) assert.equal(you.email, "k•••@example.com");
});

await check("the host adds someone with no phone and hands out the rest", async () => {
  host.drain();
  host.send({ t: "guest", name: "Gran", ref: "row-7" });
  const added = await host.next((m) => m.t === "guest");
  assert.equal(added.ref, "row-7");
  host.send({ t: "sync", claims: { 0: [kofiId], 1: [meiId], 2: [hostId], 3: [added.id, hostId] } });
  const state = await host.next((m) => m.t === "state" && m.ready);
  const owed = Object.values(state.parts).reduce((sum, p) => sum + p.itemsMinor + p.extrasMinor, 0);
  assert.equal(owed, 6075);
  assert.equal(state.pay[kofiId], "https://monzo.me/edem/17.44?d=The%20Crown");
  assert.equal(state.pay[meiId], undefined);
  assert.ok(state.pay[added.id]);
});

await mailCheck("the share goes by email once everything is picked, and only to the friend who asked", async () => {
  const said = await kofi.next((m) => m.t === "email" && m.sent, 5000);
  assert.equal(said.to, "k•••@example.com");
  const kept = await mails();
  assert.equal(kept.length, 1);
  assert.equal(kept[0].to, "kofi@example.com");
  assert.equal(kept[0].subject, "Your share of The Crown: £17.44 to Edem");
  assert.match(kept[0].html, /https:\/\/monzo\.me\/edem\/17\.44/);
  assert.match(kept[0].text, new RegExp(`Open the table: ${BASE}/t/${made.id}`));
  assert.match(kept[0].text, /Want to try it\? https:\/\/ourcommune\.io/);
});

await check("a friend says they've paid", async () => {
  host.drain();
  kofi.send({ t: "paid", paid: true });
  const state = await host.next((m) => m.t === "state" && m.people.find((p) => p.id === kofiId)?.paid);
  assert.ok(state);
});

await mailCheck("a friend takes it back: they haven't paid after all", async () => {
  host.drain();
  kofi.send({ t: "paid", paid: false });
  await host.next((m) => m.t === "state" && m.people.find((p) => p.id === kofiId)?.paid === false);
});

await check("the host closes the table; nobody new can join, but friends still see what they owe", async () => {
  host.send({ t: "close" });
  await host.next((m) => m.t === "state" && m.closed);
  const late = connect(made.id);
  await late.open;
  late.send({ t: "join", name: "Late" });
  assert.match((await late.next((m) => m.t === "error")).text, /closed/);
  late.socket.close();
  kofi.send({ t: "tick", line: 2, on: true });
  await quiet();
  const state = await (await fetch(`${BASE}/api/tables/${made.id}`)).json();
  assert.deepEqual(state.claims[2], [hostId]);
});

await mailCheck("one reminder goes to a friend who hasn't paid, before the table wipes", async () => {
  let kept = [];
  for (let n = 0; n < WAIT_FOR_WIPE + 5 && kept.length < 2; n += 1) { await quiet(1000); kept = await mails(); }
  assert.equal(kept.length, 2);
  assert.equal(kept[1].subject, "Reminder: £17.44 to Edem for The Crown");
  assert.match(kept[1].html, /This is the only reminder/);
});

await check(`the table wipes itself (after ${WAIT_FOR_WIPE} s here, 24 h for real)`, async () => {
  const gone = await host.next((m) => m.t === "gone", (WAIT_FOR_WIPE + 15) * 1000);
  assert.equal(gone.t, "gone");
  const response = await fetch(`${BASE}/api/tables/${made.id}`);
  assert.equal(response.status, 404);
  const page = await fetch(`${BASE}/t/${made.id}`);
  assert.equal(page.status, 404);
});

for (const c of [host, kofi, mei]) { try { c.socket.close(); } catch { /* closed */ } }
console.log(`\n${passed} of ${passed} live checks passed`);
