import { useState } from "react";
import { ImageBackground, KeyboardAvoidingView, Platform, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../src/ui/text";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { failure, useApp } from "../src/state";
import { Button, ErrorText, T, TextLink } from "../src/ui/kit";
import { Rise } from "../src/ui/motion";
import { PhotoPage } from "../src/ui/chrome";
import { IMAGES } from "../src/opening/images";
import { joinLinkFrom, joinLinkParams, joinLinkRoute } from "../src/opening/joinLink";
import { radius, useTheme } from "../src/ui/theme";

export default function SignIn() {
  const { c } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  // A join link opened while signed out, still to be followed.
  const link = joinLinkFrom(useLocalSearchParams<{ code?: string; invite?: string }>());
  const { signIn, backend } = useApp();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function go() {
    setBusy(true); setError("");
    try {
      await signIn(email.trim(), password);
      router.replace(link ? joinLinkRoute(link) : "/");
    } catch (cause) { setError(failure(cause, "Couldn’t sign in.")); } finally { setBusy(false); }
  }
  const input = { height: 48, borderRadius: radius.control, backgroundColor: c.surface, borderWidth: 1, borderColor: c.outline, paddingHorizontal: 14, fontSize: 16, color: c.ink };
  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: c.canvas }}>
    <PhotoPage keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
      <ImageBackground source={IMAGES.picnic} imageStyle={{ width: "100%", height: "100%" }} style={{ height: 300, backgroundColor: c.frame, justifyContent: "flex-end" }}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(14,16,24,0.45)" }]} />
        <Rise index={0} style={{ padding: 24, paddingTop: insets.top + 24, gap: 6 }}>
          <Text accessibilityRole="header" style={{ color: "#fff", fontSize: 40, fontFamily: "CommuneWordmark36", letterSpacing: -2 }}>commune.</Text>
          <Text style={{ color: "rgba(255,255,255,0.88)", fontSize: 16, lineHeight: 23 }}>Bills, chores and the house notes, shared.</Text>
        </Rise>
      </ImageBackground>
      <View style={{ padding: 24, gap: 14, maxWidth: 460, width: "100%", alignSelf: "center" }}>
        <Rise index={1} style={{ gap: 6 }}>
          <T kind="title">Sign in to Commune</T>
          <T kind="body" muted>{backend.mode === "demo" ? "This is the sample account. Nothing you do here reaches anyone." : "Use the email and password you use on the web."}</T>
        </Rise>
        {backend.mode === "demo" ? <Rise index={2}><Button size="lg" block label="Open the demo" busy={busy} onPress={() => void go()} /></Rise> : <Rise index={2} style={{ gap: 12 }}>
          <TextInput accessibilityLabel="Email" value={email} onChangeText={setEmail} placeholder="Email" placeholderTextColor={c.ink2} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" style={input} />
          <TextInput accessibilityLabel="Password" value={password} onChangeText={setPassword} placeholder="Password" placeholderTextColor={c.ink2} secureTextEntry autoComplete="current-password" textContentType="password" style={input} onSubmitEditing={() => void go()} />
          <ErrorText>{error}</ErrorText>
          <Button size="lg" block label="Sign in" busy={busy} disabled={!email || !password} onPress={() => void go()} />
          <TextLink label="No password? Get a code instead" centred onPress={() => router.replace({ pathname: "/opening", params: { at: "signin", ...joinLinkParams(link) } })} />
        </Rise>}
        <T kind="note" muted style={{ textAlign: "center", marginTop: 8 }}>Commune never moves money and never sees your bank login.</T>
      </View>
    </PhotoPage>
  </KeyboardAvoidingView>;
}
