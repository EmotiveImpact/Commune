// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nextReleases, parseReleases, prepare, type Release } from "../scripts/release";

const NOW = new Date("2026-12-22T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

describe("which releases keep their files", () => {
  it("keeps the release being replaced, however old it is", () => {
    const live = [{ at: daysAgo(90), files: ["old.js"] }];
    expect(nextReleases(live, ["new.js"], NOW)).toEqual([{ at: NOW.toISOString(), files: ["new.js"] }, ...live]);
  });

  it("drops a release once it has been replaced for a week", () => {
    const live = [{ at: daysAgo(1), files: ["c.js"] }, { at: daysAgo(8), files: ["b.js"] }, { at: daysAgo(9), files: ["a.js"] }];
    // b was live until a day ago; a stopped being live eight days ago.
    expect(nextReleases(live, ["d.js"], NOW).map((release) => release.files[0])).toEqual(["d.js", "c.js", "b.js"]);
  });
});

describe("the list the live site publishes", () => {
  it("refuses the app page, which is what a site without a list answers", () => {
    expect(() => parseReleases("<!doctype html><html></html>")).toThrow("--previous");
  });

  it.each([["[]"], ['[{"at":"soon","files":["a.js"]}]'], [`[{"at":"${daysAgo(1)}","files":["../index.html"]}]`]])("refuses %s", (text) => {
    expect(() => parseReleases(text)).toThrow("not a list of releases");
  });
});

describe("the two steps", () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "release-"));
    mkdirSync(join(folder, "dist/assets"), { recursive: true });
    writeFileSync(join(folder, "dist/index.html"), "new page");
    writeFileSync(join(folder, "dist/_headers"), "headers");
    writeFileSync(join(folder, "dist/assets/app-new.js"), "new");
    writeFileSync(join(folder, "dist/assets/shared.js"), "shared");
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  const live: Release[] = [{ at: daysAgo(2), files: ["app-old.js", "shared.js"] }];
  const run = (read = async (file: string) => new TextEncoder().encode(`live ${file}`)) =>
    prepare({ build: join(folder, "dist"), out: join(folder, "out"), live, page: "old page", now: NOW, read });

  it("changes only the page and the list between them, and both hold every file", async () => {
    const { first, second } = await run();
    for (const step of [first, second]) {
      expect(readdirSync(join(step, "assets")).sort()).toEqual(["app-new.js", "app-old.js", "shared.js"]);
      expect(readFileSync(join(step, "assets/app-old.js"), "utf8")).toBe("live app-old.js");
      expect(readFileSync(join(step, "_headers"), "utf8")).toBe("headers");
    }
    expect(readFileSync(join(first, "index.html"), "utf8")).toBe("old page");
    expect(readFileSync(join(second, "index.html"), "utf8")).toBe("new page");
  });

  it("lists the new release only once its page is live, so a release that stopped can run again", async () => {
    const { first, second } = await run();
    expect(parseReleases(readFileSync(join(first, "releases.json"), "utf8"))).toEqual(live);
    expect(parseReleases(readFileSync(join(second, "releases.json"), "utf8")).map((release) => release.files))
      .toEqual([["app-new.js", "shared.js"], ["app-old.js", "shared.js"]]);
  });

  it("stops when a live file cannot be read", async () => {
    await expect(run(async () => { throw new Error("answered 404"); })).rejects.toThrow("404");
  });
});
