import { Platform } from "react-native";
import * as Notifications from "expo-notifications";

/**
 * A reminder for yourself, kept on this phone as a local notification. It
 * reaches no one else and nothing is stored in Commune.
 */
let ready = false;

export async function remindMe(at: Date, title: string, body: string, account: string): Promise<"set" | "denied" | "web"> {
  // The web preview has no notifications; it behaves as if the reminder was set.
  if (Platform.OS === "web") return "web";
  if (!ready) {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
    });
    ready = true;
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted") ({ status } = await Notifications.requestPermissionsAsync());
  if (status !== "granted") return "denied";
  await Notifications.scheduleNotificationAsync({
    // Whose it is, so it can go with their account.
    content: { title, body, data: { account } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at },
  });
  return "set";
}

/** Cancels an account's reminders when it is deleted. One set before they were marked could be anyone's, so it goes too. */
export async function forgetReminders(account: string): Promise<void> {
  if (Platform.OS === "web") return;
  const waiting = await Notifications.getAllScheduledNotificationsAsync();
  const theirs = waiting.filter(({ content }) => !content.data?.account || content.data.account === account);
  await Promise.allSettled(theirs.map(({ identifier }) => Notifications.cancelScheduledNotificationAsync(identifier)));
}
