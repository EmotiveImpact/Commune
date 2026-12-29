import { useCallback, useEffect, useState } from "react";
import { ImageBackground, ScrollView, StyleSheet, View } from "react-native";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { Clock, ShieldCheck } from "lucide-react-native";
import { accountKey } from "../../src/lib/account";
import type { JoinCodePreview } from "../../src/lib/joinCodes";
import { requestId } from "../../src/lib/format";
import { useOpening } from "../../src/opening/store";
import { failure, useApp } from "../../src/state";
import { Button, ErrorText, T, TextLink } from "../../src/ui/kit";
import { PhotoPage } from "../../src/ui/chrome";
import { Rise } from "../../src/ui/motion";
import { Text } from "../../src/ui/text";
import { KIND_NAME, radius, useTheme } from "../../src/ui/theme";
import { KIND_COVER } from "../../src/ui/faces";
import { useLandlordLine } from "../../src/ui/homeInvite";
import { Head } from "../join/[token]";

type Step = "preview" | "waiting";

/**
 * Joining from a QR code, which needs no email. The preview shows only the
 * commune's name, kind and size; then "Ask to join"; then a calm wait until
 * an admin approves. A commune set to "Join straight away" opens at once.
 * Someone signed out makes an account or signs in first, and comes back here.
 * Opened by commune://join-code/<code> or https://app.ourcommune.io/j/<code>.
 */
