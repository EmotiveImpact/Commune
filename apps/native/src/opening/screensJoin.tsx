/**
 * Straight after making an account: start a commune, or join one that is
 * already going. Joining needs no email invitation: scan the QR code on
 * someone's Invite screen, paste the link they sent, or type the short code
 * under their QR code (PARK-7Q4M2). What happens next is that commune's own
 * join setting: an admin approves, or it opens at once.
 */
import { useEffect, useState } from "react";
import { Image, KeyboardAvoidingView, Modal, Platform, StyleSheet, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import * as Clipboard from "expo-clipboard";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text, TextInput } from "../ui/text";
import { PressScale, haptic } from "../ui/motion";
import { KIND_NAME } from "../ui/theme";
import { requestId } from "../lib/format";
import { readJoinEntry, tokenFromJoinLink, type JoinCodePreview } from "../lib/joinCodes";
import { failure, useApp } from "../state";
import { useFlow } from "./flow";
import type { ImageKey } from "./images";
import { Chevron, CloseX, Foot, LinkBtn, O, Pill, Shade, St, TopBar, FILL, img, type } from "./ui";

/* ---------- start one, or join one ---------- */

const WAYS: Array<{ to: "kind" | "join"; img: ImageKey; title: string; sub: string }> = [
  { to: "kind", img: "move-a", title: "Start a new commune", sub: "Set it up, then bring your people in. Your free week starts when you pick a plan." },
  { to: "join", img: "move-c", title: "Join one that's already going", sub: "Someone has set it up. Scan or type their code. Nothing to pay." },
];

