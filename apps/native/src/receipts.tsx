import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { dropPhotoFile, keepPhotoFile, photoFileUri } from "./lib/receiptFiles";
import { addReceipt, parseReceipts, receiptName, removeReceipt, RECEIPTS_STORE, type ReceiptPhotos } from "./lib/receiptPhotos";
import { BILL_ITEMS_STORE, parseBillItemsList, type BillItems, type BillItemsList } from "./lib/billItems";

type Receipts = {
  /** The photo kept with that bill, or null. */
  photoOf(expenseId: string): string | null;
  /**
   * Puts a new photo somewhere safe before its bill is saved, named after the
   * request that makes the bill. Gives back what to attach, or null if it
   * couldn't be kept.
   */
  keep(uri: string, requestId: string): string | null;
  /** Ties a kept photo to the bill it belongs to. */
  attach(expenseId: string, kept: string): void;
  /** Throws a kept photo away, with its tie to a bill if it has one. */
  drop(kept: string): void;
  remove(expenseId: string): void;
  /** Who had what, for a bill split by item on this phone, or null. */
  itemsOf(expenseId: string): BillItems | null;
  /** Keeps who had what with a bill. */
  attachItems(expenseId: string, items: BillItems): void;
};

const none = () => undefined;
const Context = createContext<Receipts>({ photoOf: () => null, keep: () => null, attach: none, drop: none, remove: none, itemsOf: () => null, attachItems: none });

/**
 * Receipt photos, kept with their bills on this phone. Like your own photo
 * and commune covers, they stay on the phone until Commune's server stores
 * photos; the people you share a bill with don't see them yet.
 * In a browser there are no files, so a photo lasts until the page is closed.
 */
export function ReceiptsProvider({ children }: { children: ReactNode }) {
  const web = Platform.OS === "web";
  const [list, setList] = useState<ReceiptPhotos>({});
  const latest = useRef(list);
  // Who had what, kept the same way: on this phone, and for the page's life in a browser.
  const [items, setItems] = useState<BillItemsList>({});
  const latestItems = useRef(items);
  useEffect(() => {
    if (web) return;
    AsyncStorage.getItem(BILL_ITEMS_STORE).then((raw) => {
      const next = { ...parseBillItemsList(raw), ...latestItems.current };
      latestItems.current = next;
      setItems(next);
    }).catch(() => undefined);
  }, [web]);
  const changeItems = useCallback((next: BillItemsList) => {
    latestItems.current = next;
    setItems(next);
    if (!web) AsyncStorage.setItem(BILL_ITEMS_STORE, JSON.stringify(next)).catch(() => undefined);
  }, [web]);
  useEffect(() => {
    if (web) return;
    AsyncStorage.getItem(RECEIPTS_STORE).then((raw) => {
      // Anything attached before the saved list arrived is kept on top of it.
      const next = { ...parseReceipts(raw), ...latest.current };
      latest.current = next;
      setList(next);
    }).catch(() => undefined);
  }, [web]);
  const change = useCallback((next: ReceiptPhotos) => {
    if (next === latest.current) return;
    latest.current = next;
    setList(next);
    if (!web) AsyncStorage.setItem(RECEIPTS_STORE, JSON.stringify(next)).catch(() => undefined);
  }, [web]);
  const value = useMemo<Receipts>(() => ({
    photoOf: (expenseId) => { const kept = list[expenseId]; return kept ? (web ? kept : photoFileUri(kept)) : null; },
    keep(uri, requestId) {
      if (web) return uri;
      const name = receiptName(requestId, uri);
      return keepPhotoFile(uri, name) ? name : null;
    },
    attach: (expenseId, kept) => change(addReceipt(latest.current, expenseId, kept)),
    drop(kept) {
      const owner = Object.keys(latest.current).find((expenseId) => latest.current[expenseId] === kept);
      if (owner) change(removeReceipt(latest.current, owner));
      if (!web) dropPhotoFile(kept);
    },
    remove(expenseId) {
      if (latestItems.current[expenseId]) { const next = { ...latestItems.current }; delete next[expenseId]; changeItems(next); }
      const kept = latest.current[expenseId];
      if (!kept) return;
      change(removeReceipt(latest.current, expenseId));
      if (!web) dropPhotoFile(kept);
    },
    itemsOf: (expenseId) => items[expenseId] ?? null,
    attachItems: (expenseId, record) => changeItems({ ...latestItems.current, [expenseId]: record }),
  }), [list, items, web, change, changeItems]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useReceipts(): Receipts {
  return useContext(Context);
}
