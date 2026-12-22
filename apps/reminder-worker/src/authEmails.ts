import { actionRow, button, codeBox, emailPage, heading, paragraph, smallNote } from "./layout.ts";

// The emails that prove an address or let someone back in: the code typed
// into Commune, and links such as the one that sets a new password. They
// carry nothing a person wrote, only the code or link Neon Auth made.

export type CodePurpose = "sign-up" | "sign-in" | "new-password" | "unknown";
export type LinkPurpose = "sign-in" | "email-verification" | "forget-password";

const CODE_USE: Record<CodePurpose, string> = {
  "sign-up": "Type it into Commune to sign up.",
  "sign-in": "Type it into Commune to sign in.",
  "new-password": "Type it into Commune to choose a new password.",
  unknown: "Type it into Commune to carry on.",
};

const LINKS: Record<LinkPurpose, { title: string; why: string; action: string; ignore: string }> = {
  "forget-password": {
    title: "Choose a new password",
    why: "You asked to change the password on your Commune account.",
    action: "New password",
    ignore: "Didn’t ask for this? You can ignore this email and your password stays the same.",
  },
  // Commune uses codes for these two today. They are here because Neon Auth
  // stops sending its own once this worker takes over, so switching either on
  // in its settings must not leave people waiting for nothing.
  "sign-in": {
    title: "Sign in to Commune",
    why: "Here’s the link you asked for.",
    action: "Sign in",
    ignore: "Didn’t ask for this? You can ignore this email.",
  },
  "email-verification": {
    title: "Confirm your email",
    why: "One tap and your Commune account is ready.",
    action: "Confirm email",
    ignore: "Didn’t sign up? You can ignore this email.",
  },
};

/** "5 minutes", "1 hour"; null when there is no useful length to state. */
export function lasts(milliseconds: number): string | null {
  const minutes = Math.round(milliseconds / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return null;
  const [count, unit] = minutes % 60 === 0 ? [minutes / 60, "hour"] : [minutes, "minute"];
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

export function renderCodeEmail(input: { code: string; purpose: CodePurpose; validForMs: number }) {
  if (!/^[0-9]{4,10}$/.test(input.code)) throw new Error("Unexpected code");
  const use = CODE_USE[input.purpose];
  const length = lasts(input.validForMs);
  const works = length ? `Works for ${length}, once.` : "Works once.";
  const care = "Never share this code. Commune will never ask you for it. Didn’t ask for a code? You can ignore this email.";
  // The code leads the subject so it can be read from the notification.
  const subject = `${input.code} is your Commune code`;
  return {
    subject,
    text: `Here’s your code: ${input.code}\n\n${use}\n\n${works}\n\n${care}`,
    html: emailPage({
      title: subject,
      preview: `Here’s your code. ${use}`,
      card: heading("Here’s your code") + paragraph(use) + codeBox(input.code) + smallNote(works),
      footer: care,
    }),
  };
}

export function renderLinkEmail(input: { url: string; purpose: LinkPurpose; validForMs: number }) {
  const url = new URL(input.url);
  if (url.protocol !== "https:") throw new Error("Email link must use HTTPS");
  const { title, why, action, ignore } = LINKS[input.purpose];
  const length = lasts(input.validForMs);
  const works = length ? `Works for ${length}` : "Works once";
  return {
    subject: title,
    text: `${why}\n\n${action}: ${url.href}\n\n${works}.\n\n${ignore}`,
    html: emailPage({
      title,
      preview: why,
      card: heading(title) + paragraph(why) + actionRow(works, button(url.href, action)),
      footer: ignore,
    }),
  };
}
