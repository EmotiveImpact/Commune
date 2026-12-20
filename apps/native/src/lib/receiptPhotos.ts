/**
 * Which receipt photo belongs to which bill. The photos themselves are files
 * in the app's own folder on this phone; this is the list that ties each to
 * its bill, kept by file name because the folder's full address changes when
 * the app updates.
 */
export type ReceiptPhotos = Record<string, string>;

export const RECEIPTS_STORE = "commune.receipts.v1";

const SAFE_NAME = /^receipt-[A-Za-z0-9-]+\.(jpg|jpeg|png|heic|webp)$/;

export function addReceipt(list: ReceiptPhotos, expenseId: string, name: string): ReceiptPhotos {
  return { ...list, [expenseId]: name };
}

export function removeReceipt(list: ReceiptPhotos, expenseId: string): ReceiptPhotos {
  if (!(expenseId in list)) return list;
  const next = { ...list };
  delete next[expenseId];
  return next;
}

/** Reads a stored list, ignoring anything that isn't a bill id and one of our own file names. */
export function parseReceipts(raw: string | null): ReceiptPhotos {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return {};
    const out: ReceiptPhotos = {};
    for (const [id, name] of Object.entries(value as Record<string, unknown>)) if (id && typeof name === "string" && SAFE_NAME.test(name)) out[id] = name;
    return out;
  } catch { return {}; }
}

/** The file a photo is kept as, named after the request that made its bill so saving twice keeps one copy. */
export function receiptName(requestId: string, uri: string): string {
  const ending = /\.(jpe?g|png|heic|webp)(?:$|\?)/i.exec(uri)?.[1].toLowerCase() ?? "jpg";
  return `receipt-${requestId.replace(/[^A-Za-z0-9-]/g, "")}.${ending}`;
}
