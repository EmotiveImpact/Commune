import { actionRow, button, emailPage, firstName, footerLink, heading, html as escapeHtml, paragraph, personRow, safe } from "./layout.ts";

type ReminderEmailInput = {
  kind: "nudge" | "chase";
  senderName: string;
  communeName: string;
  label: string;
  amount: string;
  appUrl: string;
  /** A signed one-click link that turns reminder emails off, when configured. */
  unsubscribeUrl?: string;
};

export function renderReminderEmail(input: ReminderEmailInput) {
  // Names and labels come from members. On one line they cannot manufacture
  // extra paragraphs or headers in the plain-text message.
  const sender = safe(input.senderName);
  const commune = safe(input.communeName);
  const label = safe(input.label);
  const amount = safe(input.amount);
  const action = input.kind === "nudge" ? "expense share" : "fund pledge";
  const url = new URL(input.appUrl);
  if (url.protocol !== "https:") throw new Error("Email app URL must use HTTPS");
  const appUrl = url.origin;
  const settingsUrl = `${appUrl}/settings`;
  const unsubscribeUrl = input.unsubscribeUrl ? new URL(input.unsubscribeUrl) : null;
  if (unsubscribeUrl && unsubscribeUrl.protocol !== "https:") throw new Error("Email unsubscribe URL must use HTTPS");
  const summary = `${sender} reminded you about your ${amount} ${action} for ${label} in ${commune}.`;
  const subject = `A Commune ${input.kind} from ${sender}`.slice(0, 180);
  const text = `${summary}\n\nOpen Commune: ${appUrl}\n\nYou can turn reminder emails off in Commune settings: ${settingsUrl}`
    + (unsubscribeUrl ? `\nOr turn them off now: ${unsubscribeUrl.href}` : "");
  const html = emailPage({
    title: subject,
    preview: summary,
    card: personRow(sender, `${escapeHtml(firstName(sender))} sent you a reminder`, escapeHtml(commune))
      + heading(escapeHtml(amount))
      + paragraph(`Your ${input.kind === "nudge" ? "share of" : "pledge to"} ${escapeHtml(label)}.`)
      + actionRow("", button(appUrl, "Open Commune")),
    footer: `You can turn reminder emails off in ${footerLink(settingsUrl, "Commune settings")}`
      + `${unsubscribeUrl ? ` or ${footerLink(unsubscribeUrl.href, "turn them off now")}` : ""}.`,
  });
  return { subject, text, html };
}
