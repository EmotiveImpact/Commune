import { WORDMARK } from "./font";

/**
 * The page a friend opens from the table's link or code, in their phone's
 * browser: no app, no account, just a first name. They tick what they had,
 * see what they owe and how to pay it. Everything it shows comes from the
 * table and is put on the page as text, never as markup.
 */

const STYLE = `
@font-face{font-family:W;src:url(data:font/ttf;base64,${WORDMARK}) format("truetype")}
:root{--canvas:#f5f1ea;--recessed:#eee8de;--surface:#fff;--frame:#14243b;--onFrame:#f5f1ea;--ink:#1a1e2b;--ink2:#59675f;--outline:rgba(26,30,43,.13);--action:#2d6a4f;--settled:#d9ebe5;--onSettled:#1b4332;--attention:#8a4b1f;--attentionSoft:#f7e8d6}
@media(prefers-color-scheme:dark){:root{--canvas:#10131a;--recessed:#191d26;--surface:#1b2029;--frame:#0b1422;--ink:#f2ede4;--ink2:#a9b4ae;--outline:rgba(242,237,228,.14);--action:#7cc39f;--settled:#173327;--onSettled:#bfe3cf;--attention:#ebb886;--attentionSoft:#392b1e}}
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
html,body{background:var(--canvas);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.bar{background:var(--frame);padding:calc(env(safe-area-inset-top) + 14px) 20px 12px}
.bar b{font-family:W,sans-serif;font-weight:400;color:var(--onFrame);font-size:25px;letter-spacing:-1.4px}
main{max-width:520px;margin:0 auto;padding:18px 20px calc(env(safe-area-inset-bottom) + 24px);display:flex;flex-direction:column;gap:16px;min-height:calc(100vh - 60px)}
.head{display:flex;align-items:center;gap:12px}
.face{flex:0 0 auto;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-weight:600;border:2px solid var(--surface)}
.faces{display:flex}.faces .face+.face{margin-left:-7px}
h1{font-size:21px;line-height:27px;font-weight:600;letter-spacing:-.2px}
.label{font-size:13px;line-height:18px;color:var(--ink2)}
.body{font-size:14px;line-height:20px}
.muted{color:var(--ink2)}
.slip{background:var(--surface);border-radius:20px 20px 0 0;padding:8px 16px 8px;position:relative;margin-bottom:10px}
.slip:after{content:"";position:absolute;left:0;right:0;bottom:-9px;height:10px;background:linear-gradient(-45deg,transparent 6px,var(--surface) 0) 0 0/10px 10px,linear-gradient(45deg,transparent 6px,var(--surface) 0) 0 0/10px 10px;background-repeat:repeat-x}
.line{display:flex;align-items:center;gap:12px;min-height:44px;width:100%;background:none;border:0;font:inherit;color:inherit;text-align:left;cursor:pointer}
.line .name{flex:1;min-width:0;display:flex;align-items:baseline;gap:6px;font-size:15px;font-weight:500}
.line .name>span:first-child{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.line .of{flex-shrink:0;white-space:nowrap;font-size:12px;color:var(--ink2);font-weight:400}
.line .price{font-size:15px;font-weight:500;font-variant-numeric:tabular-nums;min-width:56px;text-align:right}
.line.theirs .name,.line.theirs .price{opacity:.6}
.tick{flex:0 0 22px;height:22px;border-radius:50%;border:1.5px solid var(--outline);display:flex;align-items:center;justify-content:center}
.tick.on{background:var(--action);border-color:var(--action)}
.tick.on:after{content:"";width:6px;height:10px;border:solid #fff;border-width:0 2.5px 2.5px 0;transform:rotate(45deg) translate(-1px,-1px)}
.dash{border-top:1.2px dashed var(--outline);margin:8px 0}
.row{display:flex;align-items:center;gap:12px;min-height:34px;font-size:15px}
.row .grow{flex:1;min-width:0}
.big{font-size:44px;line-height:50px;font-weight:600;letter-spacing:-1px;font-variant-numeric:tabular-nums}
.centre{text-align:center;align-items:center;display:flex;flex-direction:column;gap:2px}
input{width:100%;height:48px;border-radius:12px;border:1px solid var(--outline);background:var(--surface);color:var(--ink);font:inherit;font-size:16px;padding:0 14px}
input:focus{outline:none;border-color:var(--ink)}
.btn{display:flex;align-items:center;justify-content:center;width:100%;height:50px;border-radius:25px;border:0;background:var(--action);color:#fff;font:inherit;font-size:16px;font-weight:600;text-decoration:none;cursor:pointer}
.btn[disabled]{opacity:.45}
.btn.second{background:var(--surface);color:var(--ink);border:1px solid var(--outline)}
.link{background:none;border:0;font:inherit;font-size:13.5px;color:var(--ink2);text-decoration:underline;text-decoration-color:var(--outline);cursor:pointer;padding:6px 2px;align-self:center}
.panel{background:var(--surface);border-radius:16px;padding:14px;display:flex;flex-direction:column;gap:4px}
.note{background:var(--attentionSoft);color:var(--attention);border-radius:14px;padding:12px;font-size:13px;line-height:18px}
.ok{color:var(--onSettled)}
.foot{margin-top:auto;display:flex;flex-direction:column;gap:10px;padding-top:6px}
.sum{display:flex;font-size:13px;color:var(--ink2)}.sum b{margin-left:auto;color:var(--ink);font-size:15px;font-weight:600;font-variant-numeric:tabular-nums}
[hidden]{display:none!important}
`;

