import net from "node:net";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin, type Rollup } from "vite";
import react from "@vitejs/plugin-react";

const PORT = 3000;
// Loopback only. Browser QA can point this one UI at an isolated test API
// (COMMUNE_API_PORT=3005) instead of starting a second UI server.
const API_PORT = Number(process.env.COMMUNE_API_PORT ?? 3002);
if (!Number.isInteger(API_PORT) || API_PORT < 1024 || API_PORT > 65535) {
  throw new Error("COMMUNE_API_PORT must be a local port between 1024 and 65535");
}

/** Chrome can resolve localhost to ::1. Keep both listeners loopback-only. */
function listenIpv6Too(): Plugin {
  return {
    name: "listen-ipv6-too",
    configureServer(server) {
      server.httpServer?.once("listening", () => {
        const proxy = net.createServer((client) => {
          const dest = net.connect({ port: PORT, host: "127.0.0.1" });
          dest.on("error", () => client.destroy());
          client.on("error", () => dest.destroy());
          client.pipe(dest);
          dest.pipe(client);
        });
        proxy.on("error", (err) => {
          console.warn("[ipv6]", err.message);
        });
        proxy.listen({ port: PORT, host: "::1", ipv6Only: true });
      });
    },
  };
}

/** The Data API host the Neon SDK derives from a Neon Auth URL: ep-x.neonauth.… becomes ep-x.apirest.… */
export function derivedDataApiOrigin(authUrl: string): string | undefined {
  const url = new URL(authUrl);
  if (!url.hostname.includes(".neonauth.")) return undefined;
  url.hostname = url.hostname.replace(".neonauth.", ".apirest.");
  return url.origin;
}

/**
 * public/_headers allows connections to any HTTPS host, so a preview built for
 * a new Neon branch cannot break on its host name. A build that knows its Neon
 * endpoints narrows that to exactly those origins; browsers enforce both.
 */
export function exactConnectPolicy(env: Record<string, string | undefined>): Plugin {
  return {
    name: "exact-connect-policy",
    apply: "build",
    transformIndexHtml(html) {
      const authUrl = env.VITE_NEON_AUTH_URL?.trim();
      // Without its own Data API URL, the app derives it from the Neon Auth
      // URL (src/live/neon.ts), so the policy must name that host too, or the
      // browser refuses every read and nobody can get past signing in.
      const dataUrl = env.VITE_NEON_DATA_API_URL?.trim() || (authUrl ? derivedDataApiOrigin(authUrl) : undefined);
      const origins = [authUrl, dataUrl, env.VITE_REMINDER_FUNCTION_URL]
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value))
        .map((value) => new URL(value).origin);
      if (!origins.length) return html;
      const charset = '<meta charset="UTF-8" />';
      if (!html.includes(charset)) throw new Error("index.html must declare its charset before the connect policy");
      return html.replace(charset, `${charset}\n    <meta http-equiv="Content-Security-Policy" content="connect-src 'self' ${[...new Set(origins)].join(" ")}" />`);
    },
  };
}

/**
 * The production data client (src/live/neon.ts and the Neon SDK) is a chunk
 * of its own that src/live/api.ts imports on first use. Every visit needs it
 * at once to check the session, so the page starts downloading it alongside
 * the main bundle rather than after the main bundle has run.
 */
export function preloadDataClient(): Plugin {
  let base = "/";
  return {
    name: "preload-data-client",
    apply: "build",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const chunks = Object.values(ctx.bundle ?? {}).filter((item): item is Rollup.OutputChunk => item.type === "chunk");
        const client = chunks.find((chunk) => !chunk.isEntry && chunk.facadeModuleId?.endsWith("/src/live/neon.ts"));
        if (!client) return [];
        const entries = new Set(chunks.filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName));
        return [client.fileName, ...client.imports.filter((file) => !entries.has(file))].map((file) => ({
          tag: "link",
          attrs: { rel: "modulepreload", crossorigin: true, href: `${base}${file}` },
          injectTo: "head" as const,
        }));
      },
    },
  };
}

/**
 * Which build sent an error report (src/live/reports.ts): the commit
 * Cloudflare (Workers Builds) built, else "local".
 */
export function releaseId(env: Record<string, string | undefined>): string {
  const commit = env.WORKERS_CI_COMMIT_SHA?.trim().toLowerCase() ?? "";
  return /^[0-9a-f]{7,40}$/.test(commit) ? commit.slice(0, 12) : "local";
}

/**
 * packages/core by name, as tsconfig.json's paths and vitest.config.ts name it, with the opening stories as an entry of their own.
 * @commune/receipt is the phone app's own reading of a receipt (its total, shop, date and lines) and the split by item, so
 * both apps read the same receipt the same way.
 */
export const sharedCode = [
  { find: /^@commune\/core$/, replacement: fileURLToPath(new URL("../../packages/core/src/index.ts", import.meta.url)) },
  { find: /^@commune\/core\/stories$/, replacement: fileURLToPath(new URL("../../packages/core/src/stories/index.ts", import.meta.url)) },
  { find: /^@commune\/receipt\/(receiptText|itemSplit|billItems)$/, replacement: `${fileURLToPath(new URL("../native/src/lib", import.meta.url))}/$1.ts` },
];

/**
 * How TypeScript is compiled, the same for every file (tsconfig.base.json's target; the React plugin sets JSX). Without it
 * Vite reads the tsconfig.json nearest each file, and the phone app's extends Expo's, which is only there once that app is installed.
 */
export const compile = { tsconfigRaw: JSON.stringify({ compilerOptions: { target: "es2022", useDefineForClassFields: true, alwaysStrict: true } }) };

export default defineConfig(({ mode }) => ({
  resolve: { alias: sharedCode },
  esbuild: compile,
  plugins: [
    react(),
    listenIpv6Too(),
    exactConnectPolicy(loadEnv(mode, fileURLToPath(new URL(".", import.meta.url)), "VITE_")),
    preloadDataClient(),
  ],
  define: {
    __COMMUNE_RELEASE__: JSON.stringify(releaseId(process.env)),
  },
  build: {
    // The hosted policy allows fonts only from the app's own origin
    // (font-src 'self'), so a small font must never become a data: URL.
    assetsInlineLimit: (file: string) => (file.endsWith(".woff2") ? false : undefined),
  },
  server: {
    host: "127.0.0.1",
    port: PORT,
    strictPort: true,
    allowedHosts: ["localhost", "127.0.0.1"],
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${API_PORT}`,
        changeOrigin: false,
      },
    },
  },
  preview: {
    host: "127.0.0.1",
    port: PORT,
    strictPort: true,
    allowedHosts: ["localhost", "127.0.0.1"],
  },
}));
