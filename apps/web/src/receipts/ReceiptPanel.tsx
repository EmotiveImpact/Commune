import { useEffect, useRef, useState, type ReactNode } from "react";
import { ReceiptText } from "lucide-react";
import { currencyWord } from "../data/words";
import { money, type CurrencyCode } from "../live/model";
import { cx } from "../ui/cx";
import { RowButton } from "../ui/rows";
import { PhotoViewer } from "./PhotoViewer";
import { readerReady, warmReader } from "./reader";
import type { ReceiptDraft } from "./useReceipt";
import "./receipts.css";

const PICTURES = "image/*";
const isPicture = (file: File) => file.type.startsWith("image/") || file.type === "application/pdf" || /\.(heic|heif)$/i.test(file.name);

/** A phone or tablet, whose photo chooser can open the camera. */
const hasCamera = () => globalThis.matchMedia?.("(pointer: coarse)").matches === true;

/**
 * The receipt a bill is filled in from, above its amount. Before there is
 * one: take a photo, choose one, drop it anywhere on the page or paste it.
 * After: the photo, what was read, and what to do if something is missing.
 * The words are the phone app's (apps/native/app/add-expense.tsx).
 */
export function ReceiptPanel({ receipt, currency, amountMinor, offByMinor, disabled, quiet = false }: {
  receipt: ReceiptDraft; currency: CurrencyCode; amountMinor: number | null;
  /** What the items and extras come to, less the total. */
  offByMinor: number;
  disabled: boolean;
  /** Two plain links under the amount, as on the phone app, in place of the panel. */
  quiet?: boolean;
}) {
  const { pictures, state, problem } = receipt;
  const camera = useRef<HTMLInputElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const more = useRef(false);
  const [dropping, setDropping] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [canSnap] = useState(hasCamera);
  const busy = state === "busy";
  const closed = disabled || busy;

  function ask(from: "camera" | "photos", another = false) {
    more.current = another;
    warmReader();
    (from === "camera" ? camera : chooser).current?.click();
  }

  // Dropped anywhere, or pasted: the browser would otherwise leave the page to show a dropped photo.
  const { add } = receipt;
  const has = pictures.length > 0;
  useEffect(() => {
    const withFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") === true;
    const over = (event: DragEvent) => {
      if (!withFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = closed ? "none" : "copy";
      if (!closed) { setDropping(true); warmReader(); }
    };
    const left = (event: DragEvent) => { if (!event.relatedTarget) setDropping(false); };
    const drop = (event: DragEvent) => {
      if (!withFiles(event)) return;
      event.preventDefault();
      setDropping(false);
      if (!closed) void add([...event.dataTransfer!.files].filter(isPicture));
    };
    const paste = (event: ClipboardEvent) => {
      const files = [...event.clipboardData?.files ?? []].filter(isPicture);
      if (!files.length || closed) return;
      event.preventDefault();
      void add(files);
    };
    document.addEventListener("dragover", over);
    document.addEventListener("dragleave", left);
    document.addEventListener("drop", drop);
    document.addEventListener("paste", paste);
    return () => {
      document.removeEventListener("dragover", over);
      document.removeEventListener("dragleave", left);
      document.removeEventListener("drop", drop);
      document.removeEventListener("paste", paste);
    };
  }, [add, closed]);

  const input = (which: "camera" | "photos") => <input ref={which === "camera" ? camera : chooser} type="file" accept={PICTURES} hidden
    aria-label={which === "camera" ? "Take a photo of a receipt" : "Choose receipt photos"} {...which === "camera" ? { capture: "environment" as const } : { multiple: true }}
    onChange={(event) => {
      const files = [...event.target.files ?? []];
      event.target.value = "";
      void add(files, more.current);
    }} />;
  const inputs = <>{canSnap ? input("camera") : null}{input("photos")}</>;
  const wrong = problem ? <p className="c-receipt-problem" role="alert">{problem}</p> : null;

  if (!has) {
    if (quiet) return <div className="c-receipt-links">
      {inputs}
      <p>{canSnap ? <button className="r-link is-quiet" type="button" disabled={closed} onClick={() => ask("camera")}>Scan a receipt</button> : null}
        <button className="r-link is-quiet" type="button" disabled={closed} onClick={() => ask("photos")}>{canSnap ? <>Choose a photo<span className="c-visually-hidden"> of a receipt</span></> : "Choose a receipt photo"}</button></p>
      {wrong}
    </div>;
    return <div className={cx("c-receipt-panel", "is-empty", dropping && "is-dropping")}>
      {inputs}
      <ReceiptText className="c-receipt-icon" size={22} strokeWidth={1.7} aria-hidden="true" />
      <div className="c-receipt-words"><strong>{dropping ? "Drop it here" : "Got a receipt?"}</strong>
        <p>{canSnap ? "A photo of it fills in the bill." : "Drop it here to fill this in."}</p></div>
      <div className="c-receipt-act">
        {canSnap ? <RowButton disabled={closed} onClick={() => ask("camera")}>Take a photo</RowButton> : null}
        <RowButton disabled={closed} onClick={() => ask("photos")}>{canSnap ? "Choose one" : "Choose a photo"}</RowButton>
      </div>
      {wrong}
    </div>;
  }

  const count = pictures.length;
  const [heading, words] = headingFor(receipt, { currency, amountMinor, offByMinor, count });
  return <div className={cx("c-receipt-panel", dropping && "is-dropping")}>
    {inputs}
    <button className="c-receipt-thumb" type="button" aria-label={count > 1 ? `Look at the ${count} receipt photos` : "Look at the receipt photo"} onClick={() => setViewing(true)}>
      <img src={pictures[0]} alt="" />{count > 1 ? <i aria-hidden="true">{count}</i> : null}
    </button>
    <div className="c-receipt-words" role="status">
      <strong className={busy ? "is-busy" : undefined}>{busy ? <i className="c-receipt-spin" aria-hidden="true" /> : null}{heading}</strong>
      <p>{words}</p>
      {!busy && offByMinor < 0 && state === "read" ? <RowButton disabled={closed} onClick={() => ask(canSnap ? "camera" : "photos", true)}>Add a photo</RowButton> : null}
    </div>
    <div className="c-receipt-act is-stacked">
      {busy ? null : <button className="r-link is-quiet" type="button" disabled={closed} onClick={() => ask(canSnap ? "camera" : "photos")}>{canSnap ? "Retake" : "Change"}<span className="c-visually-hidden"> the receipt photo</span></button>}
      <button className="r-link is-quiet" type="button" disabled={disabled} onClick={receipt.remove}>Remove<span className="c-visually-hidden"> the receipt</span></button>
    </div>
    {wrong}
    {viewing ? <PhotoViewer title="Your receipt" pictures={pictures} onClose={() => setViewing(false)} /> : null}
  </div>;
}

function headingFor(receipt: ReceiptDraft, { currency, amountMinor, offByMinor, count }: {
  currency: CurrencyCode; amountMinor: number | null; offByMinor: number; count: number;
}): [string, ReactNode] {
  const { state, items, unjoined, printedIn } = receipt;
  const stays = `Type the amount. The ${count > 1 ? "photos stay" : "photo stays"} with the bill.`;
  if (state === "read" && offByMinor < 0) return [`${money(-offByMinor, currency)} of items missing`, count > 1 && unjoined
    ? "Two of the photos don’t overlap. Add the part between them."
    : "Add the part that didn’t fit, with a line or two from the last photo."];
  if (state === "read" && offByMinor > 0) return [`Items are ${money(offByMinor, currency)} over the total`, "Check the prices in Who had what."];
  switch (state) {
    case "busy": return [count > 1 ? `Reading ${count} photos…` : "Reading the receipt…", readerReady() ? "This takes a few seconds." : "The first one takes a little longer."];
    case "read": return ["Read from your receipt", `${count > 1 ? `${count} photos joined. ` : ""}${items ? `${items.lines.length} items. ` : ""}Check it first.`];
    case "unsure": return [`Is ${amountMinor ? money(amountMinor, currency) : "this"} the total?`, "No line said total, so check it."];
    case "foreign": return [`This receipt is in ${printedIn ? currencyWord(printedIn) : "other money"}`, `The bill is in ${currencyWord(currency)}, so check the amount.`];
    case "blank": return ["Couldn’t find the total", stays];
    default: return ["Receipt attached", stays];
  }
}
