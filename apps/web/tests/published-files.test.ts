// @vitest-environment node
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Everything in public/ is published on the app's domain as it is. Design
// references and prototypes live in reference/, which only the dev server
// serves.
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]);
}

describe("published files", () => {
  it("publishes only the app's own files", () => {
    const root = join(process.cwd(), "public");
    expect(files(root).map((file) => relative(root, file))
      // The receipt reader is built into public/ before a release (`pnpm run build:reader`) and is not in the repository.
      .filter((file) => !file.startsWith("receipt-reader/")).sort())
      // _headers is Cloudflare's header rules (infra/cloudflare/README.md): Cloudflare reads
      // it and does not serve it.
      .toEqual(["_headers", "apple-touch-icon.png", "favicon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png",
        "logo-mark.svg", "logo.png", "manifest.webmanifest"]);
  });
});