export function Start() {
  const flow = useFlow();
  return <View style={{ flex: 1, backgroundColor: O.canvas }}>
    <TopBar onBack={flow.back} />
    <View style={{ flex: 1, paddingHorizontal: 24, paddingBottom: 30 }}>
      <St i={0}><Text accessibilityRole="header" style={[type.h2, { marginTop: 14 }]}>{`Start a commune, ${flow.first}, or join one?`}</Text></St>
      <St i={1}><Text style={type.lede}>Either way you can do the other later, and be in more than one.</Text></St>
      <View style={{ flex: 1, gap: 12, marginTop: 22 }}>
        {WAYS.map((way, i) => <St key={way.to} i={2 + i} style={{ flex: 1, maxHeight: 230 }}>
          <PressScale accessibilityRole="button" accessibilityLabel={`${way.title}. ${way.sub}`} scaleTo={0.985} onPress={() => { haptic.select(); flow.go(way.to); }}
            style={{ flex: 1, borderRadius: 22, overflow: "hidden", backgroundColor: "#ccc" }}>
            <Image source={img(way.img)} resizeMode="cover" style={FILL} />
            <Shade stops={[[0.25, "rgba(0,0,0,0)"], [1, "rgba(0,0,0,0.72)"]]} />
            <View style={{ position: "absolute", top: 12, right: 12, width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.9)", transform: [{ rotate: "180deg" }] }}>
              <Chevron size={15} />
            </View>
            <View style={{ position: "absolute", left: 16, right: 16, bottom: 14 }}>
              <Text style={{ fontSize: 21, lineHeight: 24, letterSpacing: -0.42, color: "#fff", fontFamily: "DMSans_400Regular" }}>{way.title}</Text>
              <Text style={{ fontSize: 13.5, lineHeight: 18.5, color: "rgba(255,255,255,0.88)", marginTop: 4 }}>{way.sub}</Text>
            </View>
          </PressScale>
        </St>)}
      </View>
    </View>
  </View>;
}

/* ---------- join one ---------- */

/** The browser's own focus ring, which the field's border already stands in for. */
const NO_RING = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null;
const NOT_FOUND = "No commune has that code right now. Check it with whoever sent it. A code shown on a phone lasts an hour.";

function ScanIcon({ color }: { color: string }) {
  return <Svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2" /><Rect x={8.5} y={8.5} width={7} height={7} rx={1} />
  </Svg>;
}
function PasteIcon({ color }: { color: string }) {
  return <Svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M9 5H7a2 2 0 00-2 2v11a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2" /><Rect x={9} y={3} width={6} height={4} rx={1.2} />
  </Svg>;
}

function Quiet({ icon, label, onPress }: { icon: React.ReactNode; label: string; onPress(): void }) {
  return <PressScale accessibilityRole="button" accessibilityLabel={label} scaleTo={0.98} onPress={() => { haptic.select(); onPress(); }}
    style={{ flex: 1, height: 48, borderRadius: 16, backgroundColor: O.surface, borderWidth: 1, borderColor: O.outline2, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
    {icon}<Text style={{ fontSize: 14, fontWeight: "600", color: O.ink }}>{label}</Text>
  </PressScale>;
}

/** The camera, looking for a Commune join code. Anything else it sees is ignored. */
function Scanner({ open, onClose, onFound }: { open: boolean; onClose(): void; onFound(token: string): void }) {
  const insets = useSafeAreaInsets();
  const [permission, ask] = useCameraPermissions();
  useEffect(() => { if (open && permission && !permission.granted && permission.canAskAgain) void ask(); }, [open, permission, ask]);
  return <Modal visible={open} animationType="fade" presentationStyle="fullScreen" onRequestClose={onClose} statusBarTranslucent>
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      {open && permission?.granted ? <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
        onBarcodeScanned={({ data }) => { const token = tokenFromJoinLink(data); if (token) onFound(token); }} /> : null}
      <View pointerEvents="none" style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: 240, height: 240, borderRadius: 28, borderWidth: 3, borderColor: "rgba(255,255,255,0.9)" }} />
        <Text style={{ color: "#fff", fontSize: 15, lineHeight: 21, textAlign: "center", marginTop: 22, marginHorizontal: 40 }}>
          {permission && !permission.granted && !permission.canAskAgain
            ? "Commune can't use the camera. Allow it in Settings, or type the code instead."
            : "Point at the QR code on their Invite screen."}
        </Text>
      </View>
      <CloseX onPress={onClose} style={{ position: "absolute", top: Math.max(insets.top, 20) + 8, right: 16 }} />
    </View>
  </Modal>;
}

export function Join() {
  const flow = useFlow();
  const { backend } = useApp();
  const [entry, setEntry] = useState("");
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [scanning, setScanning] = useState(false);
  const [found, setFound] = useState<{ token: string; preview: JoinCodePreview } | null>(null);
  // One id for this screen's ask, so a retry after a dropped connection cannot ask twice.
  const [ask] = useState(requestId);
  const read = readJoinEntry(entry);

  const look = async (given?: { token: string }) => {
    const what = given ?? read;
    if (!what || busy) return;
    setBusy(true); setProblem("");
    try {
      const token = "token" in what ? what.token : await backend.findJoinCode(what.code);
      const preview = token ? await backend.previewJoinCode(token) : null;
      if (!token || !preview) { setProblem(NOT_FOUND); return; }
      haptic.success();
      setFound({ token, preview });
    } catch (cause) { setProblem(failure(cause, "Commune couldn’t look that up. Try again.")); } finally { setBusy(false); }
  };
  const paste = async () => {
    const text = (await Clipboard.getStringAsync().catch(() => "")).trim();
    if (!readJoinEntry(text)) { setProblem("There's no Commune link or code copied on this phone. Copy the one you were sent, then paste."); return; }
    setEntry(text.length > 40 ? "" : text);
    const what = readJoinEntry(text)!;
    if ("token" in what) void look(what); else setProblem("");
  };
  const scan = () => {
    if (Platform.OS === "web") { setProblem("Scanning works in the phone app. Here, paste the link or type the code."); return; }
    setProblem(""); setScanning(true);
  };
  const join = async () => {
    if (!found || busy) return;
    setBusy(true); setProblem("");
    try {
      const result = found.preview.alreadyMember ? { status: "already_member" as const, communeId: null } : await backend.requestToJoin(found.token, ask);
      if (result.status === "declined" || result.status === "cancelled") { setProblem("An admin has already said no to this request."); return; }
      haptic.success();
      flow.set({ joining: { token: found.token, communeName: found.preview.communeName, status: result.status === "pending" ? "pending" : "joined", communeId: result.communeId ?? null } });
      flow.go("reminders");
    } catch (cause) { setProblem(failure(cause, "Couldn’t ask to join. Try again.")); } finally { setBusy(false); }
  };

  if (found) {
    const { preview } = found;
    const instant = preview.joinMode === "instant";
    const people = `${preview.memberCount} ${preview.memberCount === 1 ? "person" : "people"}`;
    return <View style={{ flex: 1, backgroundColor: O.canvas }}>
      <TopBar onBack={() => { setFound(null); setProblem(""); }} />
      <View style={{ paddingHorizontal: 24 }}>
        <St i={0}><Text accessibilityRole="header" style={[type.h2, { marginTop: 14 }]}>Found them.</Text></St>
        <St i={1}><View style={{ marginTop: 22, borderRadius: 24, overflow: "hidden", backgroundColor: O.frame, height: 210 }}>
          <Image source={img(preview.communeKind === "trip" ? "inv-trip" : preview.communeKind === "workspace" ? "inv-work" : "inv-home")} resizeMode="cover" style={FILL} />
          <Shade stops={[[0.3, "rgba(0,0,0,0)"], [1, "rgba(0,0,0,0.74)"]]} />
          <View style={{ position: "absolute", left: 18, right: 18, bottom: 16 }}>
            <Text style={{ fontSize: 12.5, fontWeight: "500", color: "rgba(255,255,255,0.86)" }}>{`${KIND_NAME[preview.communeKind]} · ${people}`}</Text>
            <Text numberOfLines={2} style={{ fontSize: 26, lineHeight: 30, letterSpacing: -0.5, color: "#fff", marginTop: 2, fontFamily: "DMSans_400Regular" }}>{preview.communeName}</Text>
          </View>
        </View></St>
        <St i={2}><Text style={type.lede}>{preview.alreadyMember ? `You're already in ${preview.communeName}.`
          : preview.waiting ? `You've already asked to join. An admin of ${preview.communeName} still needs to approve you.`
          : instant ? `You join ${preview.communeName} as soon as you tap, and see what you share from today.`
          : `An admin of ${preview.communeName} approves you. Until they do you see nothing of the group, and they see only your name and email.`}</Text></St>
        <Problem text={problem} />
      </View>
      <View style={{ flex: 1 }} />
      <Foot>
        <Pill label={busy ? "One moment…" : preview.alreadyMember ? `Open ${preview.communeName}` : preview.waiting ? "Carry on" : instant ? `Join ${preview.communeName}` : "Ask to join"} disabled={busy}
          onPress={() => { if (preview.waiting && !preview.alreadyMember) { flow.set({ joining: { token: found.token, communeName: preview.communeName, status: "pending", communeId: null } }); flow.go("reminders"); } else void join(); }} />
        <LinkBtn text="Not the right one" onPress={() => { setFound(null); setProblem(""); }} />
      </Foot>
    </View>;
  }

  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: O.canvas }}>
    <TopBar onBack={flow.back} />
    <View style={{ paddingHorizontal: 24 }}>
      <St i={0}><Text accessibilityRole="header" style={[type.h2, { marginTop: 14 }]}>Join your people.</Text></St>
      <St i={1}><Text style={type.lede}>Ask whoever set it up to open Invite. Scan the QR code on their screen, or type the code under it.</Text></St>
      <St i={2}><View style={{ flexDirection: "row", alignItems: "center", height: 62, paddingHorizontal: 18, borderRadius: 18, backgroundColor: O.surface, marginTop: 26, borderWidth: focused ? 2 : 1.5, borderColor: focused ? O.action : O.outline2 }}>
        <TextInput value={entry} onChangeText={(v) => { setEntry((/[/:]/.test(v) ? v : v.toUpperCase()).slice(0, 200)); setProblem(""); }} autoCapitalize="characters" autoCorrect={false} autoComplete="off" spellCheck={false}
          placeholder="PARK-7Q4M2" placeholderTextColor={O.outline} accessibilityLabel="Join code" returnKeyType="go" onSubmitEditing={() => void look()}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          style={[type.num, { flex: 1, minWidth: 0, fontSize: 20, fontWeight: "600", color: O.ink, letterSpacing: 1.6, paddingVertical: 0 }, NO_RING]} />
      </View></St>
      <St i={3}><View style={{ flexDirection: "row", gap: 10, marginTop: 12 }}>
        <Quiet icon={<ScanIcon color={O.ink} />} label="Scan a QR code" onPress={scan} />
        <Quiet icon={<PasteIcon color={O.ink} />} label="Paste a link" onPress={() => void paste()} />
      </View></St>
      <Problem text={problem} />
    </View>
    <View style={{ flex: 1 }} />
    <Foot>
      <Pill label={busy ? "Looking…" : "Find commune"} disabled={!read || busy} onPress={() => void look()} />
      <LinkBtn text="I don't have a code." strong="Start a commune" strongColor={O.action} onPress={() => flow.go("kind")} />
    </Foot>
    <Scanner open={scanning} onClose={() => setScanning(false)} onFound={(token) => { setScanning(false); void look({ token }); }} />
  </KeyboardAvoidingView>;
}

function Problem({ text }: { text: string }) {
  return text ? <Text accessibilityLiveRegion="polite" style={{ fontSize: 14, lineHeight: 20, color: O.attention, marginTop: 12 }}>{text}</Text> : null;
}
