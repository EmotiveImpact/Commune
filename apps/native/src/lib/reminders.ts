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

/** Takes an account's reminders off the phone when it is deleted, waiting or already shown. One set before they were marked could be anyone's, so it goes too. */
export async function forgetReminders(account: string): Promise<void> {
  if (Platform.OS === "web") return;
  const theirs = ({ content }: Notifications.NotificationRequest) => !content.data?.account || content.data.account === account;
  const [waiting, shown] = await Promise.all([Notifications.getAllScheduledNotificationsAsync(), Notifications.getPresentedNotificationsAsync().catch(() => [])]);
  await Promise.allSettled([
    ...waiting.filter(theirs).map(({ identifier }) => Notifications.cancelScheduledNotificationAsync(identifier)),
    ...shown.map(({ request }) => request).filter(theirs).map(({ identifier }) => Notifications.dismissNotificationAsync(identifier)),
  ]);
}
