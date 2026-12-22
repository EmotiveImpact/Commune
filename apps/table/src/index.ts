import { DurableObject } from "cloudflare:workers";
import { hostAddGuest, hostSet, hostSync, join, LIMITS, mailed, markPaid, maskEmail, members, newTable, remindersDue, setEmail, sharesDue, tick, view, type Mail, type TableData } from "./table";
import { renderMail } from "./email";
import { page, gonePage } from "./page";

/**
 * The table: one receipt's lines that everyone at a meal ticks from their own
 * phone. POST /api/tables makes one (from the Commune app); /t/<id> is the
 * page a friend opens; /t/<id>/live is the live connection the page and the
 * app keep open. Each table is its own Durable Object and wipes itself a day
 * after it was made.
 *
 * A guest can ask for their share by email. It goes once everything is
 * picked, with one reminder about a day later if they haven't said they've
 * paid, through Resend when RESEND_API_KEY and MAIL_FROM are set. With
 * MAIL_TEST set instead, emails are kept on the table for the tests and
 * nothing is sent. With neither, the page doesn't offer email at all.
 */

type Env = {
  TABLES: DurableObjectNamespace<Table>; TABLE_HOURS?: string; TABLE_SECONDS?: string;
  RESEND_API_KEY?: string; MAIL_FROM?: string; MAIL_TEST?: string;
};
type TestMail = { to: string; subject: string; text: string; html: string };
type Seat = { id: string | null };

const randomId = (bytes: number) => {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const TABLE_ID = /^[A-Za-z0-9_-]{22}$/;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...CORS } });
const html = (body: string, status = 200) => new Response(body, { status, headers: {
  "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
} });

export class Table extends DurableObject<Env> {
  private table: TableData | null | undefined;

  private async load(): Promise<TableData | null> {
    if (this.table === undefined) this.table = (await this.ctx.storage.get<TableData>("table")) ?? null;
    return this.table;
  }
  private async save() { if (this.table) await this.ctx.storage.put("table", this.table); }
  private get canEmail() { return this.env.MAIL_TEST === "1" || !!(this.env.RESEND_API_KEY && this.env.MAIL_FROM); }
  private state(table: TableData) { return { ...view(table), canEmail: this.canEmail }; }
  private broadcast() {
    if (!this.table) return;
    const state = this.state(this.table);
    const message = JSON.stringify({ t: "state", ...state });
    const forHost = JSON.stringify({ t: "state", ...state, members: members(this.table) });
    for (const socket of this.ctx.getWebSockets()) {
      const seat = socket.deserializeAttachment() as Seat | null;
      try { socket.send(seat?.id === this.table.hostId ? forHost : message); } catch { /* gone */ }
    }
  }

  /** Makes the table. False if this id is already taken. */
  async create(table: TableData, url: string): Promise<boolean> {
    if (await this.load()) return false;
    const seconds = Number(this.env.TABLE_SECONDS) || (Number(this.env.TABLE_HOURS) || 24) * 3600;
    // The reminder goes a couple of hours before the wipe, so the table it links to is still open.
    table.wipeAt = table.createdAt + seconds * 1000;
    table.remindAt = table.createdAt + Math.round(seconds * 1000 * 22 / 24);
    table.url = url;
    this.table = table;
    await this.save();
    await this.ctx.storage.setAlarm(table.remindAt);
    return true;
  }

  async read() {
    const table = await this.load();
    return table ? this.state(table) : null;
  }

  /** Emails kept instead of sent, for the tests. Empty unless MAIL_TEST is set. */
  async testMail(): Promise<TestMail[]> {
    return this.env.MAIL_TEST === "1" ? (await this.ctx.storage.get<TestMail[]>("testmail")) ?? [] : [];
  }

