import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import type { Backend } from "./backend";
import type { AlertKind } from "./phoneAlerts";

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

/**
 * Whether this build can receive alerts from Commune, as well as setting its
 * own. It needs Apple's Push capability, so it is off until a build says so
 * (plugins/no-push.js reads the same setting).
 */
export const ALERTS_BUILT = Platform.OS !== "web" && process.env.EXPO_PUBLIC_PUSH === "1";
const PHONE = "commune.phone-address";

export async function alertsAllowed(): Promise<"yes" | "no" | "not-asked"> {
  const { status } = await Notifications.getPermissionsAsync();
  return status === "granted" ? "yes" : status === "undetermined" ? "not-asked" : "no";
}
export async function askForAlerts(): Promise<boolean> {
  return (await Notifications.requestPermissionsAsync()).status === "granted";
}

/** This phone's address for alerts, kept so that signing out can take it away again. */
async function phoneAddress(): Promise<string> {
  showWhileOpen();
  if (Platform.OS === "android") await Notifications.setNotificationChannelAsync("landlord", { name: "Homes and repairs", importance: Notifications.AndroidImportance.HIGH });
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId: Constants.expoConfig?.extra?.eas?.projectId as string | undefined });
  await AsyncStorage.setItem(PHONE, data);
  return data;
}

/** Tells Commune where to send this person's alerts, and which kinds. With none, it takes the phone away. */
export async function keepPhone(backend: Backend, kinds: AlertKind[]): Promise<void> {
  if (!kinds.length) { await forgetPhone(backend); return; }
  await backend.operators.run("keep_phone", { p_token: await phoneAddress(), p_platform: Platform.OS, p_kinds: kinds });
}

/** Takes this phone off the account: on signing out of it, or with every kind turned off. */
export async function forgetPhone(backend: Backend): Promise<void> {
  if (!ALERTS_BUILT || backend.mode !== "server") return;
  const token = await AsyncStorage.getItem(PHONE);
  if (!token) return;
  await backend.operators.run("forget_phone", { p_token: token });
  await AsyncStorage.removeItem(PHONE);
}
