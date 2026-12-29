import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { dropPhotoFile, keepPhotoFile, photoFileUri } from "./lib/receiptFiles";
import { addReceipt, ownerOf, parseReceipts, receiptName, removeReceipt, RECEIPTS_STORE, type ReceiptPhotos } from "./lib/receiptPhotos";
import { changeHands } from "./lib/thisPhone";
import { BILL_ITEMS_STORE, parseBillItemsList, type BillItems, type BillItemsList } from "./lib/billItems";

type Receipts = {
  /** The photos kept with that bill, top to bottom: more than one for a long receipt taken in parts. */
  photosOf(expenseId: string): string[];
  /**
   * Puts new photos somewhere safe before their bill is saved, named after the
   * request that makes the bill. Gives back what to attach, or null if none
   * could be kept.
   */
  keep(uris: string[], requestId: string): string[] | null;
  /** Ties kept photos to the bill they belong to. */
  attach(expenseId: string, kept: string[]): void;
  /** Throws kept photos away, with their tie to a bill if they have one. */
  drop(kept: string[]): void;
  remove(expenseId: string): void;
  /** Throws away every photo and who-had-what kept on this phone. */
  forgetAll(): void;
  /** Who had what, for a bill split by item on this phone, or null. */
  itemsOf(expenseId: string): BillItems | null;
  /** Keeps who had what with a bill. */
  attachItems(expenseId: string, items: BillItems): void;
  /** Puts one account's photos and who-had-what aside, and brings back another's: they may share a bill, never a photo. */
  changeHands(from: string | null, to: string): Promise<void>;
};

const none = () => undefined;
const Context = createContext<Receipts>({ photosOf: () => [], keep: () => null, attach: none, drop: none, remove: none, forgetAll: none, itemsOf: () => null, attachItems: none, changeHands: async () => undefined });

/**
 * Receipt photos, kept with their bills on this phone (every part of a long one). Like your own photo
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
  // Both lists as they were saved, read before anything puts them aside.
  const read = useRef<Promise<unknown>[]>([]);
  useEffect(() => {
    if (web) return;
    read.current.push(AsyncStorage.getItem(BILL_ITEMS_STORE).then((raw) => {
      const next = { ...parseBillItemsList(raw), ...latestItems.current };
      latestItems.current = next;
      setItems(next);
    }).catch(() => undefined));
  }, [web]);
  const changeItems = useCallback((next: BillItemsList) => {
    latestItems.current = next;
    setItems(next);
    if (!web) AsyncStorage.setItem(BILL_ITEMS_STORE, JSON.stringify(next)).catch(() => undefined);
  }, [web]);
  useEffect(() => {
    if (web) return;
    read.current.push(AsyncStorage.getItem(RECEIPTS_STORE).then((raw) => {
      // Anything attached before the saved list arrived is kept on top of it.
      const next = { ...parseReceipts(raw), ...latest.current };
      latest.current = next;
      setList(next);
    }).catch(() => undefined));
  }, [web]);
  const change = useCallback((next: ReceiptPhotos) => {
    if (next === latest.current) return;
    latest.current = next;
    setList(next);
    if (!web) AsyncStorage.setItem(RECEIPTS_STORE, JSON.stringify(next)).catch(() => undefined);
  }, [web]);
  // In a browser nothing is stored, so what is put aside waits here.
  const aside = useRef<Record<string, { photos: ReceiptPhotos; items: BillItemsList }>>({});
  const handOver = useCallback(async (from: string | null, to: string) => {
    await Promise.all(read.current);
    let next: { photos: ReceiptPhotos; items: BillItemsList };
    if (web) {
      if (from) aside.current[from] = { photos: latest.current, items: latestItems.current };
      next = aside.current[to] ?? (from ? { photos: {}, items: {} } : { photos: latest.current, items: latestItems.current });
      delete aside.current[to];
    } else {
      await changeHands([RECEIPTS_STORE, BILL_ITEMS_STORE], from, to);
      const [photos, kept] = await Promise.all([AsyncStorage.getItem(RECEIPTS_STORE), AsyncStorage.getItem(BILL_ITEMS_STORE)]);
      next = { photos: parseReceipts(photos), items: parseBillItemsList(kept) };
    }
    latest.current = next.photos;
    latestItems.current = next.items;
    setList(next.photos);
    setItems(next.items);
  }, [web]);
  const value = useMemo<Receipts>(() => ({
    photosOf: (expenseId) => (list[expenseId] ?? []).map((kept) => (web ? kept : photoFileUri(kept))),
    keep(uris, requestId) {
      if (web) return uris.length ? uris : null;
      // A part that couldn't be copied is left out; the others are still kept.
      const kept = uris.map((uri, part) => ({ uri, name: receiptName(requestId, uri, part) })).filter(({ uri, name }) => keepPhotoFile(uri, name)).map(({ name }) => name);
      return kept.length ? kept : null;
    },
    attach: (expenseId, kept) => change(addReceipt(latest.current, expenseId, kept)),
    drop(kept) {
      for (const name of kept) {
        const owner = ownerOf(latest.current, name);
        if (owner) change(removeReceipt(latest.current, owner));
        if (!web) dropPhotoFile(name);
      }
    },
    remove(expenseId) {
      if (latestItems.current[expenseId]) { const next = { ...latestItems.current }; delete next[expenseId]; changeItems(next); }
      const kept = latest.current[expenseId];
      if (!kept) return;
      change(removeReceipt(latest.current, expenseId));
      if (!web) kept.forEach(dropPhotoFile);
    },
    forgetAll() {
      if (!web) Object.values(latest.current).flat().forEach(dropPhotoFile);
      change({});
      changeItems({});
    },
    itemsOf: (expenseId) => items[expenseId] ?? null,
    attachItems: (expenseId, record) => changeItems({ ...latestItems.current, [expenseId]: record }),
    changeHands: handOver,
  }), [list, items, web, change, changeItems, handOver]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useReceipts(): Receipts {
  return useContext(Context);
}
