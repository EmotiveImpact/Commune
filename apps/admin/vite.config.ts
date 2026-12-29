import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const PORT = 3000;
const API_PORT = Number(process.env.COMMUNE_API_PORT ?? 3002);
if (!Number.isInteger(API_PORT) || API_PORT < 1024 || API_PORT > 65535) throw new Error("COMMUNE_API_PORT must be a local port between 1024 and 65535");

export const sharedCode = [{ find: /^@commune\/core$/, replacement: fileURLToPath(new URL("../../packages/core/src/index.ts", import.meta.url)) }];

/**
 * What the map needs that differs between the two builds. The real one loads its worker as a file and its streets from
 * OpenFreeMap. The sample (VITE_ADMIN_SAMPLE=1) becomes one HTML file that also opens offline, so it carries the worker,
 * and the map tiles in ADMIN_MAP_TILES when that names a file of them.
 */
function mapFiles(sample: boolean): Plugin {
  const ids = ["virtual:map-worker", "virtual:map-tiles"];
  return {
    name: "admin-map-files",
    resolveId: (id) => (ids.includes(id) ? `\0${id}` : undefined),
    load(id) {
      if (id === "\0virtual:map-tiles") {
        const file = process.env.ADMIN_MAP_TILES;
        return `export default JSON.parse(${JSON.stringify(sample && file && existsSync(file) ? readFileSync(file, "utf8") : "{}")});`;
      }
      if (id !== "\0virtual:map-worker") return undefined;
      return sample
        ? `import code from "maplibre-gl/dist/maplibre-gl-worker.mjs?raw"; export default URL.createObjectURL(new Blob([code], { type: "text/javascript" }));`
        : `export { default } from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";`;
    },
  };
}

export default defineConfig(() => {
  const sample = process.env.VITE_ADMIN_SAMPLE === "1";
  return {
    resolve: { alias: sharedCode },
    plugins: [react(), mapFiles(sample)],
    build: sample
      ? { assetsInlineLimit: () => true, cssCodeSplit: false, chunkSizeWarningLimit: 9000, rollupOptions: { output: { inlineDynamicImports: true } } }
      : { assetsInlineLimit: (file: string) => (file.endsWith(".woff2") ? false : undefined), chunkSizeWarningLimit: 1200 },
    // The one UI port on this machine: stop the web app before starting this.
    server: { host: "127.0.0.1", port: PORT, strictPort: true, allowedHosts: ["localhost", "127.0.0.1"], proxy: { "/api": { target: `http://127.0.0.1:${API_PORT}`, changeOrigin: false } } },
    preview: { host: "127.0.0.1", port: PORT, strictPort: true, allowedHosts: ["localhost", "127.0.0.1"] },
  };
});