export default function JoinCode() {
  const { c } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { token } = useLocalSearchParams<{ token: string }>();
  const app = useApp();
  const opening = useOpening();
  const [preview, setPreview] = useState<JoinCodePreview | null | undefined>(undefined);
  const [step, setStep] = useState<Step>("preview");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // One id for this screen's ask, so a retry after a dropped connection cannot ask twice.
  const [ask] = useState(requestId);
  const landlordLine = useLandlordLine(token);

  const look = useCallback(async () => {
    try {
      const found = await app.backend.previewJoinCode(token);
      setPreview(found);
      if (found?.waiting) setStep("waiting");
      return found;
    } catch { setPreview(null); return null; }
  }, [app.backend, token]);

  useEffect(() => {
    if (app.status === "ready") void look();
  }, [app.status, look]);
  // A scanned code can be the first thing this phone opens. Once they have
  // joined or asked, Home follows, never the start of the opening.
  const { loaded, done, asked, save } = opening;
  const settled = step === "waiting" || !!preview?.alreadyMember;
  useEffect(() => { if (settled && loaded && !done) save({ done: true, signedOut: false }); }, [settled, loaded, done, save]);

  // Kept on this phone, so Home can say who they are waiting for.
  const askedIn = step === "waiting" && !preview?.alreadyMember ? preview?.communeName : undefined;
  const account = accountKey(app.user);
  useEffect(() => {
    if (!askedIn || !account || (asked?.token === token && asked.account === account && !asked.refused)) return;
    save({ asked: { token, communeName: askedIn, at: new Date().toISOString(), account } });
  }, [askedIn, account, token, asked, save]);

  async function open(communeId?: string | null) {
    if (!done) save({ done: true, signedOut: false });
    if (asked?.token === token) save({ asked: null });
    await app.refresh();
    if (communeId) app.setCurrent(communeId);
    router.replace("/hub");
  }
  async function requestJoin() {
    setBusy(true); setError("");
    try {
      const result = await app.backend.requestToJoin(token, ask);
      if (result.status === "joined" || result.status === "already_member") { await open(result.communeId); return; }
      if (result.status === "pending") { setStep("waiting"); return; }
      setError("An admin has already said no to this request.");
    } catch (cause) {
      setError(failure(cause, "Couldn’t ask to join. Try again."));
    } finally { setBusy(false); }
  }
  async function checkAgain() {
    setBusy(true);
    const found = await look();
    setBusy(false);
    if (found?.alreadyMember) await open(null);
  }
  const leave = () => router.replace("/");
  const name = preview?.communeName ?? "a commune";

  if (app.status === "signed-out") return <Redirect href={{ pathname: "/opening", params: { code: token } }} />;

  if (step === "waiting") {
    return <View style={{ flex: 1, backgroundColor: c.canvas, paddingTop: insets.top + 24 }}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 20 }}>
        <Rise index={0} style={{ width: 56, height: 56, borderRadius: 16, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}><Clock size={26} color={c.ink} /></Rise>
        <Head over={name} title="Waiting for an admin to approve" body="You’ll see the group in your communes as soon as they do." />
        <Rise index={1} style={{ flexDirection: "row", gap: 10, alignItems: "flex-start", paddingVertical: 12, paddingHorizontal: 14, borderRadius: radius.surface, backgroundColor: c.settled }}>
          <ShieldCheck size={16} color={c.onSettled} style={{ marginTop: 2 }} />
          <T kind="body" style={{ flex: 1 }}>Until then you see nothing of the group, and they see only your name{app.user?.email ? " and email" : ""}.</T>
        </Rise>
        <Rise index={2} style={{ gap: 8, alignItems: "center" }}>
          <Button size="lg" block label="Done" onPress={() => router.replace("/")} />
          <TextLink label={busy ? "Checking…" : "Check again"} centred onPress={() => void checkAgain()} />
        </Rise>
      </ScrollView>
    </View>;
  }

  const kind = preview?.communeKind ?? "household";
  const dead = preview === null;
  const instant = preview?.joinMode === "instant";
  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <PhotoPage contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom + 20 }}>
      <ImageBackground source={dead ? undefined : KIND_COVER[kind]} imageStyle={{ width: "100%", height: "100%" }} style={{ minHeight: 320 + insets.top, paddingTop: insets.top + 4, justifyContent: "flex-end", backgroundColor: c.frame }}>
        <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="none" pointerEvents="none">
          <Defs><LinearGradient id="codeScrim" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#0e1018" stopOpacity={0.45} /><Stop offset="0.35" stopColor="#0e1018" stopOpacity={0.05} />
            <Stop offset="1" stopColor="#0e1018" stopOpacity={0.86} />
          </LinearGradient></Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#codeScrim)" />
        </Svg>
        <Rise index={0} style={{ paddingHorizontal: 20, paddingBottom: 20, gap: 4 }}>
          <Text style={{ color: "rgba(255,255,255,0.86)", fontSize: 12.5, fontWeight: "500" }}>{dead ? "QR code" : `${KIND_NAME[kind]} · ${preview ? `${preview.memberCount} ${preview.memberCount === 1 ? "person" : "people"}` : " "}`}</Text>
          <Text accessibilityRole="header" style={{ color: "#fff", fontSize: 28, lineHeight: 34, fontWeight: "600", letterSpacing: -0.5 }}>{preview === undefined ? " " : dead ? "This code no longer works" : name}</Text>
          <Text style={{ color: "#fff", fontSize: 14, marginTop: 4 }}>{dead ? "It may have expired or been turned off." : preview?.alreadyMember ? "You’re already in this group." : "You have a code to join"}</Text>
        </Rise>
      </ImageBackground>
      <View style={{ padding: 16, paddingTop: 18, gap: 18 }}>
        <Rise index={1}><T kind="body" muted>{dead
          ? "Ask whoever shared it for a new one."
          : preview?.alreadyMember ? "Its bills, chores and notes are waiting."
          : instant ? "You join as soon as you tap. You’ll see only what’s shared from the day you join."
          : "An admin approves you. You see nothing of the group until they do."}</T></Rise>
        {preview && !preview.alreadyMember && landlordLine ? <T kind="body" muted>{landlordLine}</T> : null}
        <ErrorText>{error}</ErrorText>
        <Rise index={2} style={{ gap: 8, alignItems: "center" }}>
          {dead ? <Button size="lg" block label="Done" onPress={leave} />
            : preview?.alreadyMember ? <Button size="lg" block label="Open commune" busy={busy} onPress={() => void open(null)} />
            : <Button size="lg" block label={instant ? "Join now" : "Ask to join"} busy={busy} disabled={preview === undefined} onPress={() => void requestJoin()} />}
          {dead ? null : <TextLink label="Not now" centred onPress={leave} />}
        </Rise>
      </View>
    </PhotoPage>
  </View>;
}
