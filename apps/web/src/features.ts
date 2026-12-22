/**
 * Parts of the app that are switched off for now. Their screens, data and
 * database functions stay as they are; navigation, search, Home and the Hub
 * leave them out while they are off (Edem, 21 Dec 2026: Funds is being
 * reworked separately, and Templates waits with it).
 */
export const FEATURES: { funds: boolean; templates: boolean } = {
  funds: false,
  templates: false,
};

/** False for a screen that belongs to a part switched off above. */
export function screenOn(screen: string): boolean {
  if (screen === "funds") return FEATURES.funds;
  if (screen === "templates") return FEATURES.templates;
  return true;
}

/** Notices that only make sense with Funds on: a chase for a pledge, or a pledge changed or cancelled. */
export function noticeOn(kind: string): boolean {
  return FEATURES.funds || !(kind === "chase" || kind === "pledge-changed" || kind === "pledge-cancelled");
}
