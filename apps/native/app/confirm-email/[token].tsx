import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Check, MailX } from "lucide-react-native";
import { emailToConfirm } from "../../src/lib/account";
import type { EmailConfirmed } from "../../src/lib/backend";
import { failure, useApp } from "../../src/state";
import { Button, T } from "../../src/ui/kit";
import { Rise, haptic } from "../../src/ui/motion";
import { useTheme } from "../../src/ui/theme";

/**
 * Where the button in the "Confirm your email" message lands. It works signed
 * in or out: the link itself is the proof. Opened by
 * commune://confirm-email/<token> or https://app.ourcommune.io/confirm-email/<token>.
 */
export default function EmailButton() {
  const { c } = useTheme();
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { token } = useLocalSearchParams<{ token: string }>();
  const { backend, user, refresh } = useApp();
  const [result, setResult] = useState<EmailConfirmed | null>(null);
  const [problem, setProblem] = useState("");

  const confirm = useCallback(async () => {
    setResult(null); setProblem("");
    try {
      if (!backend.confirmEmail) throw new Error("Confirming an email isn’t available in this build.");
      const done = await backend.confirmEmail(token);
      if (done.status === "confirmed") { haptic.success(); await refresh(); }
      setResult(done);
    } catch (cause) { setProblem(failure(cause, "Commune couldn’t confirm your email. Try again.")); }
  }, [backend, token, refresh]);
  useEffect(() => { void confirm(); }, [confirm]);

  const ok = result?.status === "confirmed";
  // Back to where they were, such as choosing a plan. Home if the link opened the app.
  const back = router.canGoBack();
  const leave = () => {
    const under = navigation.getState()?.routes.slice(0, -1) ?? [];
    // Once confirmed, the sheet that sent them to their inbox has nothing left to say.
    const past = ok && under[under.length - 1]?.name === "confirm-email/index" ? 2 : 1;
    if (router.canGoBack() && under.length >= past) router.dismiss(past); else router.replace("/");
  };
  const again = () => {
    if (router.canGoBack()) { router.dismissTo("/confirm-email"); return; }
    router.replace("/"); setTimeout(() => router.push("/confirm-email"), 30);
  };
  const waiting = !!emailToConfirm(user);
  const title = ok ? "Email confirmed" : result?.status === "taken" ? "This email has another account" : result ? "This button has run out" : "That didn’t work";
  const body = ok ? "Use it to sign in, and for reminders."
    : result?.status === "taken" ? "Sign in there, or use a different one here."
    : result ? "They last a day, and only the newest works." : problem;

  return <View style={{ flex: 1, backgroundColor: c.canvas, paddingTop: insets.top, paddingBottom: insets.bottom + 16, paddingHorizontal: 16 }}>
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 }}>
      {!result && !problem ? <ActivityIndicator color={c.action} accessibilityLabel="Confirming your email" /> : <>
        <Rise index={0} style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: ok ? c.action : c.recessed, alignItems: "center", justifyContent: "center" }}>
          {ok ? <Check size={40} strokeWidth={3} color={c.onAction} /> : <MailX size={34} color={c.ink} />}
        </Rise>
        <Rise index={1} style={{ marginTop: 24, gap: 8, alignItems: "center" }}>
          <T kind="title" accessibilityRole="header" style={{ textAlign: "center" }}>{title}</T>
          {result && "email" in result ? <T kind="strong" style={{ textAlign: "center" }}>{result.email}</T> : null}
          <T kind="body" muted style={{ textAlign: "center" }}>{body}</T>
        </Rise>
      </>}
    </View>
    {!result && !problem ? null : <Rise index={2} style={{ gap: 8 }}>
      {problem ? <Button size="lg" block label="Try again" onPress={() => void confirm()} />
        : !ok && waiting ? <Button size="lg" block label={result?.status === "taken" ? "Use a different email" : "Send a new one"} onPress={again} />
        : null}
      <Button size="lg" block variant={ok || (!problem && !waiting) ? "primary" : "secondary"} label={ok ? "Done" : back ? "Go back" : "Go to Home"} onPress={leave} />
    </Rise>}
  </View>;
}
