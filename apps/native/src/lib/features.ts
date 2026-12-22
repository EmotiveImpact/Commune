/**
 * Parts of the app that are switched off for now. Their screens and data stay
 * in place; nothing links to them while they are off (Edem, 21 Dec 2026:
 * Funds is being reworked separately, Templates waits until then too).
 */
export const FEATURES = {
  funds: false,
  templates: false,
  /**
   * Confirming a number, and signing in, by sending Commune one WhatsApp
   * message (Edem, 22 Dec 2026: everyone confirms a number at sign-up). The
   * demo build walks through it with nothing sent. A real server offers it
   * only once Commune has a WhatsApp business number and the webhook that
   * reads the messages, which need Edem's yes.
   */
  whatsappSignIn: true,
} as const;
