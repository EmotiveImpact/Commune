import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { useRouter } from "expo-router";
import * as Notifications from "expo-notifications";
import { offerFor, useBilling } from "../billing";
import { planReminder } from "../lib/planReminder";
import { keepPlanReminder } from "../lib/reminders";
import { useApp } from "../state";

/**
 * Keeps this phone's notification about the end of the free week right: set
 * when the week starts, taken away when it is cancelled, paid for or signed
 * out of. Only with a real store, once it has given the plan and its price.
 * Tapping the notification opens Your plan.
 */
export function PlanReminder() {
  const { loaded, state, offers } = useBilling();
  const inTrial = useRef<boolean | null>(null);
  useEffect(() => {
    if (!loaded) return;
    const reminder = planReminder(state, state.plan ? offerFor(offers, state.plan).price : "", new Date());
    // Ask to send notifications only as a free week starts, never on opening the app.
    const started = inTrial.current === false && state.status === "trial";
    inTrial.current = state.status === "trial";
    keepPlanReminder(reminder, started).catch((error) => console.warn("Plan reminder not set", error));
  }, [loaded, state, offers]);
  return Platform.OS === "web" ? null : <PlanReminderTap />;
}

function PlanReminderTap() {
  const router = useRouter();
  const { status } = useApp();
  const response = Notifications.useLastNotificationResponse();
  const open = response?.notification.request.content.data?.open;
  useEffect(() => {
    // A tap can start the app, so wait until the account is up.
    if (open !== "/plan" || status !== "ready") return;
    Notifications.clearLastNotificationResponse();
    router.push("/plan");
  }, [open, status, router]);
  return null;
}
