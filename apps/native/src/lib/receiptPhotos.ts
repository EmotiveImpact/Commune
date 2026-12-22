/**
 * Which receipt photos belong to which bill. The photos themselves are files
 * in the app's own folder on this phone; this is the list that ties them to
 * their bill, kept by file name because the folder's full address changes
 * when the app updates. A long receipt taken in parts keeps every part, top
 * to bottom.
 */
export type ReceiptPhotos = Record<string, string[]>;

export const RECEIPTS_STORE = "commune.receipts.v1";

const SAFE_NAME = /^receipt-[A-Za-z0-9-]+\.(jpg|jpeg|png|heic|webp)$/;

export function addReceipt(list: ReceiptPhotos, expenseId: string, names: string[]): ReceiptPhotos {
  return names.length ? { ...list, [expenseId]: names } : list;
}

export function removeReceipt(list: ReceiptPhotos, expenseId: string): ReceiptPhotos {
  if (!(expenseId in list)) return list;
  const next = { ...list };
  delete next[expenseId];
  return next;
}

/** The bill a kept photo belongs to, if any. */
export function ownerOf(list: ReceiptPhotos, name: string): string | null {
  return Object.keys(list).find((expenseId) => list[expenseId].includes(name)) ?? null;
}

/**
 * Reads a stored list, ignoring anything that isn't a bill id and our own file
 * names. Lists saved before receipts came in parts hold one name per bill.
 */
export function parseReceipts(raw: string | null): ReceiptPhotos {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return {};
    const out: ReceiptPhotos = {};
    for (const [id, kept] of Object.entries(value as Record<string, unknown>)) {
      const names = (Array.isArray(kept) ? kept : [kept]).filter((name): name is string => typeof name === "string" && SAFE_NAME.test(name));
      if (id && names.length) out[id] = names;
    }
    return out;
  } catch { return {}; }
}

/**
 * The file a photo is kept as, named after the request that made its bill so
 * saving twice keeps one copy. A long receipt's later parts are numbered from 2.
 */
export function receiptName(requestId: string, uri: string, part = 0): string {
  const ending = /\.(jpe?g|png|heic|webp)(?:$|\?)/i.exec(uri)?.[1].toLowerCase() ?? "jpg";
  return `receipt-${requestId.replace(/[^A-Za-z0-9-]/g, "")}${part > 0 ? `-${part + 1}` : ""}.${ending}`;
}
