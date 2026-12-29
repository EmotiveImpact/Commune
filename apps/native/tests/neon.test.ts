// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ApiError, routedBackend } from "../src/lib/backend";
import { dataUrlFromAuth, neonCall, readSetCookie, tokenExpiry } from "../src/lib/neon";

/**
 * A stand-in for Neon Auth and the Data API that keeps to what they do: a
 * sign-in answers with a session cookie, /get-session wants that cookie and
 * the trusted website named, and hands back a short-lived token that the
 * Data API then insists on.
 */
const AUTH = "https://ep-test-1.neonauth.c-3.eu-west-2.aws.neon.tech/neondb/auth";
const DATA = "https://ep-test-1.apirest.c-3.eu-west-2.aws.neon.tech/neondb/rest/v1";
const SITE = "https://app.ourcommune.io";
const COOKIE = "__Secure-neon-auth.session_token";

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const jwtFor = (sub: string, exp: number) => `${b64({ alg: "none" })}.${b64({ sub, exp })}.sig`;

function service(start = 1_800_000_000_000) {
  const state = {
    now: start, users: new Map<string, { id: string; name: string; email: string; emailVerified: boolean }>(),
    sessions: new Map<string, string>(), codes: new Map<string, string>(), sent: [] as string[], tokens: 0,
    calls: [] as Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }>, rpc: new Map<string, (args: Record<string, unknown>, userId: string) => unknown>(),
    setCookieStyle: "single" as "single" | "joined", jwtInHeader: true, offline: false,
  };
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const fetchLike = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (state.offline) throw new TypeError("Network request failed");
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([key, value]) => [key.toLowerCase(), value]));
    const body: Record<string, unknown> = typeof init.body === "string" ? JSON.parse(init.body) : {};
    const method = init.method ?? "GET";
    state.calls.push({ url, method, headers, body });
    if (url.startsWith(DATA)) {
      const token = (headers.authorization ?? "").replace("Bearer ", "");
      const payload = token ? JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as { sub: string; exp: number } : null;
      if (!payload || payload.exp * 1000 <= state.now) return json(401, { code: "PGRST301", message: "JWT expired" });
      const name = url.slice(DATA.length + "/rpc/".length);
      const handler = state.rpc.get(name);
      if (!handler) return json(404, { code: "PGRST202", message: `Could not find the function public.${name}` });
      try { return json(200, handler(body, payload.sub)); } catch (cause) { return json(400, cause); }
    }
    const path = url.slice(AUTH.length);
    if (headers.origin !== SITE) return json(403, { message: "Invalid origin" });
    const sessionId = new RegExp(`${COOKIE.replace(/\./g, "\\.")}=([^;]+)`).exec(headers.cookie ?? "")?.[1];
    const user = sessionId ? state.users.get(state.sessions.get(sessionId) ?? "") : undefined;
    const begin = (email: string) => {
      const id = `sess-${state.sessions.size + 1}`;
      state.sessions.set(id, email);
      const cookie = `${COOKIE}=${id}; Max-Age=604800; Path=/; Expires=Wed, 28 Dec 2026 10:00:00 GMT; HttpOnly; Secure; SameSite=None`;
      return state.setCookieStyle === "joined" ? `__Secure-neon-auth.session_challange=; Max-Age=0; Path=/, ${cookie}, other=1; Path=/` : cookie;
    };
    if (path === "/email-otp/send-verification-otp" && method === "POST") {
      if (body.type !== "sign-in") return json(400, { message: "Invalid type" });
      state.codes.set(String(body.email), "482913");
      state.sent.push(String(body.email));
      return json(200, { success: true });
    }
    if (path === "/sign-in/email-otp" && method === "POST") {
      const email = String(body.email);
      if (state.codes.get(email) !== body.otp) return json(400, { code: "INVALID_OTP", message: "Invalid OTP" });
      state.codes.delete(email);
      if (!state.users.has(email)) state.users.set(email, { id: `user-${state.users.size + 1}`, name: "", email, emailVerified: true });
      return json(200, { token: "opaque", user: state.users.get(email) }, { "set-cookie": begin(email) });
    }
    if (path === "/sign-in/email" && method === "POST") {
      const found = state.users.get(String(body.email));
      if (!found || body.password !== "correct horse battery") return json(401, { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" });
      return json(200, { token: "opaque", user: found }, { "set-cookie": begin(found.email) });
    }
    if (path.startsWith("/get-session") && method === "GET") {
      if (!user) return json(200, null);
      state.tokens += 1;
      return json(200, { session: { id: sessionId, expiresAt: "2026-12-28T10:00:00Z" }, user },
        state.jwtInHeader ? { "set-auth-jwt": jwtFor(user.id, Math.floor(state.now / 1000) + 900) } : {});
    }
    if (path === "/token" && method === "GET") return user ? json(200, { token: jwtFor(user.id, Math.floor(state.now / 1000) + 900) }) : json(401, { message: "Unauthorized" });
    if (path === "/update-user" && method === "POST") {
      if (!user) return json(401, { message: "Unauthorized" });
      user.name = String(body.name);
      return json(200, { status: true });
    }
    if (path === "/sign-out" && method === "POST") {
      if (sessionId) state.sessions.delete(sessionId);
      return json(200, { success: true }, { "set-cookie": `${COOKIE}=; Max-Age=0; Path=/` });
    }
    return json(404, { message: "Not found" });
  }) as typeof fetch;
  return { state, fetchLike };
}

