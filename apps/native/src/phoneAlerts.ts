import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useIsLandlord } from "./homes";
import { wantedAlerts, type AlertKind, type Alerts } from "./lib/phoneAlerts";
import { ALERTS_BUILT, alertsAllowed, askForAlerts, keepPhone } from "./lib/reminders";
import { usePrefs } from "./prefs";
import { useApp } from "./state";

/*
 * Alerts on this phone (src/lib/phoneAlerts.ts says for what). Only someone
 * with a landlord, or who is one, is ever offered them, and nobody else's
 * phone is registered.
 */

type Allowed = "yes" | "no" | "not-asked";
let allowed: Allowed | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const read = () => allowed;
function setAllowed(next: Allowed) { if (next !== allowed) { allowed = next; for (const listener of [...listeners]) listener(); } }

/** What can ever reach this person, whether the phone allows it, and a way to ask. */
export function usePhoneAlerts() {
  const { backend, communes, status } = useApp();
  const { landlord } = useIsLandlord();
  const now = useSyncExternalStore(subscribe, read, read);
  // The sample account shows how it looks, and only remembers the answer.
  const sample = backend.mode === "demo";
  const has: Alerts = { home: communes.some((commune) => !!commune.landlord), landlord: landlord === true };
  const ask = useCallback(async () => {
    const yes = sample || await askForAlerts();
    setAllowed(yes ? "yes" : "no");
    return yes;
  }, [sample]);
  return { available: status === "ready" && (sample || ALERTS_BUILT), has, known: landlord !== null, allowed: now ?? (sample ? "not-asked" as const : null), ask };
}

/** Keeps the server's idea of this phone right: set up, changed or taken away. Mounted once. */
export function useKeepPhone(): void {
  const { backend, user, status } = useApp();
  const { alerts, loaded } = usePrefs();
  const { has, known } = usePhoneAlerts();
  const now = useSyncExternalStore(subscribe, read, read);
  const [opened, setOpened] = useState(0);
  const real = ALERTS_BUILT && backend.mode === "server";
  // Turned on or off in the phone's own settings while Commune was away.
  useEffect(() => {
    if (!real) return;
    const look = () => { void alertsAllowed().then(setAllowed, () => undefined); };
    look();
    const watch = AppState.addEventListener("change", (state) => { if (state === "active") { look(); setOpened((count) => count + 1); } });
    return () => watch.remove();
  }, [real]);
  const kinds = wantedAlerts(alerts, has).join(",");
  const person = user?.id;
  useEffect(() => {
    if (!real || !loaded || status !== "ready" || !person || !known || now === null || now === "not-asked") return;
    const set = now === "yes" ? kinds.split(",").filter(Boolean) as AlertKind[] : [];
    keepPhone(backend, set).catch((error) => console.warn("Alerts could not be set up on this phone", error));
  }, [real, loaded, status, person, known, now, kinds, backend, opened]);
}
