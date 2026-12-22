import { shareUrl } from "../data/whatsapp";
import { cx } from "./cx";
import { WhatsAppMark } from "./WhatsAppMark";

/**
 * Opens WhatsApp with a message ready for the person to send to whichever
 * chat they choose, usually the house group. Commune sends nothing itself.
 *
 * The default is a small round icon button that sits beside other actions.
 * `link` is a one-line text link for places that explain the choice.
 */
export function WhatsAppShare({ text, label = "Share to WhatsApp", variant = "icon", className }: {
  text: string; label?: string; variant?: "icon" | "link"; className?: string;
}) {
  const href = shareUrl(text);
  if (variant === "link") {
    return <a className={cx("c-wa-link", className)} href={href} target="_blank" rel="noopener noreferrer">
      <WhatsAppMark size={14} />{label}<span className="c-visually-hidden"> (opens WhatsApp)</span>
    </a>;
  }
  return <a className={cx("c-wa-icon", className)} href={href} target="_blank" rel="noopener noreferrer"
    aria-label={`${label} (opens WhatsApp)`} title={label}>
    <WhatsAppMark size={17} />
  </a>;
}
