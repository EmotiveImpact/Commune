import { useEffect } from "react";
import { Platform, View } from "react-native";
import { useRouter } from "expo-router";
import * as Notifications from "expo-notifications";
import { ALERT_WORDS, alertTarget, type AlertKind } from "../lib/phoneAlerts";
import { ALERTS_BUILT } from "../lib/reminders";
import { landlordOpened, useOperator } from "../operator";
import { useKeepPhone, usePhoneAlerts } from "../phoneAlerts";
import { usePrefs } from "../prefs";
import { useApp } from "../state";
import { Button, Panel, T, TextLink } from "./kit";
import { useToast } from "./toast";

/** Sets this phone up for alerts, and opens the right page when one is tapped. */
export function PhoneAlerts() {
  useKeepPhone();
  return Platform.OS === "web" || !ALERTS_BUILT ? null : <Arrivals />;
}

function Arrivals() {
  const router = useRouter();
  const { status, user, communes, setCurrent, refresh } = useApp();
  const { load } = useOperator();
  const response = Notifications.useLastNotificationResponse();
  const data = response?.notification.request.content.data;
  const open = alertTarget(data);
  const page = open?.page;
  const communeId = open?.communeId;
  useEffect(() => {
    // A tap can start the app, so wait until the account is up.
    if (!page || status !== "ready" || !user) return;
    Notifications.clearLastNotificationResponse();
    if (page === "/your-home") {
      if (communeId && communes.some((commune) => commune.id === communeId)) setCurrent(communeId);
      void refresh();
    } else { landlordOpened(user.id); void load(); }
    router.navigate(page);
  }, [page, communeId, status, user, communes, setCurrent, refresh, load, router]);
  // One that arrives while Commune is open brings what it is about up to date.
  useEffect(() => {
    const heard = Notifications.addNotificationReceivedListener((notification) => {
      const about = alertTarget(notification.request.content.data);
      if (about) void (about.page === "/your-home" ? refresh() : load());
    });
    return () => heard.remove();
  }, [refresh, load]);
  return null;
}

/** Offers alerts once, on the page they are about. Gone for good after either answer. */
export function AlertsOffer({ kind }: { kind: AlertKind }) {
  const { alertsOffered, setAlertsOffered, setAlert, loaded } = usePrefs();
  const { available, has, allowed, ask } = usePhoneAlerts();
  const toast = useToast();
  if (!loaded || !available || !has[kind] || allowed !== "not-asked" || alertsOffered) return null;
  const { title, detail } = ALERT_WORDS[kind];
  return <Panel pad style={{ gap: 14 }}>
    <View style={{ gap: 4 }}><T kind="strong">{title}</T><T kind="label" muted>{detail}</T></View>
    <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 16 }}>
      <TextLink label="Not now" onPress={setAlertsOffered} />
      <Button size="sm" variant="secondary" label="Turn on" accessibilityLabel={`Turn on alerts. ${title}`} onPress={async () => {
        const yes = await ask();
        setAlertsOffered();
        if (yes) { setAlert(kind, true); toast("Alerts are on for this phone."); }
      }} />
    </View>
  </Panel>;
}