  /** Sends one email. False if it didn't go, so it is tried again at the next change. */
  private async deliver(table: TableData, mail: Mail): Promise<boolean> {
    const message = renderMail(mail, { title: table.title, host: table.host.name, day: table.day, currency: table.currency, payWith: table.pay?.provider ?? null, tableUrl: table.url ?? "" });
    if (this.env.MAIL_TEST === "1") {
      const kept = (await this.ctx.storage.get<TestMail[]>("testmail")) ?? [];
      kept.push({ to: mail.to, ...message });
      await this.ctx.storage.put("testmail", kept);
      return true;
    }
    if (!this.env.RESEND_API_KEY || !this.env.MAIL_FROM) return false;
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.env.RESEND_API_KEY}`, "Content-Type": "application/json",
          // A retry after a lost answer can't send the same email twice.
          "Idempotency-Key": `commune-table/${this.ctx.id.toString()}/${mail.id}/${mail.kind}/${mail.to}`.slice(0, 256),
        },
        body: JSON.stringify({ from: this.env.MAIL_FROM, to: [mail.to], subject: message.subject, html: message.html, text: message.text }),
        signal: AbortSignal.timeout(10_000),
      });
      return response.ok;
    } catch { return false; }
  }

  /** Emails every share that is due, and tells each guest's phone it went. */
  private async sendShares(table: TableData) {
    if (!this.canEmail) return;
    const sent: Mail[] = [];
    for (const mail of sharesDue(table)) if (await this.deliver(table, mail)) { mailed(table, mail, Date.now()); sent.push(mail); }
    if (!sent.length) return;
    await this.save();
    for (const socket of this.ctx.getWebSockets()) {
      const seat = socket.deserializeAttachment() as Seat | null;
      const mail = sent.find((m) => m.id === seat?.id);
      if (mail) { try { socket.send(JSON.stringify({ t: "email", to: maskEmail(mail.to), sent: true })); } catch { /* gone */ } }
    }
  }

  /** The reminder time: the one reminder to anyone who hasn't paid. A day after the table was made: everything goes. */
  async alarm() {
    const table = await this.load();
    if (table?.remindAt && table.wipeAt && Date.now() < table.wipeAt - 1000) {
      if (this.canEmail) {
        // Only to guests whose share went at least a twelfth of the table's life ago (two hours in a day).
        const gap = (table.wipeAt - table.createdAt) / 12;
        for (const mail of remindersDue(table, Date.now(), gap)) if (await this.deliver(table, mail)) mailed(table, mail, Date.now());
        await this.save();
      }
      await this.ctx.storage.setAlarm(table.wipeAt);
      return;
    }
    this.table = null;
    await this.ctx.storage.deleteAll();
    for (const socket of this.ctx.getWebSockets()) { try { socket.send(JSON.stringify({ t: "gone" })); socket.close(1000, "This table has closed"); } catch { /* gone */ } }
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
    if (!(await this.load())) return new Response("No such table", { status: 404 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id: null } satisfies Seat);
    server.send(JSON.stringify({ t: "state", ...this.state(this.table!) }));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer) {
    const table = await this.load();
    if (!table) { socket.close(1000, "This table has closed"); return; }
    if (typeof raw !== "string" || raw.length > LIMITS.message) return;
    let message: Record<string, unknown>;
    try { message = JSON.parse(raw); } catch { return; }
    const seat = (socket.deserializeAttachment() ?? { id: null }) as Seat;
    const say = (value: unknown) => socket.send(JSON.stringify(value));
    const isHost = seat.id === table.hostId;
    let changed = false;
    switch (message.t) {
      case "join": {
        const result = join(table, { name: message.name, member: message.member, seat: message.seat }, () => randomId(6));
        if (typeof result === "string") { say({ t: "error", text: result }); return; }
        socket.serializeAttachment({ id: result.id } satisfies Seat);
        const person = table.people[result.id];
        say({ t: "you", id: result.id, seat: result.seat, email: person.email ? maskEmail(person.email) : null, emailSent: !!person.email && person.mailedTo === person.email });
        if (result.id === table.hostId) say({ t: "state", ...this.state(table), members: members(table) });
        changed = true;
        break;
      }
      case "tick": changed = !!seat.id && tick(table, seat.id, message.line, message.on); break;
      case "paid": changed = !!seat.id && markPaid(table, seat.id, message.paid); break;
      case "sync": changed = isHost && hostSync(table, message); break;
      case "set": changed = isHost && hostSet(table, message.line, message.who); break;
      case "guest": {
        const id = isHost ? hostAddGuest(table, message.name, () => randomId(6), message.member) : null;
        if (id) { say({ t: "guest", id, ref: message.ref ?? null }); changed = true; }
        break;
      }
      case "close": changed = isHost && !table.closed && (table.closed = true); break;
      case "email": {
        if (!seat.id || !this.canEmail) return;
        const result = setEmail(table, seat.id, message.email);
        if (typeof result === "string") { say({ t: "emailError", text: result }); return; }
        const person = table.people[seat.id];
        say({ t: "email", to: result.to, sent: !!person.email && person.mailedTo === person.email });
        await this.save();
        await this.sendShares(table);
        return;
      }
      default: return;
    }
    if (changed) { await this.save(); this.broadcast(); await this.sendShares(table); }
  }

  async webSocketClose(socket: WebSocket, code: number, reason: string) {
    try { socket.close(code, reason); } catch { /* already closed */ }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    const stub = (id: string) => env.TABLES.get(env.TABLES.idFromName(id));

    if (parts[0] === "api" && parts[1] === "tables") {
      if (parts.length === 2 && request.method === "POST") {
        const body = await request.text();
        if (body.length > 64_000) return json({ error: "That table is too big." }, 413);
        let parsed: unknown;
        try { parsed = JSON.parse(body); } catch { return json({ error: "Send the table as JSON." }, 400); }
        const seat = randomId(18);
        const table = newTable(parsed, Date.now(), seat, () => randomId(6));
        if (typeof table === "string") return json({ error: table }, 400);
        const id = randomId(16);
        if (!(await stub(id).create(table, `${url.origin}/t/${id}`))) return json({ error: "Try again." }, 409);
        return json({ id, seat, url: `${url.origin}/t/${id}` }, 201);
      }
      if (parts.length === 4 && parts[3] === "mail" && request.method === "GET" && env.MAIL_TEST === "1" && TABLE_ID.test(parts[2])) {
        return json(await stub(parts[2]).testMail());
      }
      if (parts.length === 3 && request.method === "GET" && TABLE_ID.test(parts[2])) {
        const state = await stub(parts[2]).read();
        return state ? json(state) : json({ error: "This table has closed." }, 404);
      }
      return json({ error: "Not found." }, 404);
    }

    if (parts[0] === "t" && parts[1] && TABLE_ID.test(parts[1])) {
      if (parts.length === 3 && parts[2] === "live") return stub(parts[1]).fetch(request);
      if (parts.length === 2 && request.method === "GET") {
        const state = await stub(parts[1]).read();
        return state ? html(page(parts[1], state)) : html(gonePage(), 404);
      }
    }
    if (url.pathname === "/") return html(gonePage("Commune tables", "Open a table from the link or code you were given."));
    return html(gonePage(), 404);
  },
} satisfies ExportedHandler<Env>;