function phone(svc: ReturnType<typeof service>, kept: { value: string | null } = { value: null }) {
  const store = { read: async () => kept.value, write: async (value: string | null) => { kept.value = value; } };
  const call = neonCall({ authUrl: AUTH, dataUrl: DATA, site: SITE, store, ownCookies: true, fetch: svc.fetchLike, now: () => svc.state.now });
  return { backend: routedBackend(call, { code: true, password: true, apple: false, google: false, number: false, whatsapp: false }), kept, call };
}

describe("reading what Neon Auth sends", () => {
  it("reads one cookie, and several a phone has joined with commas", () => {
    expect(readSetCookie("a=1; Path=/; Expires=Wed, 28 Dec 2026 10:00:00 GMT")).toEqual([{ name: "a", value: "1", gone: false }]);
    expect(readSetCookie("gone=; Max-Age=0; Path=/, __Secure-neon-auth.session_token=abc.def%3D; Max-Age=604800; Expires=Wed, 28 Dec 2026 10:00:00 GMT; HttpOnly, c=3")).toEqual([
      { name: "gone", value: "", gone: true }, { name: "__Secure-neon-auth.session_token", value: "abc.def%3D", gone: false }, { name: "c", value: "3", gone: false },
    ]);
    expect(readSetCookie(null)).toEqual([]);
  });
  it("reads when a token ends, and shrugs at one it can't read", () => {
    expect(tokenExpiry(jwtFor("u", 1_900_000_000))).toBe(1_900_000_000);
    expect(tokenExpiry("nonsense")).toBeNull();
  });
  it("finds the Data API beside the Auth address", () => {
    expect(dataUrlFromAuth(AUTH)).toBe(DATA);
    expect(dataUrlFromAuth("https://example.com/auth")).toBeNull();
  });
});

