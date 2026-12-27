import type { CorneredText, PartsReading, Seen } from "@commune/receipt/receiptText";

/*
 * Reads receipt photos in the browser, with the reader the phone app's web
 * build uses (apps/native/web-reader, built into public/receipt-reader by
 * `pnpm run build:reader`): PP-OCRv6 tiny in a worker. A photo is read on this
 * device and sent nowhere, and nothing is paid for. The first reading fetches
 * the reader (about 13 MB, then kept by the browser), so it starts loading as
 * soon as someone goes to choose a photo.
 */

type Answer =
  | { id: number; width: number; height: number; boxes: CorneredText[] }
  | { id: number; error: string; started: boolean };

const READER = `${import.meta.env.BASE_URL}receipt-reader/reader.js`;
/** Longer than a first reading on a slow connection takes; after it the bill is typed in as before. */
const PATIENCE_MS = 90_000;

// Undefined until first asked for; null where this browser can't run the reader or its files aren't there.
let worker: Worker | null | undefined;
let asked = 0;
const waiting = new Map<number, (answer: Answer | null) => void>();

function readerWorker(): Worker | null {
  if (worker !== undefined) return worker;
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") return (worker = null);
  try {
    worker = new Worker(READER, { type: "module", name: "receipt-reader" });
  } catch {
    return (worker = null);
  }
  worker.addEventListener("message", (event: MessageEvent<Answer>) => {
    answered = true;
    const answer = waiting.get(event.data.id);
    waiting.delete(event.data.id);
    answer?.(event.data);
  });
  // The reader couldn't load (offline, say) or broke outright: whoever is waiting types the bill in, and the next photo tries again.
  worker.addEventListener("error", () => {
    worker?.terminate();
    worker = undefined;
    for (const answer of waiting.values()) answer(null);
    waiting.clear();
  });
  return worker;
}

let answered = false;
/** Whether a photo has been read since the page opened: the first one waits for the reader to load. */
export const readerReady = () => answered;

/** Starts loading the reader, for someone about to choose a photo. */
export function warmReader(): void {
  readerWorker()?.postMessage({ warm: true });
}

const NOTHING_SEEN: Seen = { width: 0, height: 0, lines: [] };

/**
 * Reads the total, shop, date and each line from a receipt: one photo, or a
 * long receipt's parts, each read on its own and joined where their lines
 * repeat. Null when this browser can't run the reader (the bill is typed in);
 * a reading with nothing in it when the photos couldn't be read.
 */
export async function readReceipt(photos: Blob[], options: { today: string; monthFirst?: boolean }): Promise<PartsReading | null> {
  const reader = readerWorker();
  if (!reader) return null;
  const { readReceiptParts, seenFromCorners } = await import("@commune/receipt/receiptText");
  const parts: Seen[] = [];
  for (const photo of photos) {
    const id = ++asked;
    const answer = await new Promise<Answer | null>((resolve) => {
      const timer = setTimeout(() => { waiting.delete(id); resolve(null); }, PATIENCE_MS);
      waiting.set(id, (got) => { clearTimeout(timer); resolve(got); });
      reader.postMessage({ id, photo });
    });
    if (!answer || ("error" in answer && !answer.started)) return null;
    parts.push("error" in answer ? NOTHING_SEEN : seenFromCorners(answer.width, answer.height, answer.boxes));
  }
  return readReceiptParts(parts, options);
}
