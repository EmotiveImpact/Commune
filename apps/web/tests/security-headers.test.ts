// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { exactConnectPolicy, releaseId } from "../vite.config";

type VercelConfig = {
  headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
  rewrites: Array<{ source: string; destination: string }>;
};
const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")) as VercelConfig;
const headers = new Map(vercel.headers.find((rule) => rule.source === "/(.*)")?.headers.map((header) => [header.key, header.value]));
const policy = new Map((headers.get("Content-Security-Policy") ?? "").split(";").map((part) => {
  const [name, ...values] = part.trim().split(/\s+/);
  return [name, values] as const;
}));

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

describe("hosted files", () => {
  it("answers a missing built file with not found rather than the app page", () => {
    expect(vercel.rewrites).toEqual([{ source: "/((?!assets/).*)", destination: "/index.html" }]);
    const fallback = new RegExp(`^${vercel.rewrites[0].source}$`);
    expect(fallback.test("/assets/index-old.js")).toBe(false);
    for (const path of ["/", "/settings", "/invite", "/privacy"]) expect(fallback.test(path)).toBe(true);
  });

  it("lets browsers keep built files, whose names change with their content", () => {
    expect(vercel.headers.find((rule) => rule.source === "/assets/(.*)")?.headers)
      .toEqual([{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }]);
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

// The same app on Cloudflare (wrangler.jsonc, public/_headers and
// cloudflare/fallback.js), kept in step with vercel.json above.
describe("the Cloudflare copy of the hosting rules", () => {
  // Each block of public/_headers: a path, then its indented "Name: value" lines.
  const blocks = new Map<string, Map<string, string>>();
  let block: Map<string, string> | undefined;
  for (const line of readFileSync(new URL("../public/_headers", import.meta.url), "utf8").split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      blocks.set(line.trim(), block = new Map());
    } else {
      const at = line.indexOf(":");
      block?.set(line.slice(0, at).trim(), line.slice(at + 1).trim());
    }
  }
  // wrangler.jsonc is JSON with // comments on their own lines.
  const wrangler = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8")
    .split("\n").filter((line) => !line.trim().startsWith("//")).join("\n")) as {
    main: string;
    assets: { directory: string; binding: string; not_found_handling: string };
  };

  it("sends the headers vercel.json sends, on the same paths", () => {
    expect([...blocks.get("/*") ?? []]).toEqual([...headers]);
    expect([...blocks.get("/assets/*") ?? []]).toEqual([["Cache-Control", "public, max-age=31536000, immutable"]]);
  });

  it("keeps the workers.dev address out of search results, and only that address", () => {
    const hidden = [...blocks].filter(([, values]) => values.has("X-Robots-Tag")).map(([path]) => path);
    expect(hidden).toEqual(["https://:worker.:account.workers.dev/*"]);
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
    expect(asked).toEqual([]);
    // A link preview asks for a page without saying it is navigating: it gets the app page.
    const preview = await fallback.fetch(new Request("https://app.example.test/invite/abc?x=1"), env);
    expect(await preview.text()).toBe("app page");
    expect(asked).toEqual(["https://app.example.test/"]);
  });
});

describe("the release an error report names", () => {
  it("is the commit Vercel or Cloudflare built, else local", () => {
    expect(releaseId({ VERCEL_GIT_COMMIT_SHA: "0BEA24B1234567890abcdef" })).toBe("0bea24b12345");
    expect(releaseId({ WORKERS_CI_COMMIT_SHA: "0bea24b1234567890abcdef" })).toBe("0bea24b12345");
    expect(releaseId({ WORKERS_CI_COMMIT_SHA: "not a commit" })).toBe("local");
    expect(releaseId({})).toBe("local");
  });
});
