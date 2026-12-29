import { useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { Stack, useRouter } from "expo-router";
import { useFonts } from "expo-font";
import { DMSans_400Regular, DMSans_500Medium, DMSans_600SemiBold, DMSans_700Bold } from "@expo-google-fonts/dm-sans";
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from "@expo-google-fonts/inter";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { PrefsProvider } from "../src/prefs";
import { ReceiptsProvider } from "../src/receipts";
import { OpeningProvider } from "../src/opening/store";
import { AppProvider, useApp } from "../src/state";
import { BillingProvider } from "../src/billing";
import { ConfirmProvider } from "../src/ui/confirm";
import { PhoneAlerts } from "../src/ui/phoneAlerts";
import { PlanReminder } from "../src/ui/planReminder";
import { HeroFlight } from "../src/ui/hero";
import { ToastProvider } from "../src/ui/toast";
import { LockGate } from "../src/ui/lock";
import { PushedBar } from "../src/ui/chrome";
import { SHEET_SCREEN } from "../src/ui/sheet";
import { useTheme } from "../src/ui/theme";
import { setFaceState } from "../src/ui/faces";
import { usePrefs } from "../src/prefs";
import { settleWorld, worldOf } from "../src/lib/thisPhone";
import { useToast } from "../src/ui/toast";

/**
 * After a pay link opens another app, coming back asks whether the money
 * went. It asks only once the app was actually left, so a link that failed
 * to open asks nothing.
 */
function PayReturn() {
  const router = useRouter();
  const { payingAway, clearPayingAway } = useApp();
  const left = useRef(false);
  const latest = useRef({ router, clearPayingAway });
  latest.current = { router, clearPayingAway };
  useEffect(() => {
    if (!payingAway) return;
    left.current = false;
    const back = () => {
      if (!left.current) return;
      left.current = false;
      latest.current.clearPayingAway();
      latest.current.router.push({ pathname: "/paid/[shareId]", params: { shareId: payingAway.shareId, provider: payingAway.provider } });
    };
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") back(); else left.current = true;
    });
    if (Platform.OS !== "web" || typeof window === "undefined") return () => app.remove();
    const away = () => { if (document.visibilityState === "hidden") left.current = true; else back(); };
    const blur = () => { left.current = true; };
    window.addEventListener("blur", blur);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", away);
    return () => {
      app.remove();
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", away);
    };
  }, [payingAway]);
  return null;
}

/** Says so when a record saved with no signal was turned down once it was sent, so nobody thinks it is on the books. */
function RefusedNote() {
  const { refused, clearRefused } = useApp();
  const toast = useToast();
  useEffect(() => {
    if (!refused.length) return;
    const [first] = refused;
    toast(refused.length > 1 ? `${refused.length} records you saved offline weren’t added. ${first.reason}`
      : `${first.label ? `“${first.label}”` : "A record you saved offline"} wasn’t added. ${first.reason}`);
    clearRefused();
  }, [refused, clearRefused, toast]);
  return null;
}

/** Tells avatars and cover photos whose account this is and which photos were chosen on this phone. */
function useFaceState() {
  const { backend, user, snapshots } = useApp();
  const { photoUri, covers } = usePrefs();
  // The sample account is Maya's: its people are the cast from the opening stories.
  const sample = backend.mode === "demo" && snapshots.some((snapshot) => snapshot.commune.id.startsWith("demo-"));
  const account = user ? snapshots.flatMap((snapshot) => snapshot.members).find((member) => member.userId === user.id)?.name : undefined;
  const names = [account, user?.name].filter((name): name is string => !!name).join("|");
  useEffect(() => {
    setFaceState({ sample, ownNames: names ? names.split("|") : [], ownPhoto: photoUri, covers });
  }, [sample, names, photoUri, covers]);
}

