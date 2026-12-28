/**
 * Puts a finished build live without breaking pages while it switches over.
 *
 *   node scripts/release.ts                     releases dist
 *   node scripts/release.ts --previous <dir>    the first time only: the live
 *                                               site's own build, because it
 *                                               has no releases.json yet
 *   node scripts/release.ts --prepare           writes both steps, sends nothing
 *
 * A new version takes a minute or two to reach all of Cloudflare. Until then a
 * page from one version can ask for a file that only the other one has, and
 * the app does not start. So a release has two steps, and every version holds
 * the files of the versions beside it:
 *
 *   1. today's page, with today's files and the new ones
 *   2. once that is everywhere, the new page, with the same files
 *
 * Whichever of two neighbouring versions answers, every file is there. Files
 * from earlier releases stay for a week, for tabs left open. releases.json,
 * published with the app, lists them. infra/cloudflare/README.md has more.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export type Release = { at: string; files: string[] };

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
// The longest changeover seen was about 90 seconds (22 December 2026).
const SETTLE_MS = 180_000;
const LIST = "releases.json";

/** The files of a build that carry a hash in their name. */
export function assetNames(directory: string): string[] {
  return readdirSync(join(directory, "assets")).sort();
}

/** Reads releases.json. Without one the live site answers with the app page, which is refused. */
export function parseReleases(text: string): Release[] {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error("The live site has no releases.json. Pass its build with --previous."); }
  const valid = Array.isArray(value) && value.length > 0 && value.every((item: Release) =>
    !Number.isNaN(Date.parse(item?.at)) && Array.isArray(item.files) && item.files.length > 0
    && item.files.every((file) => typeof file === "string" && /^[\w.-]+$/.test(file) && !file.startsWith(".")));
  if (!valid) throw new Error("The live releases.json is not a list of releases.");
  return value as Release[];
}

/** Newest first: the new release, the one it replaces, and any that was still live in the last week. */
export function nextReleases(live: Release[], files: string[], now: Date): Release[] {
  const kept = live.filter((_, index) => index === 0 || now.getTime() - Date.parse(live[index - 1].at) < KEEP_MS);
  return [{ at: now.toISOString(), files }, ...kept];
}

/**
 * Writes the two steps as folders to deploy. `page` is the page live now, and
 * `read` returns one of the live release's files.
 */
export async function prepare(options: {
  build: string; out: string; live: Release[]; page: string; now: Date;
  read: (file: string) => Promise<Uint8Array>;
}): Promise<{ first: string; second: string; releases: Release[] }> {
  const { build, out, live, page, now, read } = options;
  const built = assetNames(build);
  const releases = nextReleases(live, built, now);
  const second = join(out, "2-new-page");
  const first = join(out, "1-new-files");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(build, second, { recursive: true });
  const earlier = [...new Set(releases.slice(1).flatMap((release) => release.files))].filter((file) => !built.includes(file));
  for (let i = 0; i < earlier.length; i += 12) {
    await Promise.all(earlier.slice(i, i + 12).map(async (file) => writeFileSync(join(second, "assets", file), await read(file))));
  }
  writeFileSync(join(second, LIST), JSON.stringify(releases));
  cpSync(second, first, { recursive: true });
  writeFileSync(join(first, "index.html"), page);
  // Until step 2 the live page is still the old one, so the list says so. A
  // release that stops here can be run again.
  writeFileSync(join(first, LIST), JSON.stringify(releases.slice(1)));
  return { first, second, releases };
}

// Read the body of every answer: one left unread keeps its connection open and
// the script running after it has finished.
async function get(url: string): Promise<Response> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main(args: string[]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const build = join(root, "dist");
  const config = readFileSync(join(root, "wrangler.jsonc"), "utf8");
  const host = /"pattern":\s*"([^"]+)"/.exec(config)?.[1];
  if (!host) throw new Error("wrangler.jsonc names no live address");
  const site = `https://${host}`;
  if (!existsSync(join(build, "index.html"))) throw new Error("There is no build in dist. Run the build first.");
  // Not made by the build itself, because its models are downloaded.
  if (!existsSync(join(build, "receipt-reader", "reader.js"))) throw new Error("This build has no receipt reader. Run build:reader, then the build again.");
  const page = readFileSync(join(build, "index.html"), "utf8");
  // The app only reaches its data when it was built with these addresses.
  if (!/Content-Security-Policy" content="connect-src 'self' https:/.test(page)) {
    throw new Error("This build does not name its Neon addresses. Build it with the VITE_ settings in infra/cloudflare/README.md.");
  }

  const livePage = await (await get(`${site}/`)).text();
  const at = args.indexOf("--previous");
  let live: Release[];
  if (at >= 0) {
    const previous = args[at + 1];
    if (!previous || readFileSync(join(previous, "index.html"), "utf8") !== livePage) {
      throw new Error("--previous must be the build that is live now; its page differs from the live one.");
    }
    live = [{ at: new Date().toISOString(), files: assetNames(previous) }];
  } else {
    live = parseReleases(await (await get(`${site}/${LIST}`)).text());
  }

  const { first, second, releases } = await prepare({
    build, out: join(root, ".release"), live, page: livePage, now: new Date(),
    read: async (file) => new Uint8Array(await (await get(`${site}/assets/${file}`)).arrayBuffer()),
  });
  console.log(`${releases[0].files.length} new files, ${releases.length - 1} earlier release(s) kept.`);
  if (args.includes("--prepare")) return console.log(`Prepared, nothing sent:\n  ${first}\n  ${second}`);

  const deploy = (directory: string) => {
    const [command, ...rest] = (process.env.WRANGLER ?? "npx wrangler").split(" ");
    const { status } = spawnSync(command, [...rest, "deploy", "--assets", directory], { cwd: root, stdio: "inherit" });
    if (status !== 0) throw new Error("wrangler deploy failed");
  };
  const settle = async (check: () => Promise<void>) => {
    console.log(`Waiting ${SETTLE_MS / 1000} seconds for it to be everywhere.`);
    await wait(SETTLE_MS);
    await check();
  };

  console.log("Step 1 of 2: the new files, with today's page.");
  deploy(first);
  await settle(async () => { for (const file of releases[0].files) await (await get(`${site}/assets/${file}`)).arrayBuffer(); });
  console.log("Step 2 of 2: the new page.");
  deploy(second);
  await settle(async () => {
    if (await (await get(`${site}/`)).text() !== page) throw new Error("The live page is not the new one yet. Check the site.");
  });
  console.log(`Live on ${site}. To go back, roll back to the version step 1 made: it has the old page and every file.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error: Error) => { console.error(error.message); process.exitCode = 1; });
}
