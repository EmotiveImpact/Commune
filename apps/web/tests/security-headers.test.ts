// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { exactConnectPolicy, releaseId } from "../vite.config";

// The app's hosting rules on Cloudflare: public/_headers, wrangler.jsonc and
// cloudflare/fallback.js.
// Each block of public/_headers: a path, then its indented "Name: value" lines.
const blocks = new Map<string, Map<string, string>>();
let block: Map<string, string> | undefined;
for (const line of readFileSync(new URL("../public/_headers", import.meta.url), "utf8").split("\n")) {
  if (!line.trim() || line.startsWith("#")) continue;
  if (!/^\s/.test(line)) {
    blocks.set(line.trim(), block = new Map());
  } else if (line.trim().startsWith("! ")) {
    // A header an earlier block set, taken off for this path.
    block?.set(line.trim(), "");
  } else {
    const at = line.indexOf(":");
    block?.set(line.slice(0, at).trim(), line.slice(at + 1).trim());
  }
}
const headers = blocks.get("/*") ?? new Map<string, string>();
const policy = new Map((headers.get("Content-Security-Policy") ?? "").split(";").map((part) => {
  const [name, ...values] = part.trim().split(/\s+/);
  return [name, values] as const;
}));
// wrangler.jsonc is JSON with // comments on their own lines.
const wrangler = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8")
  .split("\n").filter((line) => !line.trim().startsWith("//")).join("\n")) as {
  main: string;
  assets: { directory: string; binding: string; not_found_handling: string };
};

