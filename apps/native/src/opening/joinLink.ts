/**
 * Someone signed out opens a join link: a scanned code or an invitation. They
 * make an account or sign in through the opening like anyone else, and the
 * link comes with them, so they finish at that commune and never have to find
 * the code again.
 */
export type JoinLink = { kind: "code" | "invite"; token: string };

const TOKEN = /^[A-Za-z0-9_-]{1,200}$/;
const one = (value: string | string[] | undefined) => (typeof value === "string" && TOKEN.test(value) ? value : null);

/** The link in the opening's or sign-in's address (?code= or ?invite=). */
export function joinLinkFrom(params: { code?: string | string[]; invite?: string | string[] }): JoinLink | null {
  const code = one(params.code);
  if (code) return { kind: "code", token: code };
  const invite = one(params.invite);
  return invite ? { kind: "invite", token: invite } : null;
}

/** The address part that carries a link from one screen to the next. */
export function joinLinkParams(link: JoinLink | null): { code?: string; invite?: string } {
  if (!link) return {};
  return link.kind === "code" ? { code: link.token } : { invite: link.token };
}

/** Where a link leads once its person is signed in. */
export function joinLinkRoute(link: JoinLink) {
  return link.kind === "code"
    ? { pathname: "/join-code/[token]" as const, params: { token: link.token } }
    : { pathname: "/join/[token]" as const, params: { token: link.token } };
}
