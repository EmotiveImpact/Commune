import { useCallback, useEffect, useRef, useState } from "react";
import type { Claims, ExtrasBy } from "@commune/receipt/itemSplit";
import type { ReceiptItems, ReceiptReading } from "@commune/receipt/receiptText";
import { todayIso } from "../data/operations";
import type { CurrencyCode } from "../live/model";
import { keepablePhoto } from "./photo";
import { readReceipt } from "./reader";

/**
 * What came of reading a receipt: everything ("read"), a total nothing called
 * a total ("unsure"), other money ("foreign"), no total ("blank"), or a
 * browser that can't read it ("manual").
 */
export type ReceiptState = "idle" | "busy" | "read" | "unsure" | "foreign" | "blank" | "manual";

/** One photo: the file as it was chosen, which is read, and the smaller picture kept with the bill. */
type Part = { file: Blob; picture: string };

/** The most photos one choice takes, as on the phone: enough for a very long receipt. */
const MOST_AT_ONCE = 6;

/**
 * The receipt a bill is being filled in from (apps/native/app/add-expense.tsx):
 * its photos, what was read from them, and who had what. `onRead` fills in the
 * form.
 */
export function useReceipt(currency: CurrencyCode, onRead: (found: ReceiptReading) => void) {
  const [parts, setParts] = useState<Part[]>([]);
  const [state, setState] = useState<ReceiptState>("idle");
  const [problem, setProblem] = useState("");
  const [unjoined, setUnjoined] = useState(0);
  const [printedIn, setPrintedIn] = useState<CurrencyCode | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [items, setItems] = useState<ReceiptItems | null>(null);
  const [claims, setClaims] = useState<Claims>({});
  const [guests, setGuests] = useState<string[]>([]);
  const [extrasBy, setExtrasBy] = useState<ExtrasBy>("what-they-had");
  const [byItem, setByItem] = useState(false);
  // Each choice of photos is a run of its own; one that was replaced or taken off no longer answers.
  const run = useRef(0);
  const read = useRef(onRead);
  useEffect(() => { read.current = onRead; });
  useEffect(() => () => { run.current += 1; }, []);

  const forgetReading = useCallback(() => {
    setUnjoined(0); setPrintedIn(null); setDay(null);
    setItems(null); setClaims({}); setGuests([]); setByItem(false);
  }, []);

  const remove = useCallback(() => {
    run.current += 1;
    setParts([]); setState("idle"); setProblem("");
    forgetReading();
  }, [forgetReading]);

  /** `more`: another part of the same receipt, read with the photos already chosen. */
  const add = useCallback(async (files: File[], more = false) => {
    if (!files.length) return;
    const mine = ++run.current;
    setProblem("");
    try {
      const chosen = await Promise.all(files.slice(0, MOST_AT_ONCE).map(async (file) => ({ file, picture: await keepablePhoto(file) })));
      if (run.current !== mine) return;
      const all = more ? [...parts, ...chosen] : chosen;
      setParts(all);
      setState("busy");
      const joined = await readReceipt(all.map((part) => part.file), { today: todayIso(), monthFirst: currency === "USD" });
      if (run.current !== mine) return;
      forgetReading();
      if (!joined) { setState("manual"); return; }
      const found = joined.reading;
      setUnjoined(joined.unjoined);
      setDay(found.date);
      // A receipt printed in other money keeps its figure: nothing is converted, so the person is told to check.
      const foreign = !!found.currency && found.currency !== currency;
      setPrintedIn(foreign ? found.currency : null);
      setState(!found.amountMinor ? "blank" : foreign ? "foreign" : found.amountSure ? "read" : "unsure");
      // Two or more lines read: the bill can be split by them.
      setItems(found.items && found.items.lines.length >= 2 ? found.items : null);
      read.current(found);
    } catch (cause) {
      if (run.current !== mine) return;
      setProblem(cause instanceof Error ? cause.message : "Couldn’t open that photo. Try again.");
      // The photos already there, if any, stay as they were.
      setState((now) => now === "busy" ? "manual" : now);
    }
  }, [currency, forgetReading, parts]);

  return {
    pictures: parts.map((part) => part.picture), state, problem, unjoined, printedIn, day, add, remove,
    items, setItems, claims, setClaims, guests, setGuests, extrasBy, setExtrasBy, byItem, setByItem,
  };
}

export type ReceiptDraft = ReturnType<typeof useReceipt>;
