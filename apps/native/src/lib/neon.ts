import { ApiError, type Call } from "./backend";
import type { User } from "./types";

/**
 * Commune's hosted home: Neon Auth for signing in and the Neon Data API for
 * everything else. This answers the same routes as the local API
 * (apps/local-api), so the phone app has one set of commands (routedBackend),
 * and each route calls the same database function the web app calls
 * (apps/web/src/live/neon.ts). The database stays the authority: nothing here
 * decides what an account may see or change.
 *
 * A phone is not a browser, so it keeps the sign-in itself. Neon Auth answers
 * a sign-in with a session cookie; the app keeps it in the phone's keychain,
 * sends it back by hand, and swaps it for a short-lived token (15 minutes)
 * that the Data API checks. Neon Auth also wants to know which website is
 * asking, so each request names Commune's own (`site`), which the project trusts.
 */
export type NeonConfig = {
  /** https://<endpoint>.neonauth.<region>.aws.neon.tech/<database>/auth */
  authUrl: string;
  /** https://<endpoint>.apirest.<region>.aws.neon.tech/<database>/rest/v1 */
  dataUrl: string;
  /** A website the Neon Auth project trusts, where invitation links also point. No trailing slash. */
  site: string;
  /** Where the sign-in is kept between launches. */
  store: { read(): Promise<string | null>; write(value: string | null): Promise<void> };
  /** False in a browser, which keeps the cookie itself and will not let a page set one by hand. */
  ownCookies: boolean;
  /** The email sender (apps/reminder-worker), once it is deployed. Without it nothing is emailed from the phone. */
  emailUrl?: string;
  fetch?: typeof fetch;
  now?: () => number;
};

type Row = Record<string, unknown>;
type Session = { user: User; jwt: string; exp: number };

const UNREACHABLE = "Commune can’t be reached. Check your connection and try again.";
const WRONG_CODE = "That code isn’t right, or it has run out. Check it, or send a new one.";

const asObject = (value: unknown): Row => (value && typeof value === "object" && !Array.isArray(value) ? value as Row : {});
const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** The cookies in a Set-Cookie header. A phone hands several over as one line, joined by commas. */
export function readSetCookie(header: string | null): Array<{ name: string; value: string; gone: boolean }> {
  if (!header) return [];
  return header.split(/,(?=\s*[^;,=\s]+=)/).flatMap((part) => {
    const [pair, ...attributes] = part.split(";");
    const at = pair.indexOf("=");
    if (at < 1) return [];
    const value = pair.slice(at + 1).trim();
    const maxAge = attributes.map((item) => /^\s*max-age=(-?\d+)/i.exec(item)?.[1]).find((item) => item != null);
    return [{ name: pair.slice(0, at).trim(), value, gone: !value || (maxAge != null && Number(maxAge) <= 0) }];
  });
}

/** When a token stops working, in seconds since 1970, read from the token itself. */
export function tokenExpiry(jwt: string): number | null {
  try {
    const part = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const exp = (JSON.parse(globalThis.atob(part.padEnd(Math.ceil(part.length / 4) * 4, "="))) as { exp?: unknown }).exp;
    return typeof exp === "number" ? exp : null;
  } catch { return null; }
}

/** The database's refusals as the local API reports them: 4xx means nothing was saved. */
function dataError(status: number, body: unknown): ApiError {
  const item = asObject(body);
  const code = str(item.code);
  const mapped = code === "28000" ? 401 : code === "42501" ? 403
    : code === "22023" || code === "23514" || code === "22P02" || code === "23503" ? 400
      : code === "23505" || code === "P0001" ? 409 : status >= 400 ? status : 502;
  return new ApiError(str(item.message) || `Request failed (${status})`, mapped);
}

