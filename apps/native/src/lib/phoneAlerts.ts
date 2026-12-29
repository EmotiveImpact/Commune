/**
 * Alerts that reach a phone while Commune is closed, for what passes between
 * a landlord and a home (migration 0060). The rules only; asking the phone
 * itself is in src/lib/reminders.ts.
 */

/** 'home' as someone who lives in one, 'landlord' as one of the landlord's team. */
export type AlertKind = "home" | "landlord";
export type Alerts = Record<AlertKind, boolean>;

/** What a phone is set up to hear about: what its owner wants, of what can ever reach them. */
export function wantedAlerts(wants: Alerts, has: Alerts): AlertKind[] {
  return (["home", "landlord"] as const).filter((kind) => wants[kind] && has[kind]);
}

export const ALERT_WORDS: Record<AlertKind, { title: string; detail: string }> = {
  home: { title: "Hear from your landlord", detail: "Get an alert on this phone for a notice, a visit or an answer to a repair." },
  landlord: { title: "Hear about urgent repairs", detail: "Get an alert on this phone when a home sends one, or answers a visit." },
};

const PAGES = ["/your-home", "/landlord/repairs", "/landlord/visits"] as const;
export type AlertPage = (typeof PAGES)[number];

/** The page a tapped alert opens, and the commune it is about. Null for any other notification. */
export function alertTarget(data: Record<string, unknown> | null | undefined): { page: AlertPage; communeId: string | null } | null {
  const page = PAGES.find((item) => item === data?.open);
  return page ? { page, communeId: typeof data?.communeId === "string" ? data.communeId : null } : null;
}
