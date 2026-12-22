// What every Commune email shares: the colours, the face circle, the green
// button and the card on a warm background. Tables and inline styles only, so
// the layout holds in every mail app. The invitation email has its own page
// around these pieces (src/invitations.ts).

export const FONT = "'Helvetica Neue',Helvetica,Arial,sans-serif";
export const INK = "#14243b";
export const MUTED = "#60706b";
export const LINE = "#e8e1d8";
export const GREEN = "#2d6a4f";
const BODY = "#2b3445";
// Face colours, in the order faces appear: sage, sand, mist.
const FACE_COLOURS = [["#d9ebe5", "#1b4332"], ["#f3e3cf", "#7a4a14"], ["#e2e6f0", "#14243b"]] as const;

// Names come from people. Keep each on one line, and drop the marks that
// reorder text on screen, so a reader sees the characters that were checked.
export const safe = (value: string) => value
  .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, "")
  .replace(/[\u0000-\u001f\u007f-\u009f\s]+/gu, " ").trim();
export const html = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

export const firstName = (name: string) => Array.from(safe(name).split(" ")[0] ?? "").slice(0, 24).join("");
const initial = (name: string) => (Array.from(safe(name))[0] ?? "?").toLocaleUpperCase("en-GB");

export function face(name: string, index: number, size: number, ring: boolean) {
  const [bg, fg] = FACE_COLOURS[index % FACE_COLOURS.length];
  return `<span style="display:inline-block;width:${size}px;height:${size}px;border-radius:50%;background:${bg};color:${fg};text-align:center;font:700 ${Math.round(size * 0.42)}px/${size}px ${FONT};${ring ? "border:2px solid #fff;" : ""}vertical-align:middle">${html(initial(name))}</span>`;
}

/** The one green button. The address must already be checked; it is escaped here. */
export const button = (url: string, label: string) =>
  `<a href="${html(url)}" style="display:inline-block;padding:13px 22px;background:${GREEN};color:#ffffff;border-radius:999px;text-decoration:none;font:700 15px ${FONT};white-space:nowrap">${html(label)}</a>`;

// The parts below take HTML, so every value put into them is escaped first.

export const heading = (content: string) =>
  `<h1 class="c-ink" style="margin:0 0 8px;font:700 26px/1.2 ${FONT};letter-spacing:-0.02em;color:${INK}">${content}</h1>`;

export const paragraph = (content: string) =>
  `<p class="c-body" style="margin:0 0 18px;font:15px/1.55 ${FONT};color:${BODY}">${content}</p>`;

/** The last row of the card: a quiet note on the left, the button on the right. */
export const actionRow = (note: string, action: string) =>
  `<table role="presentation" class="c-line" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${LINE}"><tr><td class="c-muted" style="padding-top:18px;font:13px/1.4 ${FONT};color:${MUTED}">${note}</td><td align="right" style="padding-top:18px">${action}</td></tr></table>`;

/** A code to type, large, in a sage box. */
export const codeBox = (code: string) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" class="c-code" style="background:#d9ebe5;border-radius:14px;padding:20px 8px;font:700 38px/1.1 ${FONT};letter-spacing:0.2em;text-indent:0.2em;color:#1b4332">${html(code)}</td></tr></table>`;

export const smallNote = (content: string) =>
  `<p class="c-muted" style="margin:14px 0 0;font:13px/1.4 ${FONT};color:${MUTED}">${content}</p>`;

export const personRow = (name: string, title: string, detail: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td>${face(name, 0, 44, false)}</td><td style="padding-left:12px"><div class="c-ink" style="font:700 15px/1.4 ${FONT};color:${INK}">${title}</div><div class="c-muted" style="font:13px/1.4 ${FONT};color:${MUTED}">${detail}</div></td></tr></table><div style="height:20px"></div>`;

export const footerLink = (url: string, label: string) =>
  `<a href="${html(url)}" class="c-link" style="color:${GREEN};text-decoration:underline">${html(label)}</a>`;

// Mail apps that support it show the dark colours; the rest ignore this.
const DARK = `:root{color-scheme:light dark}@media (prefers-color-scheme:dark){.c-bg{background:#171b24!important}.c-card{background:#202633!important;border-color:#343c4c!important}.c-line{border-color:#343c4c!important}.c-ink{color:#f5f1ea!important}.c-body{color:#dcdfe6!important}.c-muted{color:#b5bdca!important}.c-code{background:#24463a!important;color:#e6f4ee!important}.c-link{color:#9fd3bd!important}}`;

/** The whole page. `preview` is plain text; `card` and `footer` are HTML. */
export function emailPage(input: { title: string; preview: string; card: string; footer: string }) {
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${html(input.title)}</title><style>${DARK}</style></head>
<body class="c-bg" style="margin:0;background:#f5f1ea;color:${INK}"><div style="display:none;max-height:0;overflow:hidden">${html(input.preview)}</div><table role="presentation" class="c-bg" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f1ea"><tr><td align="center" style="padding:28px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px"><tr><td class="c-ink" style="padding:0 8px 16px;font:800 24px ${FONT};letter-spacing:-0.04em;color:${INK}">commune.</td></tr><tr><td>
<table role="presentation" class="c-card" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid ${LINE};border-radius:18px;border-collapse:separate"><tr><td style="padding:26px">
${input.card}
</td></tr></table></td></tr>
<tr><td class="c-muted" style="padding:18px 8px 0;font:12px/1.6 ${FONT};color:${MUTED}">${input.footer}<div style="height:10px"></div>commune. &middot; for people who do life, together.</td></tr>
</table></td></tr></table></body></html>`;
}