describe("hosted security headers", () => {
  it("stops other sites framing the app and keeps scripts to the app's own files", () => {
    expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
    expect(headers.get("X-Frame-Options")).toBe("DENY");
    expect(policy.get("script-src")).toEqual(["'self'"]);
    expect(policy.get("object-src")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'none'"]);
    expect(policy.get("form-action")).toEqual(["'self'"]);
    expect([...policy.values()].flat()).not.toContain("'unsafe-inline'");
    expect([...policy.values()].flat()).not.toContain("'unsafe-eval'");
  });

  it("takes fonts and styles only from the app's own files", () => {
    expect(policy.get("style-src")).toEqual(["'self'"]);
    expect(policy.get("font-src")).toEqual(["'self'"]);
    expect(readFileSync(new URL("../index.html", import.meta.url), "utf8")).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  });

  it("sends nosniff, a referrer policy and a permissions policy", () => {
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(headers.get("Permissions-Policy")).toContain("camera=()");
  });
});

it("keeps the link to a passed-on repair out of other sites and search results", () => {
  const job = blocks.get("/job/*");
  expect(job?.has("! Referrer-Policy")).toBe(true);
  expect(job?.get("Referrer-Policy")).toBe("no-referrer");
  expect(job?.get("X-Robots-Tag")).toBe("noindex");
});

describe("the receipt reader's own policy", () => {
  // Its picture library builds functions as it starts, which the page itself never may (above). A worker follows
  // the policy its own file is served with, so the reader has one: no pages, no pictures, and nothing off this site.
  it("replaces the page's policy for its files alone, and reaches only this site", () => {
    const reader = blocks.get("/receipt-reader/*")!;
    expect([...reader]).toEqual([
      ["! Content-Security-Policy", ""],
      ["Content-Security-Policy", "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'self'"],
    ]);
    expect([...blocks].filter(([, values]) => values.get("Content-Security-Policy")?.includes("unsafe-eval")).map(([path]) => path)).toEqual(["/receipt-reader/*"]);
  });
});

describe("hosted files", () => {
  it("lets browsers keep built files, whose names change with their content", () => {
    expect([...blocks.get("/assets/*") ?? []]).toEqual([["Cache-Control", "public, max-age=31536000, immutable"]]);
  });

  it("keeps the workers.dev address and passed-on repairs out of search results, and nothing else", () => {
    const hidden = [...blocks].filter(([, values]) => values.has("X-Robots-Tag")).map(([path]) => path);
    expect(hidden).toEqual(["/job/*", "https://:worker.:account.workers.dev/*"]);
  });

  it("serves the built files, with the app page for any other path a browser opens", () => {
    expect(wrangler.assets).toEqual({ directory: "./dist", binding: "ASSETS", not_found_handling: "single-page-application" });
    expect(wrangler.main).toBe("cloudflare/fallback.js");
  });

  it("answers a missing built file with not found rather than the app page", async () => {
    const { default: fallback } = await import("../cloudflare/fallback.js") as {
      default: { fetch(request: Request, env: { ASSETS: { fetch(request: Request): Promise<Response> } }): Promise<Response> };
    };
    const asked: string[] = [];
    const env = { ASSETS: { fetch: async (request: Request) => { asked.push(request.url); return new Response("app page"); } } };
    const missing = await fallback.fetch(new Request("https://app.example.test/assets/index-old.js"), env);
    expect(missing.status).toBe(404);
    // A build without the receipt reader: the bill is typed in, rather than the page read as a script.
    expect((await fallback.fetch(new Request("https://app.example.test/receipt-reader/reader.js"), env)).status).toBe(404);
    expect(asked).toEqual([]);
    // A link preview asks for a page without saying it is navigating: it gets the app page.
    const preview = await fallback.fetch(new Request("https://app.example.test/invite/abc?x=1"), env);
    expect(await preview.text()).toBe("app page");
    expect(asked).toEqual(["https://app.example.test/"]);
  });
});

describe("the build's exact connect policy", () => {
  const html = '<head>\n    <meta charset="UTF-8" />\n</head>';
  const transform = (env: Record<string, string>) => {
    const hook = exactConnectPolicy(env).transformIndexHtml as (html: string) => string;
    return hook(html);
  };

  it("names only the Neon endpoints the build was configured with", () => {
    const out = transform({
      VITE_NEON_AUTH_URL: "https://ep-a.neonauth.c-2.eu-west-2.aws.neon.tech/neondb/auth",
      VITE_NEON_DATA_API_URL: "https://ep-a.apirest.c-2.eu-west-2.aws.neon.tech/neondb/rest/v1",
      VITE_REMINDER_FUNCTION_URL: " https://br-a.compute.eu-west-2.aws.neon.tech ",
    });
    expect(out).toContain(`<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="connect-src 'self' `
      + "https://ep-a.neonauth.c-2.eu-west-2.aws.neon.tech https://ep-a.apirest.c-2.eu-west-2.aws.neon.tech https://br-a.compute.eu-west-2.aws.neon.tech\" />");
  });

  it("names the Data API host derived from the Neon Auth URL when the build sets no Data API URL", () => {
    // Production sets only the Auth URL; leaving the derived host out blocked every read after sign-in.
    const out = transform({
      VITE_NEON_AUTH_URL: "https://ep-a.neonauth.c-7.us-east-2.aws.neon.tech/neondb/auth",
      VITE_REMINDER_FUNCTION_URL: "https://br-a-reminders.compute.c-7.us-east-2.aws.neon.tech/",
    });
    expect(out).toContain("connect-src 'self' https://ep-a.neonauth.c-7.us-east-2.aws.neon.tech "
      + "https://ep-a.apirest.c-7.us-east-2.aws.neon.tech https://br-a-reminders.compute.c-7.us-east-2.aws.neon.tech\" />");
  });

  it("adds nothing to a build without Neon endpoints, such as the local app", () => {
    expect(transform({})).toBe(html);
  });
});

describe("the release an error report names", () => {
  it("is the commit Cloudflare built, else local", () => {
    expect(releaseId({ WORKERS_CI_COMMIT_SHA: "0BEA24B1234567890abcdef" })).toBe("0bea24b12345");
    expect(releaseId({ WORKERS_CI_COMMIT_SHA: "not a commit" })).toBe("local");
    expect(releaseId({})).toBe("local");
  });
});
