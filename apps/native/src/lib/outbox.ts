import type { BillItems } from "./billItems";

/**
 * Records made with no signal wait here and send once the phone is back
 * online. Each carries the request id it was made with, so sending it again
 * after a dropped connection can never record it twice.
 */
export type ExpenseCommand = {
  title: string; amountMinor: number; category: string; dueOn: string | null; paidByUserId: string;
  shares: Array<{ userId: string; amountMinor: number }>; requestId: string;
};
export type ReportCommand = { amountMinor: number; sentOn: string; reference: string | null; requestId: string };

type Made = {
  /** The account that made the record. Only that account may send it: anyone else would be refused, and the record lost. */
  account?: string;
  /** Why the server said no. The record is never sent again, and stays only until the person who made it has been told. */
  refused?: string;
};

export type Queued = Made & (
  | { id: string; kind: "report"; communeId: string; shareId: string; input: ReportCommand; label: string }
  | { id: string; kind: "expense"; communeId: string; input: ExpenseCommand; label: string;
    /**
     * Receipt photos already kept on this phone, to tie to the bill once it is
     * sent: every part of a long one. Records queued before receipts came in
     * parts hold one name.
     */
    receipt?: string | string[];
    /** Who had what, for a bill split by item, to keep with the bill once it is sent. */
    items?: BillItems });

export const OUTBOX_STORE = "commune.outbox.v1";

/** The receipt photos a queued bill carries, as a list. */
export function queuedPhotos(item: Queued): string[] {
  if (item.kind !== "expense" || !item.receipt) return [];
  return typeof item.receipt === "string" ? [item.receipt] : item.receipt;
}

/** Adds a record once; the same request id is never queued twice. */
export function enqueue(list: Queued[], item: Queued): Queued[] {
  return list.some((queued) => queued.id === item.id) ? list : [...list, item];
}

/** "Commune can't be reached": the request never got an answer, so it may be retried. */
export function isNetworkError(cause: unknown): boolean {
  return !!cause && typeof cause === "object" && (cause as { status?: unknown }).status === 0;
}

/** The records this account made on this phone. */
export function ownQueue(list: Queued[], accountId: string | null | undefined): Queued[] {
  return accountId ? list.filter((item) => !item.account || item.account === accountId) : [];
}

/** The records still to be sent. */
export const toSend = (list: Queued[]): Queued[] => list.filter((item) => item.refused == null);

/** The records the server said no to, which nobody has been told about yet. */
export const turnedDown = (list: Queued[]): Array<{ label: string; reason: string }> =>
  list.flatMap((item) => (item.refused == null ? [] : [{ label: item.label, reason: item.refused }]));

/** How long to wait before trying again, longer after each try that didn't get through. */
export function retryAfter(tries: number): number {
  return [5_000, 15_000, 60_000][tries] ?? 300_000;
}

/**
 * Worth sending again later: no answer, a sign-in that has ended, too many
 * tries, or a fault on the server's side. Nobody looked at the record and
 * said no, so it must not be thrown away.
 */
export function tryAgainLater(cause: unknown): boolean {
  if (isNetworkError(cause)) return true;
  const status = cause && typeof cause === "object" ? (cause as { status?: unknown }).status : undefined;
  return typeof status === "number" && (status === 401 || status === 408 || status === 429 || status >= 500);
}

/**
 * Sends the queue in order. A dropped connection, or anything else worth
 * trying again, stops the run and keeps that record and the rest for next
 * time. Any other error means the server looked at it and said no, so it is
 * dropped and reported rather than retried forever.
 */
export async function flush(list: Queued[], send: (item: Queued) => Promise<void>):
  Promise<{ sent: Queued[]; failed: Array<{ item: Queued; cause: unknown }>; left: Queued[] }> {
  const sent: Queued[] = [];
  const failed: Array<{ item: Queued; cause: unknown }> = [];
  for (let index = 0; index < list.length; index++) {
    const item = list[index];
    try {
      await send(item);
      sent.push(item);
    } catch (cause) {
      if (tryAgainLater(cause)) return { sent, failed, left: list.slice(index) };
      failed.push({ item, cause });
    }
  }
  return { sent, failed, left: [] };
}

/** Reads a stored queue, ignoring anything that does not look like one. */
export function parseOutbox(raw: string | null): Queued[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((item): item is Queued =>
      !!item && typeof item === "object" && typeof (item as Queued).id === "string" &&
      ((item as Queued).kind === "report" || (item as Queued).kind === "expense")) : [];
  } catch { return []; }
}
