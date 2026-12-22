import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { emailToConfirm, looksLikeEmail } from "../../src/lib/account";
import { useOpening } from "../../src/opening/store";
import { failure, useApp } from "../../src/state";
import { Field, SheetGone, SheetHead } from "../../src/ui/form";
import { Button, ErrorText, FITTED, Panel, Row, T, TextLink, tap } from "../../src/ui/kit";
import { Sheet } from "../../src/ui/sheet";
import { Text } from "../../src/ui/text";
import { useTheme } from "../../src/ui/theme";
import { useToast } from "../../src/ui/toast";

/** Seconds before the email can be sent again. */
const WAIT = 30;

/**
 * Confirm your email, from Home, Settings, or before paying for a plan
 * (?why=plan): where the email went, sending it again, and putting a mistyped
 * address right. The button in the email is what confirms it.
 */
export default function ConfirmEmail() {
  const router = useRouter();
  const { why } = useLocalSearchParams<{ why?: string }>();
  const [closing, setClosing] = useState(false);
  const [next, setNext] = useState<(() => void) | null>(null);
  const leave = () => {
    if (router.canGoBack()) router.back(); else router.replace("/");
    if (next) setTimeout(next, 30);
  };
  return <Sheet closing={closing} onClosed={leave}>
    <ConfirmBody toPay={why === "plan"} close={(then) => { if (then) setNext(() => then); setClosing(true); }} />
  </Sheet>;
}

function ConfirmBody({ toPay, close }: { toPay: boolean; close(then?: () => void): void }) {
  const { c } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const { user, backend, refresh } = useApp();
  const { asked, save } = useOpening();
  const address = emailToConfirm(user);
  const [changing, setChanging] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!left) return;
    const timer = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);

  if (!address) return <SheetGone title="Your email is confirmed" onClose={() => close()} />;

  async function send(to: string) {
    setBusy(true); setError("");
    try {
      if (!backend.addEmail) throw new Error("Confirming an email isn’t available in this build.");
      await backend.addEmail(to);
      // A request to join is kept under the address, so it moves with it.
      if (asked?.account === address && to !== address) save({ asked: { ...asked, account: to } });
      await refresh();
      tap("success");
      toast(`Sent to ${to}.`);
      setChanging(false); setTyped(""); setLeft(WAIT);
    } catch (cause) { setError(failure(cause, "Commune couldn’t send the email. Try again.")); } finally { setBusy(false); }
  }

  const next = typed.trim().toLowerCase();
  if (changing) {
    return <View style={[FITTED, { padding: 20, paddingTop: 12, gap: 16 }]}>
      <SheetHead title="Change your email" onClose={() => close()} />
      <Field label="Email" value={typed} onChange={(value) => { setTyped(value.replace(/\s/g, "")); setError(""); }} placeholder={address} max={254} keyboardType="email-address" plain autoFocus />
      <ErrorText>{error}</ErrorText>
      <Button size="lg" block label="Send the email" busy={busy} disabled={!looksLikeEmail(next)} onPress={() => void send(next)} />
      <TextLink centred label={`Keep ${address}`} onPress={() => { setChanging(false); setError(""); }} />
    </View>;
  }

  return <View style={[FITTED, { padding: 20, paddingTop: 12, gap: 16 }]}>
    <SheetHead title={toPay ? "First, confirm your email" : "Confirm your email"} sub="Tap the button in the email we sent you." onClose={() => close()} />
    <Panel>
      <Row first title={<Text numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.7} style={{ fontSize: 15, lineHeight: 21, fontWeight: "500", color: c.ink }}>{address}</Text>} meta={<T kind="label" muted>Not confirmed yet</T>}
        right={<Button size="sm" variant="secondary" label="Change" accessibilityLabel="Change your email" onPress={() => setChanging(true)} />} />
    </Panel>
    <T kind="label" muted>{toPay
      ? "Receipts and news about your plan go there, so it has to be yours before you pay."
      : "Until it’s confirmed, it can’t sign you in or get reminders, and you can’t pay for a plan."}</T>
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label={left ? `Send again in 0:${String(left).padStart(2, "0")}` : "Send it again"} busy={busy} disabled={left > 0} onPress={() => void send(address)} />
    {/* The sample build sends nothing, so the email's button is offered here, as the codes are. */}
    {backend.mode === "demo" ? <Pressable accessibilityRole="button" accessibilityLabel="Tap the button in the sample email" onPress={() => { tap(); close(() => router.push("/confirm-email/demo")); }}
      style={({ pressed }) => ({ alignSelf: "center", alignItems: "center", gap: 3, paddingVertical: 9, paddingHorizontal: 16, borderRadius: 9, backgroundColor: c.surface, borderWidth: 1, borderColor: c.outline2, opacity: pressed ? 0.7 : 1 })}>
      <T kind="note" muted>From Mail</T>
      <T kind="body">Confirm my email</T>
    </Pressable> : null}
  </View>;
}