const SCRIPT = `
(() => {
const ID = document.body.dataset.table;
const SIGN = { GBP: "£", EUR: "€", USD: "$" };
const TONES = [["#f3d9e1","#8a2f4c"],["#dbe7f3","#244a74"],["#e3eedb","#3c5a24"],["#f4e3cf","#7a4a17"],["#e6def3","#4b3478"],["#d8efec","#1f5d55"]];
let state = null, me = null, view = "join", seat = null, mail = { to: null, sent: false, editing: false, error: "" };
try { seat = JSON.parse(localStorage.getItem("commune.table." + ID) || "null"); } catch {}
const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const money = (minor) => { const sign = minor < 0 ? "−" : ""; return sign + (SIGN[state.currency] || "") + (Math.abs(minor) / 100).toFixed(2); };
const toneOf = (name) => { let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return TONES[h % TONES.length]; };
const face = (name, size) => { const f = el("span", "face", (name[0] || "?").toUpperCase()); const [bg, fg] = toneOf(name); Object.assign(f.style, { width: size + "px", height: size + "px", background: bg, color: fg, fontSize: Math.round(size * .4) + "px" }); f.setAttribute("aria-hidden", "true"); return f; };
const faces = (names, size) => { const box = el("span", "faces"); names.slice(0, 5).forEach((n) => box.append(face(n, size))); return box; };
const nameOf = (id) => (state.people.find((p) => p.id === id) || {}).name || "";
const dayWords = (iso) => { const d = new Date(iso + "T12:00:00Z"); return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }); };
const andList = (names) => names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names[names.length - 1];

let socket = null, wait = 500;
function connect() {
  socket = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/t/" + ID + "/live");
  socket.onopen = () => { wait = 500; if (seat) socket.send(JSON.stringify({ t: "join", seat })); };
  socket.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.t === "state") { state = msg; draw(); }
    else if (msg.t === "you") { me = msg.id; seat = msg.seat; mail.to = msg.email || null; mail.sent = !!msg.emailSent; try { localStorage.setItem("commune.table." + ID, JSON.stringify(seat)); } catch {} if (view === "join") view = "pick"; draw(); }
    else if (msg.t === "error") { const e = $("#error"); if (e) { e.textContent = msg.text; e.hidden = false; } }
    else if (msg.t === "email") { mail = { to: msg.to, sent: !!msg.sent, editing: false, error: "" }; draw(); }
    else if (msg.t === "emailError") { mail.error = msg.text; draw(); }
    else if (msg.t === "gone") { state = null; drawGone(); }
  };
  socket.onclose = () => { if (state) setTimeout(connect, wait = Math.min(wait * 2, 8000)); };
}
const send = (msg) => { if (socket && socket.readyState === 1) socket.send(JSON.stringify(msg)); };

function head() {
  const h = el("div", "head");
  h.append(face(state.host, 44));
  const words = el("div"); words.append(el("h1", "", state.title), el("p", "label", state.host + "’s table · " + dayWords(state.day)));
  h.append(words);
  return h;
}
function drawGone() {
  const main = $("main"); main.replaceChildren();
  main.append(el("h1", "", "This table has closed"), el("p", "body muted", "Tables are cleared a day after the meal. Ask whoever paid what you owe."));
}
function draw() {
  if (!state) return;
  // Someone else ticking redraws the page: keep whatever is being typed, and where.
  const typing = [...document.querySelectorAll("input[id]")].map((i) => ({ id: i.id, value: i.value, focus: document.activeElement === i }));
  const main = $("main"); main.replaceChildren(head());
  if (!me) drawJoin(main);
  else if (state.closed || view === "owe") drawOwe(main);
  else drawPick(main);
  for (const t of typing) { const i = document.getElementById(t.id); if (i) { i.value = t.value; if (t.focus) i.focus(); } }
}
function drawJoin(main) {
  const others = state.people.filter((p) => !p.added).map((p) => p.name);
  const row = el("div", "head"); row.append(faces(others, 28), el("p", "label", andList(others) + (others.length === 1 ? " is" : " are") + " picking"));
  main.append(row);
  if (state.closed) { main.append(el("p", "body muted", "This table has closed. Ask " + state.host + " what you owe.")); return; }
  const field = el("div"); field.style.cssText = "display:flex;flex-direction:column;gap:6px";
  const label = el("label", "label", "Your first name"); label.htmlFor = "name"; label.style.cssText = "font-weight:600;color:var(--ink)";
  const input = el("input"); input.id = "name"; input.autocomplete = "given-name"; input.maxLength = 30; input.autocapitalize = "words"; input.enterKeyHint = "go";
  field.append(label, input, el("p", "label", "So the table can see what’s yours. No account, nothing to install."));
  const error = el("p", "label"); error.id = "error"; error.hidden = true; error.style.color = "var(--attention)";
  main.append(field, error);
  const foot = el("div", "foot");
  const go = el("button", "btn", "Join the table");
  const joinNow = () => { const name = input.value.trim(); if (!name) { input.focus(); return; } send({ t: "join", name }); };
  go.onclick = joinNow; input.onkeydown = (e) => { if (e.key === "Enter") joinNow(); };
  const app = el("a", "link", "Have Commune? Open it in the app"); app.href = "commune://table/" + ID;
  foot.append(go, app);
  main.append(foot);
}
function mine() { const part = state.parts[me]; return part ? part.itemsMinor + part.extrasMinor : 0; }
function drawPick(main) {
  main.append(el("p", "body muted", "Tap what you had, " + nameOf(me) + ". Shared something? You both tap it."));
  const slip = el("div", "slip");
  state.lines.forEach((line, index) => {
    const who = state.claims[index] || [];
    const on = who.includes(me);
    const others = who.filter((id) => id !== me).map(nameOf);
    const b = el("button", "line" + (!on && others.length ? " theirs" : ""));
    b.setAttribute("role", "checkbox"); b.setAttribute("aria-checked", String(on));
    b.setAttribute("aria-label", line.name + (line.units > 1 ? ", " + (line.unit + 1) + " of " + line.units : "") + ", " + money(line.minor) + (others.length ? ", had by " + andList(others) : ""));
    const name = el("span", "name"); name.append(el("span", "", line.name || "Something else")); if (line.units > 1) name.append(el("span", "of", (line.unit + 1) + " of " + line.units));
    b.append(el("span", "tick" + (on ? " on" : "")), name);
    if (others.length) b.append(faces(others, 24));
    b.append(el("span", "price", money(line.minor)));
    b.onclick = () => send({ t: "tick", line: index, on: !on });
    slip.append(b);
  });
  if (state.extras.length) slip.append(el("div", "dash"));
  state.extras.forEach((extra) => {
    const row = el("div", "row"); const words = el("div", "grow");
    words.append(el("div", "", extra.name), el("div", "label", extra.minor < 0 ? "Comes off everyone’s part" : state.extrasBy === "equally" ? "Shared equally" : "Shared by what each person had"));
    row.append(words, el("span", "price", money(extra.minor)));
    slip.append(row);
  });
  main.append(slip);
  const foot = el("div", "foot");
  const sum = el("div", "sum"); sum.append(el("span", "", "Your items so far"), el("b", "", money(mine())));
  const done = el("button", "btn", "Done"); done.onclick = () => { view = "owe"; draw(); window.scrollTo(0, 0); };
  foot.append(sum, done);
  main.append(foot);
}
function drawOwe(main) {
  const part = state.parts[me];
  const amount = mine();
  const top = el("div", "centre");
  top.append(el("p", "label", state.ready ? "You owe " + state.host : "So far you owe " + state.host), el("p", "big", money(amount)));
  if (!state.ready) top.append(el("p", "label", state.untaken ? (state.untaken === 1 ? "1 item" : state.untaken + " items") + " still to pick, so this may change" : "The table is still being checked, so this may change"));
  main.append(top);
  const slip = el("div", "slip");
  state.lines.forEach((line, index) => {
    const who = state.claims[index] || [];
    if (!who.includes(me)) return;
    const row = el("div", "row"); row.append(el("span", "grow", line.name + (who.length > 1 ? " (shared)" : "")), el("span", "price", money(state.lineShares[index][me] || 0)));
    slip.append(row);
  });
  if (part && part.extrasMinor) { slip.append(el("div", "dash")); const row = el("div", "row muted"); row.append(el("span", "grow", state.extras.length === 1 ? state.extras[0].name : "Service and extras"), el("span", "price", money(part.extrasMinor))); slip.append(row); }
  if (!part) slip.append(el("p", "body muted", "You haven’t picked anything yet."));
  main.append(slip);
  const person = state.people.find((p) => p.id === me) || {};
  if (state.canEmail && me !== state.hostId && !person.member && amount > 0 && !person.paid) main.append(emailPanel());
  if (me !== state.hostId && !person.member) {
    const panel = el("div", "panel");
    panel.append(el("strong", "body", "Share a home, a workspace or a trip?"), el("p", "label", "Commune keeps the bills straight, so nobody has to chase."));
    const get = el("a", "link", "Get Commune"); get.href = "https://ourcommune.io"; get.style.alignSelf = "flex-start"; get.rel = "noopener";
    panel.append(get);
    main.append(panel);
  }
  const foot = el("div", "foot");
  if (me !== state.hostId && amount > 0 && !state.ready && !person.paid) foot.append(el("p", "label centre", "You can pay once everything is picked."));
  else if (me !== state.hostId && amount > 0) {
    if (person.paid) foot.append(el("p", "label ok centre", "You’ve said you paid " + state.host + "."));
    const href = state.pay[me];
    if (href && !person.paid) { const pay = el("a", "btn", "Open " + ({ monzo: "Monzo", paypal: "PayPal", revolut: "Revolut" }[state.payWith] || "the link")); pay.href = href; pay.rel = "noopener"; foot.append(pay); }
    const paid = el("button", "link", person.paid ? "I haven’t paid yet" : href ? "I’ve paid another way" : "I’ve paid " + state.host);
    paid.onclick = () => send({ t: "paid", paid: !person.paid });
    foot.append(paid);
  }
  if (!state.closed) { const back = el("button", "link", "Change what I had"); back.onclick = () => { view = "pick"; draw(); }; foot.append(back); }
  main.append(foot);
}
function emailPanel() {
  const panel = el("div", "panel");
  if (mail.to && !mail.editing) {
    panel.append(el("p", "body" + (mail.sent ? " ok" : ""), mail.sent ? "Sent to " + mail.to : "We’ll email " + mail.to + " once everything is picked."));
    panel.append(el("p", "label", "One reminder tomorrow if you haven’t paid. Nothing else."));
    const change = el("button", "link", "Change"); change.style.alignSelf = "flex-start";
    change.onclick = () => { mail.editing = true; mail.error = ""; draw(); };
    panel.append(change);
    return panel;
  }
  panel.append(el("strong", "body", "Email me my share"), el("p", "label", "With the pay link, and one reminder tomorrow if you haven’t paid. Nothing else."));
  const row = el("form"); row.style.cssText = "display:flex;gap:8px;margin-top:8px";
  const input = el("input"); input.id = "email"; input.type = "email"; input.autocomplete = "email"; input.inputMode = "email"; input.placeholder = "you@example.com"; input.setAttribute("aria-label", "Your email"); input.maxLength = 254; input.enterKeyHint = "send"; input.autocapitalize = "off"; input.spellcheck = false;
  const go = el("button", "btn second", "Send"); go.type = "submit"; go.style.cssText = "width:auto;padding:0 20px;height:48px;flex:0 0 auto";
  row.append(input, go);
  row.onsubmit = (e) => { e.preventDefault(); const email = input.value.trim(); if (!email) { input.focus(); return; } mail.error = ""; send({ t: "email", email }); };
  panel.append(row);
  if (mail.error) { const error = el("p", "label", mail.error); error.style.color = "var(--attention)"; panel.append(error); }
  return panel;
}
connect();
})();
`;

const escape = (value: string) => value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export function page(id: string, state: { title: string; host: string }): string {
  return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex"><meta name="theme-color" content="#14243b"><title>${escape(state.title)} · ${escape(state.host)}’s table</title><style>${STYLE}</style></head>
<body data-table="${escape(id)}"><div class="bar"><b>commune.</b></div><main><p class="label">Opening the table…</p></main><script>${SCRIPT}</script></body></html>`;
}

export function gonePage(title = "This table has closed", body = "Tables are cleared a day after the meal. Ask whoever paid what you owe."): string {
  return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex"><title>${escape(title)}</title><style>${STYLE}</style></head>
<body><div class="bar"><b>commune.</b></div><main><h1>${escape(title)}</h1><p class="body muted">${escape(body)}</p></main></body></html>`;
}
