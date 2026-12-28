import type { BillItems } from "@commune/receipt/billItems";

/**
 * Receipt photos, and who had what, kept with their bills in this browser.
 * Commune's server doesn't store photos yet, so the people you share a bill
 * with don't see them, as on the phone app. Each account's are its own, and
 * signing out removes them (forgetReceipts).
 *
 * A browser may have no storage, or refuse it; the bill matters more than its
 * photo, so nothing here throws.
 */
export type KeptReceipt = {
  /** JPEG data URLs, top to bottom: more than one for a long receipt taken in parts. */
  photos: string[];
  items: BillItems | null;
};

const DATABASE = "commune.receipts";
const STORE = "kept";
const keyOf = (userId: string, expenseId: string) => `${userId}/${expenseId}`;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** One step on the store, resolved once it is safely written. */
async function step<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = act(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

/** Whether it was kept. */
export async function keepReceipt(userId: string, expenseId: string, kept: KeptReceipt): Promise<boolean> {
  try {
    if (kept.photos.length || kept.items) await step("readwrite", (store) => store.put(kept, keyOf(userId, expenseId)));
    else await step("readwrite", (store) => store.delete(keyOf(userId, expenseId)));
    return true;
  } catch {
    return false;
  }
}

export async function receiptOf(userId: string, expenseId: string): Promise<KeptReceipt | null> {
  try {
    return await step<KeptReceipt | undefined>("readonly", (store) => store.get(keyOf(userId, expenseId))) ?? null;
  } catch {
    return null;
  }
}

/** Signing out: none of the account's receipts stay in this browser. */
export async function forgetReceipts(userId: string): Promise<void> {
  try {
    // Every key that starts "userId/": "0" is the character after "/".
    await step("readwrite", (store) => store.delete(IDBKeyRange.bound(`${userId}/`, `${userId}0`, false, true)));
  } catch {
    // Nothing could have been kept either.
  }
}