describe("signing in on a phone", () => {
  it("is signed out to begin with, without asking Neon", async () => {
    const svc = service();
    expect(await phone(svc).backend.me()).toBeNull();
    expect(svc.state.calls).toHaveLength(0);
  });

  it("emails a code, signs in with it, and a new account is fresh until it has a name", async () => {
    const svc = service();
    const { backend, kept } = phone(svc);
    expect(await backend.sendCode("ada@example.test")).toEqual({ devCode: undefined });
    expect(svc.state.sent).toEqual(["ada@example.test"]);
    await expect(backend.signInWithCode("ada@example.test", "000000")).rejects.toMatchObject({ status: 401, message: expect.stringContaining("code isn’t right") });
    expect(kept.value).toBeNull();
    const made = await backend.signInWithCode("ada@example.test", "482913");
    expect(made.fresh).toBe(true);
    expect(made.user).toMatchObject({ id: "user-1", email: "ada@example.test", emailVerified: true });
    // The sign-in is kept for the next launch, and every request names the trusted website.
    expect(JSON.parse(kept.value!)).toEqual({ [COOKIE]: "sess-1" });
    expect(svc.state.calls.filter((item) => item.url.startsWith(AUTH)).every((item) => item.headers.origin === SITE)).toBe(true);
    expect((await backend.setName("Ada")).name).toBe("Ada");
    expect((await backend.me())?.name).toBe("Ada");
  });

  it("coming back by code is the same account, and not fresh", async () => {
    const svc = service();
    const first = phone(svc);
    await first.backend.sendCode("ada@example.test");
    await first.backend.signInWithCode("ada@example.test", "482913");
    await first.backend.setName("Ada");
    const second = phone(svc);
    await second.backend.sendCode("ada@example.test");
    const back = await second.backend.signInWithCode("ada@example.test", "482913");
    expect(back).toMatchObject({ fresh: false, user: { id: "user-1", name: "Ada" } });
  });

  it("stays signed in across launches, and signing out forgets it", async () => {
    const svc = service();
    const first = phone(svc);
    await first.backend.sendCode("ada@example.test");
    await first.backend.signInWithCode("ada@example.test", "482913");
    const relaunched = phone(svc, first.kept);
    expect((await relaunched.backend.me())?.id).toBe("user-1");
    await relaunched.backend.signOut();
    expect(first.kept.value).toBeNull();
    expect(await relaunched.backend.me()).toBeNull();
    expect(svc.state.sessions.size).toBe(0);
  });

  it("keeps the session cookie when a phone joins several cookies into one line", async () => {
    const svc = service();
    svc.state.setCookieStyle = "joined";
    const { backend, kept } = phone(svc);
    await backend.sendCode("ada@example.test");
    await backend.signInWithCode("ada@example.test", "482913");
    expect(JSON.parse(kept.value!)).toEqual({ [COOKIE]: "sess-1" });
  });

  it("signs in with a password, and refuses a wrong one without keeping anything", async () => {
    const svc = service();
    svc.state.users.set("ada@example.test", { id: "user-1", name: "Ada", email: "ada@example.test", emailVerified: true });
    const { backend, kept } = phone(svc);
    await expect(backend.signIn("ada@example.test", "wrong")).rejects.toMatchObject({ status: 401 });
    expect(kept.value).toBeNull();
    expect((await backend.signIn("ada@example.test", "correct horse battery")).name).toBe("Ada");
  });

  it("shows nothing to an account whose email is not proven", async () => {
    const svc = service();
    svc.state.users.set("new@example.test", { id: "user-1", name: "New", email: "new@example.test", emailVerified: false });
    const { backend } = phone(svc);
    await expect(backend.signIn("new@example.test", "correct horse battery")).rejects.toMatchObject({ status: 403 });
    expect(await backend.me()).toBeNull();
    await expect(backend.communes()).rejects.toMatchObject({ status: 401 });
  });

  it("says so when Commune can't be reached", async () => {
    const svc = service();
    svc.state.offline = true;
    await expect(phone(svc).backend.sendCode("ada@example.test")).rejects.toMatchObject({ status: 0 });
  });
});

