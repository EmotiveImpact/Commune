// Turns the sample build (pnpm run build:sample) into one HTML file that opens
// anywhere, with nothing else beside it: node scripts/one-file.mjs <where to put it>
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const from = new URL("../dist-sample/", import.meta.url), files = readdirSync(new URL("assets/", from));
const read = (end) => readFileSync(new URL(`assets/${files.find((name) => name.endsWith(end))}`, from), "utf8");
// "</script" inside a string would end the script early.
const code = read(".js").replaceAll("</script", "<\\/script").replaceAll("<!--", "<\\!--");
const icon = Buffer.from(readFileSync(new URL("favicon.svg", from))).toString("base64");
const page = readFileSync(new URL("index.html", from), "utf8")
  .replace(/<script type="module"[^>]*><\/script>\s*/, "").replace(/<link rel="stylesheet"[^>]*>\s*/, "")
  .replace(/href="\/favicon\.svg"/, () => `href="data:image/svg+xml;base64,${icon}"`)
  .replace("</head>", () => `<style>${read(".css")}</style></head>`).replace("</body>", () => `<script type="module">${code}</script></body>`);
const to = process.argv[2];
if (!to) throw new Error("Say where to put the file");
writeFileSync(to, page);
console.log(`${to}, ${(page.length / 1e6).toFixed(1)} MB`);
