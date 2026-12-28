// Builds the browser receipt reader into ../public/receipt-reader, which the
// phone app's web export serves as it is (/receipt-reader/...), or into the
// folder named: `node build.mjs ../../web/public/receipt-reader` is the web
// app's. Run before building either; the phones have their own readers and
// never load this.
//
//   reader.js                      the worker (PaddleOCR.js + OpenCV.js), built from src/reader.ts
//   ort-wasm-simd-threaded.{mjs,wasm}  ONNX Runtime Web, the plain WebAssembly build
//   models/PP-OCRv6_tiny_*.tar     the two model files, checked against the sums below
//
// The models are fetched from PaddleOCR's own download address once and kept
// in .cache; a file that doesn't match its sum stops the build.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] ?? join(here, "..", "public", "receipt-reader"));
const cache = join(here, ".cache");

const MODELS = {
  "PP-OCRv6_tiny_det_onnx_infer.tar": "ff6ab415b0a6e0c488550f2fb5d5046f1719848df220b2dc21b56402a65bc05d",
  "PP-OCRv6_tiny_rec_onnx_infer.tar": "1e13b22717b1edd89d4cde4fda272b6c17d5b505c97c2baea99da1a3a2d54b29",
};
const MODEL_HOME = "https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function model(name, sum) {
  const kept = join(cache, name);
  if (existsSync(kept) && sha256(await readFile(kept)) === sum) return kept;
  const response = await fetch(MODEL_HOME + name);
  if (!response.ok) throw new Error(`${name}: download answered ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha256(bytes) !== sum) throw new Error(`${name}: not the file expected (checksum differs)`);
  await mkdir(cache, { recursive: true });
  await writeFile(kept, bytes);
  return kept;
}

await rm(out, { recursive: true, force: true });
await mkdir(join(out, "models"), { recursive: true });

await build({
  // Wherever it is run from, packages come from this folder.
  absWorkingDir: here,
  entryPoints: [join(here, "src", "reader.ts")],
  outfile: join(out, "reader.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  legalComments: "eof",
  // OpenCV.js mentions these for Node; the browser path never asks for them.
  external: ["fs", "path", "crypto"],
  // The plain WebAssembly runtime (about 15 MB, under the 25 MiB a static file may be), loaded from beside reader.js.
  alias: { "onnxruntime-web": "onnxruntime-web/wasm" },
  conditions: ["onnxruntime-web-use-extern-wasm"],
  logLevel: "warning",
});

const ort = join(here, "node_modules", "onnxruntime-web", "dist");
for (const file of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) await copyFile(join(ort, file), join(out, file));
for (const [name, sum] of Object.entries(MODELS)) await copyFile(await model(name, sum), join(out, "models", name));

await writeFile(join(out, "NOTICE.txt"), [
  "Receipt reader for the web build of Commune.",
  "PaddleOCR.js and the PP-OCRv6 tiny models: PaddlePaddle authors, Apache License 2.0.",
  "ONNX Runtime Web: Microsoft, MIT License. OpenCV.js: OpenCV team, Apache License 2.0.",
  "",
].join("\n"));
console.log(`Receipt reader built into ${out}`);