describe("reading and changing records", () => {
  async function signedIn(svc = service()) {
    const device = phone(svc);
    await device.backend.sendCode("ada@example.test");
    await device.backend.signInWithCode("ada@example.test", "482913");
    return { svc, ...device };
  }
  const dataCalls = (svc: ReturnType<typeof service>) => svc.state.calls.filter((item) => item.url.startsWith(DATA));

  it("deletes the account in one call, then signs this phone out", async () => {
    const { svc, backend, kept } = await signedIn();
    svc.state.rpc.set("delete_my_account", (_args, userId) => { expect(userId).toBe("user-1"); svc.state.users.clear(); svc.state.sessions.clear(); return { alreadyDeleted: false }; });
    await backend.deleteAccount();
    expect(dataCalls(svc)).toMatchObject([{ url: `${DATA}/rpc/delete_my_account`, method: "POST", body: {} }]);
    expect(kept.value).toBeNull();
    expect(await backend.me()).toBeNull();
    await expect(backend.communes()).rejects.toMatchObject({ status: 401 });
  });

  it("can ask again when the answer to a deletion got lost", async () => {
    const { svc, backend, kept } = await signedIn();
    let asked = 0;
    svc.state.rpc.set("delete_my_account", () => { asked += 1; svc.state.users.clear(); svc.state.sessions.clear(); if (asked === 1) throw { message: "upstream closed" }; return { alreadyDeleted: true }; });
    await expect(backend.deleteAccount()).rejects.toBeInstanceOf(ApiError);
    expect(kept.value).not.toBeNull();
    await backend.deleteAccount();
    expect(kept.value).toBeNull();
  });

  it("keeps the sign-in and says who to write to if the service can't delete accounts yet", async () => {
    const { backend, kept } = await signedIn();
    await expect(backend.deleteAccount()).rejects.toMatchObject({ message: expect.stringContaining("support@ourcommune.io") });
    expect(kept.value).not.toBeNull();
  });

  it("calls the database's own functions with the account's token", async () => {
    const { svc, backend } = await signedIn();
    svc.state.rpc.set("my_communes", (_args, userId) => [{ id: "c1", name: "Park Street", kind: "household", currency: "GBP", role: "admin", memberCount: 1, owner: userId }]);
    svc.state.rpc.set("create_commune_with_location", (args) => { expect(args).toEqual({ p_name: "Park Street", p_kind: "household", p_currency: "GBP", p_address: null, p_destination: null, p_stay_name: null, p_stay_address: null }); return "c1"; });
    expect(await backend.createCommune({ name: "Park Street", kind: "household", currency: "GBP" })).toBe("c1");
    expect((await backend.communes())[0]).toMatchObject({ id: "c1", owner: "user-1" });
    expect(dataCalls(svc).every((item) => item.headers.authorization?.startsWith("Bearer ") && !item.headers.cookie)).toBe(true);
  });

  it("asks for one token for many requests, and a new one when it is about to end", async () => {
    const { svc, backend } = await signedIn();
    svc.state.rpc.set("my_communes", () => []);
    const before = svc.state.tokens;
    await Promise.all([backend.communes(), backend.communes(), backend.communes()]);
    expect(svc.state.tokens).toBe(before);
    svc.state.now += 14.5 * 60 * 1000;
    await Promise.all([backend.communes(), backend.communes()]);
    expect(svc.state.tokens).toBe(before + 1);
  });

  it("falls back to asking for a token when the session answer carries none", async () => {
    const svc = service();
    svc.state.jwtInHeader = false;
    const { backend } = await signedIn(svc);
    svc.state.rpc.set("my_communes", () => []);
    expect(await backend.communes()).toEqual([]);
    expect(svc.state.calls.some((item) => item.url === `${AUTH}/token`)).toBe(true);
  });

  it("reports the database's refusals as nothing saved, with its words", async () => {
    const { svc, backend } = await signedIn();
    svc.state.rpc.set("find_join_code", () => { throw { code: "P0001", message: "Too many codes tried. Wait an hour, or ask for the link or QR code instead." }; });
    await expect(backend.findJoinCode("PARK-7Q4M2")).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Too many codes") });
    svc.state.rpc.set("revoke_join_code", () => { throw { code: "42501", message: "Only an admin can turn a code off" }; });
    await expect(backend.revokeJoinCode("x")).rejects.toMatchObject({ status: 403 });
  });

  it("joins by short code: look it up, see the commune, ask", async () => {
    const { svc, backend } = await signedIn();
    const token = "c0de".repeat(8);
    svc.state.rpc.set("find_join_code", (args) => (args.p_code === "PARK-7Q4M2" ? token : null));
    svc.state.rpc.set("preview_join_code", (args) => (args.p_token === token ? [{ commune_name: "Park Street", commune_kind: "household", member_count: 3, join_mode: "approve", already_member: false, waiting: false }] : []));
    svc.state.rpc.set("request_to_join", (args) => ({ status: "pending", requestId: "r1", asked: args.p_request_id }));
    expect(await backend.findJoinCode("PARK-7Q4M2")).toBe(token);
    expect(await backend.findJoinCode("PARK-22222")).toBeNull();
    expect(await backend.previewJoinCode(token)).toEqual({ communeName: "Park Street", communeKind: "household", memberCount: 3, joinMode: "approve", alreadyMember: false, waiting: false });
    expect(await backend.previewJoinCode("f".repeat(32))).toBeNull();
    expect(await backend.requestToJoin(token, "11111111-1111-4111-8111-111111111111")).toMatchObject({ status: "pending", asked: "11111111-1111-4111-8111-111111111111" });
  });

  it("gives join codes and invitations links on Commune's own website", async () => {
    const { svc, backend } = await signedIn();
    svc.state.rpc.set("create_join_code", () => ({ id: "j1", kind: "now", token: "a".repeat(32), code: "PARK-7Q4M2", createdAt: "2026-12-21T10:00:00Z", expiresAt: "2026-12-21T11:00:00Z" }));
    svc.state.rpc.set("create_commune_invite", () => "b".repeat(64));
    expect(await backend.createJoinCode("c1", "now", "r")).toMatchObject({ code: "PARK-7Q4M2", url: `${SITE}/j/${"a".repeat(32)}` });
    expect((await backend.invite("c1", "sam@example.test")).url).toBe(`${SITE}/invite?token=${"b".repeat(64)}`);
  });

  it("invites one named person with no email, and lists who is still waiting", async () => {
    const { svc, backend } = await signedIn();
    const seen: Array<Record<string, unknown>> = [];
    svc.state.rpc.set("create_personal_invite", (args) => { seen.push(args); return "c".repeat(64); });
    svc.state.rpc.set("list_commune_invites", () => [
      { id: "i1", email: null, invitee_name: "Maya Okafor", sent_via: "whatsapp", created_at: "2026-12-22T09:00:00Z", expires_at: "2999-01-01T00:00:00Z", accepted_at: null, revoked_at: null },
      { id: "i2", email: "theo@example.test", invitee_name: null, sent_via: null, created_at: "2026-12-21T09:00:00Z", expires_at: "2999-01-01T00:00:00Z", accepted_at: "2026-12-21T10:00:00Z", revoked_at: null },
    ]);
    expect((await backend.invitePerson("c1", "Maya Okafor", "whatsapp", "+447700900412")).url).toBe(`${SITE}/invite?token=${"c".repeat(64)}`);
    expect(seen).toEqual([{ p_commune_id: "c1", p_name: "Maya Okafor", p_sent_via: "whatsapp", p_phone: "+447700900412" }]);
    expect(await backend.waitingInvites("c1")).toEqual([{ id: "i1", name: "Maya Okafor", email: false, sentVia: "whatsapp", createdAt: "2026-12-22T09:00:00Z" }]);
  });
  it("shows invitations that reached you by your number, and answers them", async () => {
    const { svc, backend } = await signedIn();
    const said: string[] = [];
    svc.state.rpc.set("my_invites", () => [{ id: "i1", commune_id: "c9", commune_name: "Elm Road", invited_by_name: "Sam", created_at: "2026-12-22T09:00:00Z", expires_at: "2026-12-29T09:00:00Z" }]);
    svc.state.rpc.set("accept_my_invite", (args) => { said.push(`yes ${args.p_invite_id}`); return "c9"; });
    svc.state.rpc.set("decline_my_invite", (args) => { said.push(`no ${args.p_invite_id}`); return null; });
    expect(await backend.myInvites()).toEqual([{ id: "i1", communeId: "c9", communeName: "Elm Road", invitedByName: "Sam", createdAt: "2026-12-22T09:00:00Z", expiresAt: "2026-12-29T09:00:00Z" }]);
    expect(await backend.acceptMyInvite("i1")).toBe("c9");
    await backend.declineMyInvite("i2");
    svc.state.rpc.set("my_declined_invites", () => [{ id: "i2", commune_id: "c8", commune_name: "Oak Lane", invited_by_name: null, declined_at: "2026-12-22T09:00:00Z", keep_until: "2027-01-21T09:00:00Z" }]);
    svc.state.rpc.set("restore_my_invite", (args) => { said.push(`undo ${args.p_invite_id}`); return null; });
    expect(await backend.declinedInvites()).toEqual([{ id: "i2", communeId: "c8", communeName: "Oak Lane", invitedByName: null, declinedAt: "2026-12-22T09:00:00Z", keepUntil: "2027-01-21T09:00:00Z" }]);
    await backend.restoreMyInvite("i2");
    expect(said).toEqual(["yes i1", "no i2", "undo i2"]);
  });
  it("is honest that the phone cannot email an invitation yet", async () => {
    const { backend } = await signedIn();
    await expect(backend.emailInvitation("b".repeat(64))).rejects.toMatchObject({ status: 503 });
  });

  it("a database without join codes yet answers as missing, not as a crash", async () => {
    const { backend } = await signedIn();
    await expect(backend.joinState("c1")).rejects.toBeInstanceOf(ApiError);
  });

  it("signs out cleanly when the session has ended on Commune's side", async () => {
    const { svc, backend, kept } = await signedIn();
    svc.state.rpc.set("my_communes", () => []);
    svc.state.sessions.clear();
    svc.state.now += 20 * 60 * 1000;
    await expect(backend.communes()).rejects.toMatchObject({ status: 401 });
    expect(kept.value).toBeNull();
    expect(await backend.me()).toBeNull();
  });

  it("asks the database's own functions about a landlord, and the email sender for the files", async () => {
    const svc = service();
    const asked: Array<[string, string, string | undefined]> = [];
    const kept = { value: null as string | null };
    const call = neonCall({
      authUrl: AUTH, dataUrl: DATA, site: SITE, emailUrl: "https://email.example.test/", ownCookies: true, now: () => svc.state.now,
      store: { read: async () => kept.value, write: async (value) => { kept.value = value; } },
      fetch: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
        if (!String(input).startsWith("https://email.example.test")) return svc.fetchLike(input, init);
        asked.push([init.method ?? "GET", String(input), (init.headers as Record<string, string>).Authorization]);
        return init.method === "PUT" ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ error: "That file isn’t here." }), { status: 404 });
      }) as typeof fetch,
    });
    const backend = routedBackend(call, { code: true, password: true, apple: false, google: false, number: false, whatsapp: false });
    await backend.sendCode("ada@example.test");
    await backend.signInWithCode("ada@example.test", "482913");
    svc.state.rpc.set("new_home_file", (args) => { expect(args).toEqual({ p_kind: "repair", p_content_type: "image/jpeg", p_size_bytes: 3 }); return "f1"; });
    svc.state.rpc.set("send_home_repair", (args) => { expect(args.p_file_id).toBe("f1"); return "r1"; });
    const fileId = await backend.homes.keepPhoto("cGlj");
    await backend.homes.report("c1", { title: "Tap drips", detail: "", urgent: false, fileId, requestId: "q1" });
    await expect.poll(() => asked.length).toBe(2);
    expect(asked.map(([method, url]) => `${method} ${url}`)).toEqual(["PUT https://email.example.test/files/f1", "POST https://email.example.test/dispatch-operator"]);
    expect(asked.every(([, , token]) => token?.startsWith("Bearer "))).toBe(true);
    await expect(backend.homes.file("f1")).rejects.toMatchObject({ status: 404, message: "That file isn’t here." });
  });

  it("says plainly that photos are off when there is nowhere to keep them", async () => {
    const { svc, backend } = await signedIn();
    svc.state.rpc.set("new_home_file", () => "f1");
    await expect(backend.homes.keepPhoto("cGlj")).rejects.toMatchObject({ status: 503 });
  });
});