export function neonCall(config: NeonConfig): Call {
  const doFetch = config.fetch ?? fetch;
  const now = config.now ?? (() => Date.now());
  const authUrl = config.authUrl.replace(/\/+$/, "");
  const dataUrl = config.dataUrl.replace(/\/+$/, "");
  const site = config.site.replace(/\/+$/, "");

  let cookies: Record<string, string> | null = null;
  let session: Session | null = null;
  let loading: Promise<Session | null> | null = null;

  async function jar(): Promise<Record<string, string>> {
    if (cookies) return cookies;
    let kept: Record<string, string> = {};
    try {
      const raw = await config.store.read();
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        kept = Object.fromEntries(Object.entries(parsed as Row).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
      }
    } catch { /* A sign-in that can't be read is a sign-in that is gone. */ }
    cookies ??= kept;
    return cookies;
  }
  async function keep(header: string | null): Promise<void> {
    const found = readSetCookie(header).filter((cookie) => cookie.name.includes("neon-auth") || cookie.name.endsWith(".session_token"));
    if (!found.length) return;
    const next = { ...(await jar()) };
    for (const cookie of found) { if (cookie.gone) delete next[cookie.name]; else next[cookie.name] = cookie.value; }
    cookies = next;
    await config.store.write(Object.keys(next).length ? JSON.stringify(next) : null).catch(() => undefined);
  }
  async function forget(): Promise<void> {
    cookies = {}; session = null; loading = null;
    await config.store.write(null).catch(() => undefined);
  }

  /** One request to Neon Auth. Refusals come back as { status, body }; only a dead connection throws. */
  async function auth(method: "GET" | "POST", path: string, body?: Row): Promise<{ status: number; body: unknown; jwt: string | null }> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body) headers["Content-Type"] = "application/json";
    if (config.ownCookies) {
      // A browser names the asking website itself; a phone has to say it.
      headers.Origin = site;
      const cookie = Object.entries(await jar()).map(([name, value]) => `${name}=${value}`).join("; ");
      if (cookie) headers.Cookie = cookie;
    }
    let response: Response;
    try {
      response = await doFetch(`${authUrl}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, credentials: config.ownCookies ? "omit" : "include" });
    } catch { throw new ApiError(UNREACHABLE, 0); }
    if (config.ownCookies) await keep(response.headers.get("set-cookie"));
    const text = await response.text().catch(() => "");
    let parsed: unknown = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* Not JSON: treated as no answer. */ }
    return { status: response.status, body: parsed, jwt: response.headers.get("set-auth-jwt") };
  }
  const refusal = (result: { status: number; body: unknown }, fallback: string): ApiError => {
    if (result.status === 429) return new ApiError("Too many tries. Wait a minute, then try again.", 429);
    const item = asObject(result.body);
    return new ApiError(str(item.message) || str(item.error) || fallback, result.status >= 400 ? result.status : 502);
  };

  /** Who is signed in, with a token the Data API accepts. Null when nobody is. */
  async function load(): Promise<Session | null> {
    if (config.ownCookies && !Object.keys(await jar()).length) { session = null; return null; }
    const result = await auth("GET", "/get-session?disableCookieCache=true");
    const found = asObject(result.body);
    const user = asObject(found.user);
    if (result.status === 401 || (result.status < 300 && (!found.session || typeof user.id !== "string"))) { await forget(); return null; }
    if (result.status >= 300) throw refusal(result, "Commune couldn’t check your sign-in.");
    let jwt = result.jwt;
    if (!jwt) {
      const token = await auth("GET", "/token");
      jwt = str(asObject(token.body).token) || null;
    }
    if (!jwt) throw new ApiError("Commune couldn’t check your sign-in.", 502);
    session = {
      user: { id: str(user.id), name: str(user.name), email: str(user.email), emailVerified: user.emailVerified === true },
      jwt, exp: tokenExpiry(jwt) ?? Math.floor(now() / 1000) + 900,
    };
    return session;
  }
  function current(force = false): Promise<Session | null> {
    if (!force && session && session.exp - now() / 1000 > 60) return Promise.resolve(session);
    loading ??= load().finally(() => { loading = null; });
    return loading;
  }
  /** No shared record is shown to an account until its email address is proven. */
  async function viewer(): Promise<User | null> {
    const found = await current();
    return found?.user.emailVerified ? found.user : null;
  }

  async function data(path: string, init: { method: string; body?: unknown }, retried = false): Promise<unknown> {
    const found = await current();
    if (!found?.user.emailVerified) throw new ApiError("Sign in required", 401);
    let response: Response;
    try {
      response = await doFetch(`${dataUrl}${path}`, {
        method: init.method, credentials: "omit",
        headers: { Accept: "application/json", Authorization: `Bearer ${found.jwt}`, ...(init.body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch { throw new ApiError(UNREACHABLE, 0); }
    // A token can end early (signed out elsewhere, password changed): ask once for a new one.
    if (response.status === 401 && !retried) { await current(true); return data(path, init, true); }
    const text = await response.text().catch(() => "");
    let parsed: unknown = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* An empty or odd answer. */ }
    if (!response.ok) throw dataError(response.status, parsed);
    return parsed;
  }
  /** Calls a database function with named arguments, as the web app does. Arguments left undefined are sent as null. */
  const rpc = (name: string, args: Row = {}) => data(`/rpc/${name}`, {
    method: "POST", body: Object.fromEntries(Object.entries(args).map(([key, value]) => [key, value === undefined ? null : value])),
  });
  const first = (value: unknown): Row | null => (Array.isArray(value) && value.length ? asObject(value[0]) : null);
  const id = (value: unknown) => {
    if (typeof value !== "string" || !value) throw new ApiError("Commune did not confirm that. Check before trying again.", 502);
    return { id: value };
  };
  const shares = (value: unknown) => (Array.isArray(value) ? value.map((share) => ({ user_id: asObject(share).userId, amount_minor: asObject(share).amountMinor })) : []);
  const note = (body: Row): Row => ({ p_title: body.title, p_pill: body.pill ?? "", p_kicker: body.kicker ?? "", p_lede: body.lede ?? "", p_body: body.body ?? "", p_facts: body.facts ?? [] });
  const operation = (body: Row): Row => ({
    p_kind: body.kind, p_category: body.category, p_title: body.title, p_date: body.date, p_time: body.time ?? null, p_all_day: body.allDay,
    p_assignee_id: body.assigneeId ?? null, p_rotation_ids: body.rotationIds ?? null, p_repeat: body.repeat, p_notes: body.notes ?? "",
  });

  async function signedIn(result: { status: number; body: unknown }, fallback: string): Promise<User> {
    if (result.status >= 300) throw refusal(result, fallback);
    session = null;
    const found = await current(true);
    if (!found) throw new ApiError("You’re signed in on Commune’s side, but this phone couldn’t keep it. Try once more.", 502);
    if (!found.user.emailVerified) throw new ApiError("Check your email for a code to prove the address is yours, then sign in.", 403);
    return found.user;
  }

  /** The email sender's own two doors, opened with the same short-lived token. */
  async function email(path: "/dispatch" | "/dispatch-operator" | "/invite", body: Row, must: boolean): Promise<void> {
    const found = await current();
    if (!config.emailUrl || !found) {
      if (must) throw new ApiError("Emails from Commune aren’t switched on yet. Share the link instead.", 503);
      return;
    }
    try {
      const response = await doFetch(`${config.emailUrl.replace(/\/+$/, "")}${path}`, {
        method: "POST", credentials: "omit", headers: { Authorization: `Bearer ${found.jwt}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const answer = asObject(await response.json().catch(() => null));
      if (must && (!response.ok || answer.status !== "sent")) throw new ApiError(str(answer.error) || "The email couldn’t be confirmed as sent. Share the link instead.", 502);
    } catch (cause) {
      if (cause instanceof ApiError) throw cause;
      if (must) throw new ApiError(UNREACHABLE, 0);
    }
  }

  /** A photo or file kept for a home: the email sender's service stores it, once the database says this account may. */
  async function file(path: string, init: RequestInit): Promise<Blob> {
    const found = await current();
    if (!found?.user.emailVerified) throw new ApiError("Sign in required", 401);
    if (!config.emailUrl) throw new ApiError("Photos and files are not switched on yet.", 503);
    let response: Response;
    try {
      response = await doFetch(`${config.emailUrl.replace(/\/+$/, "")}${path}`, {
        method: init.method ?? "GET", credentials: "omit", headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${found.jwt}` }, body: init.body,
      });
    } catch { throw new ApiError(UNREACHABLE, 0); }
    if (!response.ok) throw new ApiError(str(asObject(await response.json().catch(() => null)).error) || "That file couldn’t be opened. Try again.", response.status);
    return response.blob();
  }

  async function route(method: string, path: string, body: Row): Promise<unknown> {
    const at = (pattern: RegExp) => pattern.exec(path);
    let m: RegExpExecArray | null;

    // ---- Signing in ----
    if (path === "/auth/me") return { user: await viewer() };
    if (path === "/auth/login") {
      return { user: await signedIn(await auth("POST", "/sign-in/email", { email: body.email, password: body.password }), "That email and password don’t match an account.") };
    }
    if (path === "/auth/email-code") {
      const result = await auth("POST", "/email-otp/send-verification-otp", { email: body.email, type: "sign-in" });
      if (result.status >= 300) throw refusal(result, "Commune couldn’t send the code. Check the address and try again.");
      return { ok: true };
    }
    if (path === "/auth/email-code/verify") {
      const result = await auth("POST", "/sign-in/email-otp", { email: body.email, otp: body.code });
      if (result.status === 429) throw refusal(result, WRONG_CODE);
      if (result.status >= 300) throw new ApiError(WRONG_CODE, result.status === 403 ? 403 : 401);
      const user = await signedIn(result, WRONG_CODE);
      // A first sign-in by code makes the account with no name, so the app asks for one next.
      return { user, fresh: !user.name.trim() };
    }
    if (path === "/auth/name") {
      const result = await auth("POST", "/update-user", { name: body.name });
      if (result.status >= 300) throw refusal(result, "Commune couldn’t save your name. Try again.");
      const found = await current(true);
      if (!found) throw new ApiError("Sign in required", 401);
      return { user: found.user };
    }
    if (path === "/auth/logout") {
      await auth("POST", "/sign-out", {}).catch(() => undefined);
      await forget();
      return { ok: true };
    }
    if (path === "/auth/account" && method === "DELETE") {
      // One transaction deletes the records and the sign-in together. Asking again after an answer that
      // got lost is fine: the token still says who is asking, and there is nothing left to delete.
      try { await rpc("delete_my_account"); } catch (cause) {
        if (cause instanceof ApiError && cause.status === 404) throw new ApiError("Commune can’t delete accounts from the app just yet. Write to support@ourcommune.io and we’ll do it for you.", 503);
        throw cause;
      }
      await auth("POST", "/sign-out", {}).catch(() => undefined);
      await forget();
      return { ok: true };
    }

    // ---- Communes ----
    if (path === "/communes" && method === "GET") {
      const list = await rpc("my_communes");
      if (!Array.isArray(list)) throw new ApiError("Commune couldn’t check your communes. Try again.", 502);
      return { communes: list };
    }
    if (path === "/communes" && method === "POST") {
      return id(await rpc("create_commune_with_location", {
        p_name: body.name, p_kind: body.kind, p_currency: body.currency ?? "GBP", p_address: body.address, p_destination: body.destination,
        p_stay_name: body.stayName, p_stay_address: body.stayAddress,
      }));
    }
    if (method === "PATCH" && (m = at(/^\/communes\/([^/]+)$/))) {
      await rpc("update_commune_with_location", {
        p_commune_id: m[1], p_name: body.name, p_kind: body.kind, p_currency: body.currency, p_address: body.address, p_destination: body.destination,
        p_stay_name: body.stayName, p_stay_address: body.stayAddress,
      });
      return { ok: true };
    }
    if (method === "GET" && (m = at(/^\/communes\/([^/]+)\/snapshot$/))) {
      const snapshot = asObject(await rpc("commune_snapshot", { p_commune_id: decodeURIComponent(m[1]) }));
      if (asObject(snapshot.commune).id !== decodeURIComponent(m[1]) || !Array.isArray(snapshot.members) || !Array.isArray(snapshot.expenses)) {
        throw new ApiError("Commune couldn’t check these records. Try again.", 502);
      }
      return snapshot;
    }
    if (method === "POST" && (m = at(/^\/communes\/([^/]+)\/members\/([^/]+)$/))) {
      await rpc("manage_commune_member", { p_commune_id: m[1], p_user_id: m[2], p_action: body.action });
      return { ok: true };
    }

    // ---- Bills and paying ----
    if (method === "POST" && (m = at(/^\/communes\/([^/]+)\/expenses$/))) {
      return asObject(await rpc("create_expense_command", {
        p_commune_id: m[1], p_title: body.title, p_amount_minor: body.amountMinor, p_shares: shares(body.shares), p_due_on: body.dueOn ?? null,
        p_paid_by: body.paidByUserId ?? null, p_category: body.category ?? "Other", p_request_id: body.requestId,
      }));
    }
    if (method === "PUT" && (m = at(/^\/expenses\/([^/]+)$/))) {
      return asObject(await rpc("correct_expense", {
        p_expense_id: m[1], p_expected_version: body.expectedVersion, p_title: body.title, p_amount_minor: body.amountMinor, p_shares: shares(body.shares),
        p_due_on: body.dueOn ?? null, p_paid_by: body.paidByUserId ?? null, p_category: body.category, p_reason: body.reason, p_request_id: body.requestId,
      }));
    }
    if (method === "POST" && (m = at(/^\/expenses\/([^/]+)\/void$/))) {
      return asObject(await rpc("void_expense", { p_expense_id: m[1], p_expected_version: body.expectedVersion, p_reason: body.reason, p_request_id: body.requestId }));
    }
    if (method === "POST" && (m = at(/^\/shares\/([^/]+)\/payment-reports$/))) {
      return asObject(await rpc("report_share_payment", {
        p_share_id: m[1], p_amount_minor: body.amountMinor, p_sent_on: body.sentOn, p_reference: body.reference ?? null, p_request_id: body.requestId,
      }));
    }
    if (method === "POST" && (m = at(/^\/payment-reports\/([^/]+)\/withdraw$/))) return asObject(await rpc("withdraw_share_payment_report", { p_report_id: m[1] }));
    if (method === "POST" && (m = at(/^\/payment-reports\/([^/]+)\/resolve$/))) {
      return asObject(await rpc("resolve_share_payment_report", { p_report_id: m[1], p_decision: body.decision, p_note: body.note ?? null, p_request_id: body.requestId ?? null }));
    }
    if (method === "POST" && (m = at(/^\/commitments\/([^/]+)\/contributions$/))) {
      return asObject(await rpc("record_fund_contribution_command", { p_commitment_id: m[1], p_amount_minor: body.amountMinor, p_request_id: body.requestId }));
    }
    if (method === "POST" && (m = at(/^\/contributions\/([^/]+)\/void$/))) {
      await rpc("void_fund_contribution", { p_contribution_id: m[1], p_reason: body.reason });
      return { ok: true };
    }
    if (method === "POST" && (m = at(/^\/communes\/([^/]+)\/recurring$/))) {
      return id(await rpc("save_recurring_bill", {
        p_commune_id: m[1], p_title: body.title, p_amount_minor: body.amountMinor, p_paid_by: body.paidByUserId, p_shares: shares(body.allocations),
        p_frequency: body.frequency, p_next_due_on: body.nextDueOn, p_id: body.id ?? null, p_expected_version: body.expectedVersion ?? null,
        p_request_id: body.requestId ?? null, p_paused: body.paused ?? null,
      }));
    }
    if (method === "POST" && (m = at(/^\/recurring\/([^/]+)\/pause$/))) return asObject(await rpc("set_recurring_bill_paused", { p_id: m[1], p_paused: body.paused }));
    if (path === "/reminders" && method === "POST") {
      const result = asObject(await rpc("send_reminder_command", { p_kind: body.kind, p_source_id: body.sourceId, p_request_id: body.requestId }));
      // The notice inside Commune is already made. An email is a best-effort extra the timer retries.
      if (result.duplicate !== true && result.emailStatus === "possible" && typeof result.id === "string") void email("/dispatch", { reminderId: result.id }, false);
      return result;
    }
    if (method === "POST" && (m = at(/^\/notifications\/([^/]+)\/read$/))) {
      await rpc("mark_notification_read", { p_notification_id: m[1] });
      return { ok: true };
    }
    if (path === "/plan" && method === "GET") return asObject(await rpc("my_plan"));
    if (method === "GET" && (m = at(/^\/communes\/([^/]+)\/plan$/))) return asObject(await rpc("commune_plan", { p_commune_id: m[1] }));
    if (path === "/pay-links" && method === "GET") return { links: (await rpc("my_pay_links")) ?? [] };
    if (method === "PUT" && (m = at(/^\/pay-links\/(monzo|paypal|revolut|bank)$/))) {
      return { links: (await rpc("set_pay_link", {
        p_provider: m[1], p_handle: body.handle ?? "", p_account_name: body.accountName ?? "", p_sort_code: body.sortCode ?? "", p_account_number: body.accountNumber ?? "",
      })) ?? [] };
    }
    if (method === "DELETE" && (m = at(/^\/pay-links\/(monzo|paypal|revolut|bank)$/))) return { links: (await rpc("remove_pay_link", { p_provider: m[1] })) ?? [] };
    if (method === "PUT" && (m = at(/^\/communes\/([^/]+)\/chat-link$/))) {
      return { link: await rpc("set_commune_chat_link", { p_commune_id: m[1], p_link: typeof body.link === "string" ? body.link : "" }) };
    }
    if (path === "/pay-links-preferred" && method === "PUT") return { links: (await rpc("set_preferred_pay_link", { p_provider: body.provider ?? "" })) ?? [] };

    // ---- Notes, chores, announcements ----
    if (method === "POST" && (m = at(/^\/communes\/([^/]+)\/notes$/))) return asObject(await rpc("create_note", { p_commune_id: m[1], ...note(body), p_request_id: body.requestId ?? null }));
    if (method === "PUT" && (m = at(/^\/notes\/([^/]+)$/))) return asObject(await rpc("update_note", { p_note_id: m[1], p_expected_version: body.expectedVersion ?? null, ...note(body) }));
    if (method === "DELETE" && (m = at(/^\/notes\/([^/]+)$/))) return asObject(await rpc("remove_note", { p_note_id: m[1] }));
    if (method === "POST" && (m = at(/^\/communes\/([^/]+)\/operations$/))) {
      return asObject(await rpc("create_operation", { p_commune_id: m[1], ...operation(body), p_request_id: body.requestId ?? null }));
    }
    if (method === "PUT" && (m = at(/^\/operations\/([^/]+)$/))) {
      return asObject(await rpc("update_operation", { p_operation_id: m[1], p_expected_version: body.expectedVersion ?? null, ...operation(body) }));
    }
    if (method === "DELETE" && (m = at(/^\/operations\/([^/]+)$/))) return asObject(await rpc("remove_operation", { p_operation_id: m[1] }));
    if (method === "POST" && (m = at(/^\/operations\/([^/]+)\/occurrences$/))) {
      return asObject(await rpc("record_operation_occurrence", {
        p_operation_id: m[1], p_action: body.action, p_expected_date: body.expectedDate, p_today: body.today, p_request_id: body.requestId,
        // Sent only when there is one, so each call matches the function as it was first written.
        ...(body.reason ? { p_reason: body.reason } : {}), ...(body.doneBy ? { p_done_by: body.doneBy } : {}),
      }));
    }
    if (method === "POST" && (m = at(/^\/occurrences\/([^/]+)\/undo$/))) return asObject(await rpc("undo_operation_occurrence", { p_occurrence_id: m[1] }));
    if (method === "POST" && (m = at(/^\/operations\/([^/]+)\/handovers$/))) {
      return asObject(await rpc("hand_over_operation", {
        p_operation_id: m[1], p_to_member_id: body.toMemberId, p_expected_date: body.expectedDate, p_expected_assignee_id: body.expectedAssigneeId ?? null,
        p_today: body.today, p_reason: body.reason ?? null, p_request_id: body.requestId,
      }));
    }
    if (method === "POST" && (m = at(/^\/communes\/([^/]+)\/announcements$/))) {
      return asObject(await rpc("post_announcement", {
        p_commune_id: m[1], p_title: body.title, p_body: body.body ?? "", p_needs_acknowledgement: body.needsAcknowledgement === true, p_request_id: body.requestId,
      }));
    }
    if (method === "POST" && (m = at(/^\/announcements\/([^/]+)\/archive$/))) return asObject(await rpc("archive_announcement", { p_announcement_id: m[1] }));

    // ---- Invitations: by email, or for one named person (migration 0046) ----
    if (method === "GET" && (m = at(/^\/communes\/([^/]+)\/invites$/))) {
      const list = await rpc("list_commune_invites", { p_commune_id: m[1] });
      return { invites: (Array.isArray(list) ? list : []).map(asObject).map((row) => ({
        id: str(row.id), email: row.email == null ? null : str(row.email), inviteeName: row.invitee_name == null ? null : str(row.invitee_name),
        sentVia: row.sent_via == null ? null : str(row.sent_via), createdAt: str(row.created_at), expiresAt: str(row.expires_at),
        acceptedAt: row.accepted_at == null ? null : str(row.accepted_at), revokedAt: row.revoked_at == null ? null : str(row.revoked_at),
      })) };
    }
    if (method === "POST" && (m = at(/^\/communes\/([^/]+)\/invites$/)) && body.email === undefined && body.name !== undefined) {
      const token = str(await rpc("create_personal_invite", { p_commune_id: m[1], p_name: body.name, p_sent_via: body.sentVia ?? "link", p_phone: body.phone ?? null }));
      return { token, url: `${site}/invite?token=${encodeURIComponent(token)}` };
    }
    if (method === "POST" && (m = at(/^\/communes\/([^/]+)\/invites$/))) {
      const token = str(await rpc("create_commune_invite", { p_commune_id: m[1], p_email: body.email, p_role: body.role ?? "member" }));
      return { token, url: `${site}/invite?token=${encodeURIComponent(token)}` };
    }
    if (path === "/invitation-email" && method === "POST") {
      await email("/invite", { token: body.token }, true);
      return { status: "sent" };
    }
    if (method === "GET" && (m = at(/^\/invites\/([0-9a-f]{64})$/))) {
      const found = first(await rpc("preview_commune_invite", { p_token: m[1] }));
      return { invite: found ? { communeName: str(found.commune_name), role: str(found.role), expiresAt: str(found.expires_at) } : null };
    }
    if (method === "POST" && (m = at(/^\/invites\/([0-9a-f]{64})\/accept$/))) return { communeId: await rpc("accept_commune_invite", { p_token: m[1] }) };

    // ---- Invitations that reached you by your number (migration 0051) ----
    if (path === "/my-invites" && method === "GET") {
      const list = await rpc("my_invites");
      return { invites: (Array.isArray(list) ? list : []).map(asObject).map((row) => ({
        id: str(row.id), communeId: str(row.commune_id), communeName: str(row.commune_name),
        invitedByName: row.invited_by_name == null ? null : str(row.invited_by_name), createdAt: str(row.created_at), expiresAt: str(row.expires_at),
      })) };
    }
    if (path === "/my-invites/declined" && method === "GET") {
      const list = await rpc("my_declined_invites");
      return { invites: (Array.isArray(list) ? list : []).map(asObject).map((row) => ({
        id: str(row.id), communeId: str(row.commune_id), communeName: str(row.commune_name),
        invitedByName: row.invited_by_name == null ? null : str(row.invited_by_name), declinedAt: str(row.declined_at), keepUntil: str(row.keep_until),
      })) };
    }
    if (method === "POST" && (m = at(/^\/my-invites\/([^/]+)\/restore$/))) {
      await rpc("restore_my_invite", { p_invite_id: m[1] });
      return { ok: true };
    }
    if (method === "POST" && (m = at(/^\/my-invites\/([^/]+)\/accept$/))) return { communeId: await rpc("accept_my_invite", { p_invite_id: m[1] }) };
    if (method === "POST" && (m = at(/^\/my-invites\/([^/]+)\/decline$/))) {
      await rpc("decline_my_invite", { p_invite_id: m[1] });
      return { ok: true };
    }

    // ---- The landlord who pays for a commune (migrations 0057 and 0058) ----
    if (method === "POST" && (m = at(/^\/operators\/call\/([a-z_]+)$/))) {
      const value = await rpc(m[1], body);
      // Its email and phone alerts, sent as soon as it is saved. The sender's own timer sends any that this misses.
      if (OPERATOR_EMAILS.has(m[1])) void email("/dispatch-operator", {}, false);
      return { value };
    }
    if (path === "/operators/billing" && method === "POST") {
      const found = await current();
      if (!found?.user.emailVerified) throw new ApiError("Sign in required", 401);
      if (!config.emailUrl) throw new ApiError("Payments haven’t opened yet.", 503);
      let response: Response;
      try {
        response = await doFetch(`${config.emailUrl.replace(/\/+$/, "")}/operator-billing`, {
          method: "POST", credentials: "omit", headers: { Authorization: `Bearer ${found.jwt}`, "Content-Type": "application/json" }, body: JSON.stringify({ action: body.action }),
        });
      } catch { throw new ApiError(UNREACHABLE, 0); }
      const answer = asObject(await response.json().catch(() => null));
      if (!response.ok) throw new ApiError(str(answer.error) || "That didn’t work. Try again.", response.status);
      return answer;
    }

    // ---- Joining by code (migrations 0044 and 0048) ----
    if (method === "GET" && (m = at(/^\/communes\/([^/]+)\/join$/))) return asObject(await rpc("commune_join_state", { p_commune_id: m[1] }));
    if (method === "POST" && (m = at(/^\/communes\/([^/]+)\/join-mode$/))) {
      return asObject(await rpc("set_commune_join_mode", { p_commune_id: m[1], p_mode: body.mode, p_request_id: body.requestId }));
    }
    if (method === "POST" && (m = at(/^\/communes\/([^/]+)\/join-codes$/))) {
      const code = asObject(await rpc("create_join_code", { p_commune_id: m[1], p_kind: body.kind, p_request_id: body.requestId }));
      return { ...code, url: `${site}/j/${str(code.token)}` };
    }
    if (method === "POST" && (m = at(/^\/join-codes\/([^/]+)\/revoke$/))) {
      await rpc("revoke_join_code", { p_code_id: m[1] });
      return { ok: true };
    }
    if (path === "/join-code-lookups" && method === "POST") {
      const token = await rpc("find_join_code", { p_code: body.code });
      return { token: typeof token === "string" && token ? token : null };
    }
    if (method === "GET" && (m = at(/^\/join\/([0-9a-f]{32})$/))) {
      const found = first(await rpc("preview_join_code", { p_token: m[1] }));
      return { preview: found ? {
        communeName: str(found.commune_name), communeKind: str(found.commune_kind), memberCount: Number(found.member_count), joinMode: str(found.join_mode),
        alreadyMember: found.already_member === true, waiting: found.waiting === true,
      } : null };
    }
    if (method === "POST" && (m = at(/^\/join\/([0-9a-f]{32})$/))) return asObject(await rpc("request_to_join", { p_token: m[1], p_request_id: body.requestId ?? null }));
    if (method === "POST" && (m = at(/^\/join-requests\/([^/]+)\/(approve|decline)$/))) {
      return asObject(await rpc("decide_join_request", { p_join_request_id: m[1], p_decision: m[2] }));
    }

    throw new ApiError("This isn’t available in the phone app yet.", 501);
  }

  return async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (path.startsWith("/files/")) return await file(path, init) as T;
    let body: Row = {};
    if (typeof init.body === "string") {
      try { body = asObject(JSON.parse(init.body)); } catch { throw new ApiError("Commune couldn’t read that request.", 400); }
    }
    return await route((init.method ?? "GET").toUpperCase(), path, body) as T;
  };
}

/** The landlord commands that leave an email or a phone alert to send. */
const OPERATOR_EMAILS = new Set(["start_operator", "invite_operator_staff", "add_operator_homes", "invite_to_homes", "move_operator_home", "send_home_repair", "ask_home_visit",
  "answer_home_repair", "change_home_visit", "answer_home_visit", "send_home_notice"]);

/** The Data API address that sits beside a Neon Auth address, as Neon lays them out. */
export function dataUrlFromAuth(authUrl: string): string | null {
  const match = /^(https:\/\/[^/]+?)\.neonauth\.([^/]+)\/([^/]+)\/auth\/?$/.exec(authUrl.trim());
  return match ? `${match[1]}.apirest.${match[2]}/${match[3]}/rest/v1` : null;
}
