import { Platform } from "react-native";
import * as Notifications from "expo-notifications";

/**
 * A reminder for yourself, kept on this phone as a local notification. It
 * reaches no one else and nothing is stored in Commune.
 */
let ready = false;

/** Lets a notification that goes off while Commune is open show like any other. */
function showWhileOpen() {
  if (ready) return;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
  ready = true;
}

export async function remindMe(at: Date, title: string, body: string): Promise<"set" | "denied" | "web"> {
  // The web preview has no notifications; it behaves as if the reminder was set.
  if (Platform.OS === "web") return "web";
  showWhileOpen();
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted") ({ status } = await Notifications.requestPermissionsAsync());
  if (status !== "granted") return "denied";
  await Notifications.scheduleNotificationAsync({
    content: { title, body },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at },
  });
  return "set";
}

const PLAN = "commune.plan.free-week";

/**
 * Keeps the one notification about the free week's end in step with the plan:
 * set, moved, or taken away with null. It has a fixed name, so there is never
 * a second. `ask` asks to send notifications when the person has not said yet;
 * otherwise nothing is asked and a phone with them off gets the email alone.
 */
export async function keepPlanReminder(reminder: { at: Date; title: string; body: string } | null, ask: boolean): Promise<void> {
  if (Platform.OS === "web") return;
  showWhileOpen();
  if (!reminder) { await Notifications.cancelScheduledNotificationAsync(PLAN); return; }
  let { status } = await Notifications.getPermissionsAsync();
  if (status === "undetermined" && ask) ({ status } = await Notifications.requestPermissionsAsync());
  if (status !== "granted") return;
  await Notifications.scheduleNotificationAsync({
    identifier: PLAN,
    content: { title: reminder.title, body: reminder.body, data: { open: "/plan" } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: reminder.at },
  });
}
