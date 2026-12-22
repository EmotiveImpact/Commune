/**
 * Join codes (migration 0044): a QR code that needs no email. Whoever scans
 * it asks to join; what happens next is the commune's join setting, which only
 * an admin changes. The setting covers codes only: email invitations work as
 * they always have. People who join by code are always ordinary members.
 */
export type JoinMode = "approve" | "instant" | "off";
export type JoinCodeKind = "sticker" | "now";
/** `code` is the short one to say or type (PARK-7Q4M2, migration 0048); a server without it leaves it out. */
export type JoinCode = { id: string; kind: JoinCodeKind; token: string; code?: string; createdAt: string; expiresAt: string | null };
export type JoinRequest = { id: string; userId: string; name: string; email: string | null; createdAt: string; codeKind: JoinCodeKind };
export type JoinState = { joinMode: JoinMode; codes: JoinCode[]; requests: JoinRequest[] };
export type JoinCodePreview = {
  communeName: string; communeKind: "household" | "workspace" | "trip"; memberCount: number;
  joinMode: JoinMode; alreadyMember: boolean; waiting: boolean;
};
export type JoinResult = { status: "pending" | "joined" | "already_member" | "declined" | "cancelled"; requestId?: string; communeId?: string | null };

export const EMPTY_JOIN: JoinState = { joinMode: "approve", codes: [], requests: [] };

/** The three choices, as the invite page shows them. */
export const JOIN_MODES: Array<{ mode: JoinMode; label: string; line: string }> = [
  { mode: "approve", label: "Ask, then an admin approves", line: "Anyone who scans asks to join. They see nothing until an admin taps Approve." },
  { mode: "instant", label: "Join straight away", line: "Scanning adds them as a member at once." },
  { mode: "off", label: "Off (invitations only)", line: "Every QR code, join link and sticker stops working. Email and contact invitations still do." },
];

/** Shown under "Join straight away", which lets anyone holding the code in. */
export const INSTANT_WARNING = "Anyone with the code, even from a photo of it, can see this group’s names, bills and balances.";

const SITE = "https://app.ourcommune.io";

/** The short link a code's QR carries. The app opens it; so does the website. */
export function joinCodeUrl(token: string): string {
  return `${SITE}/j/${token}`;
}

/** A join code token from a scanned or tapped link (https /j/<code>, /join?code=, or commune://join-code/<code>). */
export function tokenFromJoinLink(link: string): string | null {
  const match = /(?:\/j\/|join-code\/|[?&]code=)([0-9a-f]{32})(?:$|[/?#&])/.exec(link.trim());
  return match ? match[1] : null;
}

/**
 * A typed short code, tidied the way the server reads it: PARK-7Q4M2 from
 * "park 7q4m2". Null until it has the shape of one (a word of three or four
 * letters, then five characters). 0 and 1 are read as O and I, which codes never use.
 */
export function tidyShortCode(typed: string): string | null {
  const plain = typed.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/0/g, "O").replace(/1/g, "I");
  if (!/^[A-Z]{3,4}[A-HJKMNP-Z2-9]{5}$/.test(plain)) return null;
  return `${plain.slice(0, -5)}-${plain.slice(-5)}`;
}

const SHORT_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
/** A short code in the server's shape, for the sample build: the commune's first real word, then five characters. */
export function shortCodeFor(communeName: string, random: () => number = Math.random): string {
  const word = (communeName.replace(/[^A-Za-z ]/g, "").split(" ").find((w) => w.length >= 3) ?? "HOME").toUpperCase().slice(0, 4);
  return `${word}-${Array.from({ length: 5 }, () => SHORT_ALPHABET[Math.floor(random() * SHORT_ALPHABET.length)]).join("")}`;
}

/** What someone gave you to join with: a link or QR text (the long code), or a short code to look up. */
export function readJoinEntry(entry: string): { token: string } | { code: string } | null {
  const token = tokenFromJoinLink(entry);
  if (token) return { token };
  const code = tidyShortCode(entry);
  return code ? { code } : null;
}

/** "Stops working at 13:05", or null for a sticker. */
export function expiryWords(code: JoinCode, now = new Date()): string | null {
  if (!code.expiresAt) return null;
  const end = new Date(code.expiresAt);
  const minutes = Math.round((end.getTime() - now.getTime()) / 60000);
  if (minutes <= 0) return "This code has stopped working";
  if (minutes < 60) return `Stops working in ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  return "Stops working in an hour";
}

/** A code still working now. */
export function isLive(code: JoinCode, now = new Date()): boolean {
  return !code.expiresAt || new Date(code.expiresAt).getTime() > now.getTime();
}

/** "40 minutes ago", for when someone asked. */
export function askedWords(createdAt: string, now = new Date()): string {
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(createdAt).getTime()) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

/** "12 days left", and "Last day" when there is less than one to go. */
export function daysLeft(until: string, now = Date.now()): string {
  const days = Math.ceil((Date.parse(until) - now) / 86400000);
  return days > 1 ? `${days} days left` : "Last day";
}
