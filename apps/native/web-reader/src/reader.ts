/// <reference lib="webworker" />
/**
 * Reads the text on a receipt photo in the browser, for the phone app's web
 * build. It runs in its own worker so the page stays responsive, and nothing
 * leaves the device: the model files are fetched once from the app's own
 * address and the photo is read where it is.
 *
 * The reader is PP-OCRv6 tiny (PaddleOCR, Apache 2.0) on ONNX Runtime Web.
 * It answers with each piece of text and its four corners; the app turns that
 * into the same shape the phones give (src/lib/receiptText.ts, seenFromCorners).
 *
 * Message in:  { id, photo: Blob }, or { warm: true } to load the reader ahead of a photo
 * Message out: { id, width, height, boxes: [{ text, corners }] } or { id, error, started }
 */
import { PaddleOCR, type OcrResultItem } from "@paddleocr/paddleocr-js";
import cvModule from "@techstark/opencv-js";

declare const self: DedicatedWorkerGlobalScope;

type Corner = [number, number];
type Ask = { id: number; photo: Blob } | { warm: true };
/** The one part of OpenCV.js used here: a picture made from RGBA pixels, freed by hand. */
type OpenCv = { matFromImageData(pixels: ImageData): { delete(): void } };
type Reader = { ocr: PaddleOCR; cv: OpenCv };

/** The longest side a photo is read at, as on the iPhone: small print stays sharp without holding a huge photo. */
const LONGEST_SIDE = 3000;
/** The longest side a small picture is drawn up to, as on the phones: a receipt saved from a web page can print each line a few pixels tall. */
const ENLARGED_SIDE = 2000;

const here = new URL("./", self.location.href).href;
let ready: Promise<Reader> | null = null;

function reader(): Promise<Reader> {
  if (ready) return ready;
  const starting = (async () => {
    // Several threads only where the page is cross-origin isolated; one otherwise, which still works.
    const threads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
    // Not worker mode (this already is the worker), so this is the reader itself.
    const ocr = (await PaddleOCR.create({
      textDetectionModelName: "PP-OCRv6_tiny_det",
      textDetectionModelAsset: { url: `${here}models/PP-OCRv6_tiny_det_onnx_infer.tar` },
      textRecognitionModelName: "PP-OCRv6_tiny_rec",
      textRecognitionModelAsset: { url: `${here}models/PP-OCRv6_tiny_rec_onnx_infer.tar` },
      ortOptions: { backend: "wasm", wasmPaths: here, numThreads: threads },
    })) as PaddleOCR;
    // The reader has started OpenCV by now; the photo is handed over as OpenCV's own picture, which needs no page.
    const cv = (cvModule instanceof Promise ? await cvModule : cvModule) as unknown as OpenCv;
    return { ocr, cv };
  })();
  // A failed start is not kept, so the next photo tries again.
  starting.catch(() => { ready = null; });
  ready = starting;
  return starting;
}

/** The photo the right way up (as the camera saw it), no longer than LONGEST_SIDE and no shorter than ENLARGED_SIDE, as RGBA pixels. */
async function pixelsOf(photo: Blob): Promise<ImageData> {
  const whole = await createImageBitmap(photo, { imageOrientation: "from-image" });
  const longest = Math.max(whole.width, whole.height);
  const scale = longest > LONGEST_SIDE ? LONGEST_SIDE / longest : longest < ENLARGED_SIDE ? ENLARGED_SIDE / longest : 1;
  const width = Math.round(whole.width * scale), height = Math.round(whole.height * scale);
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No canvas to read the photo with");
  context.imageSmoothingQuality = "high";
  context.drawImage(whole, 0, 0, width, height);
  whole.close();
  return context.getImageData(0, 0, width, height);
}

self.addEventListener("message", async (event: MessageEvent<Ask>) => {
  // Nothing is answered: a reader that can't load says so when there is a photo.
  if ("warm" in event.data) { reader().catch(() => undefined); return; }
  const { id, photo } = event.data;
  let started = false;
  try {
    const { ocr, cv } = await reader();
    started = true;
    const pixels = await pixelsOf(photo);
    const picture = cv.matFromImageData(pixels);
    try {
      const [result] = await ocr.predict(picture);
      const boxes = result.items.map((item: OcrResultItem) => ({ text: item.text, corners: item.poly.map(([x, y]) => [x, y] as Corner) }));
      self.postMessage({ id, width: pixels.width, height: pixels.height, boxes });
    } finally {
      picture.delete();
    }
  } catch (error) {
    // `started` false: the reader itself couldn't load (offline, say), so the app falls back to typing the bill in.
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error), started });
  }
});
