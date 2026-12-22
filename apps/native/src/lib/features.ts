/**
 * Parts of the app that are switched off for now. Their screens and data stay
 * in place; nothing links to them while they are off (Edem, 21 Dec 2026:
 * Funds is being reworked separately, Templates waits until then too).
 */
export const FEATURES = {
  funds: false,
  templates: false,
} as const;