function Screens() {
  const { c } = useTheme();
  useFaceState();
  // Inner screens slide in from the right and swipe back from anywhere on
  // the screen, under a top bar the same height as the tabs' one.
  const pushed = {
    headerShown: true,
    header: ({ navigation, options, back }: { navigation: { goBack(): void }; options: { title?: string; headerRight?: (props: { canGoBack: boolean }) => React.ReactNode }; back?: unknown }) =>
      <PushedBar title={options.title ?? ""} onBack={back ? () => navigation.goBack() : undefined} right={options.headerRight?.({ canGoBack: !!back })} />,
    animation: "slide_from_right" as const,
    gestureEnabled: true,
    fullScreenGestureEnabled: true,
    contentStyle: { backgroundColor: c.canvas },
  };
  return <>
    <StatusBar style="light" />
    <PayReturn />
    <PlanReminder />
    <PhoneAlerts />
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.canvas } }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="sign-in" />
      <Stack.Screen name="opening" options={{ headerShown: false, animation: "fade", gestureEnabled: false }} />
      <Stack.Screen name="join/[token]" options={{ headerShown: false, animation: "fade" }} />
      <Stack.Screen name="confirm-email/index" options={SHEET_SCREEN} />
      <Stack.Screen name="confirm-email/[token]" options={{ headerShown: false, animation: "fade" }} />
      <Stack.Screen name="join-code/index" options={{ headerShown: false }} />
      <Stack.Screen name="join-code/[token]" options={{ headerShown: false, animation: "fade" }} />
      <Stack.Screen name="j/[token]" options={{ headerShown: false, animation: "none" }} />
      <Stack.Screen name="expense/[id]" options={{ ...pushed, title: "Bill" }} />
      <Stack.Screen name="notifications" options={{ ...pushed, title: "Notifications" }} />
      <Stack.Screen name="account" options={{ ...pushed, title: "Settings" }} />
      <Stack.Screen name="delete-account" options={{ ...pushed, title: "Delete account" }} />
      <Stack.Screen name="notification-settings" options={{ ...pushed, title: "Notification settings" }} />
      <Stack.Screen name="help" options={{ ...pushed, title: "Help and feedback" }} />
      <Stack.Screen name="pay-links" options={{ ...pushed, title: "How people pay you" }} />
      <Stack.Screen name="group-chat" options={{ ...pushed, title: "Group chat" }} />
      <Stack.Screen name="plan" options={{ ...pushed, title: "Your plan" }} />
      <Stack.Screen name="tasks" options={{ ...pushed, title: "Chores and tasks" }} />
      <Stack.Screen name="notes" options={{ ...pushed, title: "Notes" }} />
      <Stack.Screen name="members" options={{ ...pushed, title: "Members" }} />
      <Stack.Screen name="recurring" options={{ ...pushed, title: "Recurring" }} />
      <Stack.Screen name="funds" options={{ ...pushed, title: "Funds" }} />
      <Stack.Screen name="templates" options={{ ...pushed, title: "Templates" }} />
      <Stack.Screen name="commune-settings" options={{ ...pushed, title: "Commune settings" }} />
      <Stack.Screen name="your-home" options={{ ...pushed, title: "Your home" }} />
      <Stack.Screen name="landlord" options={{ headerShown: false, animation: "fade", gestureEnabled: false }} />
      <Stack.Screen name="landlord-page/[what]" options={pushed} />
      <Stack.Screen name="landlord-do/[what]" options={SHEET_SCREEN} />
      <Stack.Screen name="home-report" options={SHEET_SCREEN} />
      <Stack.Screen name="home-repair/[id]" options={SHEET_SCREEN} />
      <Stack.Screen name="home-visit/[id]" options={SHEET_SCREEN} />
      <Stack.Screen name="home-words/[id]" options={SHEET_SCREEN} />
      <Stack.Screen name="record/[shareId]" options={SHEET_SCREEN} />
      <Stack.Screen name="pay/[shareId]" options={SHEET_SCREEN} />
      <Stack.Screen name="paid/[shareId]" options={SHEET_SCREEN} />
      <Stack.Screen name="add-expense" options={SHEET_SCREEN} />
      <Stack.Screen name="edit-expense/[id]" options={SHEET_SCREEN} />
      <Stack.Screen name="confirm/[reportId]" options={SHEET_SCREEN} />
      <Stack.Screen name="nudge/[expenseId]" options={SHEET_SCREEN} />
      <Stack.Screen name="who-paid/[id]" options={SHEET_SCREEN} />
      <Stack.Screen name="settle-with/[userId]" options={SHEET_SCREEN} />
      <Stack.Screen name="recurring-edit/[id]" options={SHEET_SCREEN} />
      <Stack.Screen name="remind/[key]" options={SHEET_SCREEN} />
      <Stack.Screen name="table/[id]" options={SHEET_SCREEN} />
      <Stack.Screen name="new-commune" options={SHEET_SCREEN} />
      <Stack.Screen name="switch" options={SHEET_SCREEN} />
      <Stack.Screen name="invite" options={SHEET_SCREEN} />
      <Stack.Screen name="add-note" options={SHEET_SCREEN} />
      <Stack.Screen name="add-chore" options={SHEET_SCREEN} />
      <Stack.Screen name="announce" options={SHEET_SCREEN} />
      <Stack.Screen name="appearance" options={SHEET_SCREEN} />
      <Stack.Screen name="edit-profile" options={SHEET_SCREEN} />
      <Stack.Screen name="member/[userId]" options={SHEET_SCREEN} />
      <Stack.Screen name="receipt-photo/[id]" options={{ headerShown: false, presentation: "fullScreenModal", animation: "fade", contentStyle: { backgroundColor: "#000" } }} />
    </Stack>
    <HeroFlight />
    <LockGate><RefusedNote /></LockGate>
  </>;
}

export default function Root() {
  // The design language's faces; the first frame waits for them so text never jumps.
  const [ready, fontError] = useFonts({ CommuneWordmark25: require("../assets/fonts/commune-wordmark-25.ttf"), CommuneWordmark36: require("../assets/fonts/commune-wordmark-36.ttf"), DMSans_400Regular, DMSans_500Medium, DMSans_600SemiBold, DMSans_700Bold, Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  // Nothing reads the phone's storage until it is known to belong to the data this build shows.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    settleWorld(worldOf({ authUrl: process.env.EXPO_PUBLIC_NEON_AUTH_URL, api: process.env.EXPO_PUBLIC_COMMUNE_API }))
      .catch(() => undefined).finally(() => setSettled(true));
  }, []);
  if ((!ready && !fontError) || !settled) return null;
  return <GestureHandlerRootView style={{ flex: 1 }}>
    <PrefsProvider><OpeningProvider><ReceiptsProvider><AppProvider><BillingProvider><ToastProvider><ConfirmProvider><Screens /></ConfirmProvider></ToastProvider></BillingProvider></AppProvider></ReceiptsProvider></OpeningProvider></PrefsProvider>
  </GestureHandlerRootView>;
}
