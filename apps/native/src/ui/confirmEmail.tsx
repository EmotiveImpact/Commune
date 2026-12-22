import { useCallback } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { MailCheck } from "lucide-react-native";
import { emailToConfirm } from "../lib/account";
import { useApp } from "../state";
import { Button, Panel, Row, T } from "./kit";
import { Still } from "./motion";
import { useTheme } from "./theme";

/** Home's reminder, there until the email is confirmed. */
export function ConfirmEmailCard() {
  const { c } = useTheme();
  const router = useRouter();
  const { user } = useApp();
  if (!emailToConfirm(user)) return null;
  return <Still index={0}><Panel>
    <Row first left={<View style={{ width: 42, height: 42, borderRadius: 12, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}><MailCheck size={19} color={c.ink} /></View>}
      title="Confirm your email" meta={<T kind="label" muted>Check your inbox</T>}
      right={<Button size="sm" variant="secondary" label="Open" accessibilityLabel="Confirm your email" onPress={() => router.push("/confirm-email")} />} />
  </Panel></Still>;
}

/**
 * Asked before anything is paid for: true when they can go ahead. Someone
 * whose email isn't confirmed is taken to confirm it instead. The free week
 * doesn't ask, because the number already gives one week to one person.
 */
export function useEmailBeforePaying(): () => boolean {
  const router = useRouter();
  const { user } = useApp();
  return useCallback(() => {
    if (!emailToConfirm(user)) return true;
    router.push({ pathname: "/confirm-email", params: { why: "plan" } });
    return false;
  }, [user, router]);
}
