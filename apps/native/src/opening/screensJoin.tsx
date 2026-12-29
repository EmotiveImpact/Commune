/**
 * Straight after making an account: start a commune, or join one that is
 * already going. Joining needs no email invitation: scan the QR code on
 * someone's Invite screen, paste the link they sent, or type the short code
 * under their QR code (PARK-7Q4M2). What happens next is that commune's own
 * join setting: an admin approves, or it opens at once.
 */
import { useEffect, useRef, useState } from "react";
import { Image, KeyboardAvoidingView, Modal, Platform, StyleSheet, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { useRouter } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text, TextInput } from "../ui/text";
import { PressScale, haptic } from "../ui/motion";
import { KIND_NAME } from "../ui/theme";
import { requestId } from "../lib/format";
import { joinCodeUrl, readJoinEntry, tokenFromJoinLink, type JoinCodePreview } from "../lib/joinCodes";
import { useBilling } from "../billing";
import { failure, useApp } from "../state";
import { useLandlordLine } from "../ui/homeInvite";
import { useHomeInvites } from "../homes";
import { addsEmail } from "./engine";
import { useFlow } from "./flow";
import { useOpening } from "./store";
import type { ImageKey } from "./images";
import { Chevron, CloseX, Foot, O, Pill, Shade, St, TopBar, FILL, img, type } from "./ui";

/* ---------- start one, or join one ---------- */

const WAYS: Array<{ to: "kind" | "join"; img: ImageKey; title: string; sub: string }> = [
  { to: "kind", img: "move-a", title: "Start a new commune", sub: "Set it up, then bring your people in." },
  { to: "join", img: "move-c", title: "Join one that's already going", sub: "Someone has set it up. Scan or type their code. Nothing to pay." },
];

export function Start() {
  const flow = useFlow();
  const router = useRouter();
  const { save } = useOpening();
  const invite = useHomeInvites().invites?.[0];
  // Their landlord's invitation is the whole of setting up, so it opens over Home.
  // A landlord has no commune to set up either, and starts on their homes.
  const leaveFor = (href: "/your-home" | "/landlord") => {
    save({ done: true, signedOut: false });
    router.replace("/");
    setTimeout(() => router.push(href), 30);
  };
  const closed = useBilling().mode === "closed";
  const ways = WAYS.map((way) => (way.to === "kind" ? { ...way, sub: `${way.sub} ${closed ? "Nothing to pay for now." : "Your free week starts when you pick a plan."}` } : way));
  return <View style={{ flex: 1, backgroundColor: O.canvas }}>
    <TopBar onBack={flow.back} />
    <View style={{ flex: 1, paddingHorizontal: 24, paddingBottom: 30 }}>
      <St i={0}><Text accessibilityRole="header" style={[type.h2, { marginTop: 14 }]}>{`Start a commune, ${flow.first}, or join one?`}</Text></St>
      <St i={1}><Text style={type.lede}>Either way you can do the other later, and be in more than one.</Text></St>
      {invite ? <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginTop: 18, paddingVertical: 12, paddingLeft: 16, paddingRight: 12, borderRadius: 18, backgroundColor: O.surface, borderWidth: 1, borderColor: O.outline2 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: "600", color: O.ink }}>{`${invite.operator} would like to pay for your commune`}</Text>
          <Text style={{ fontSize: 13, lineHeight: 18, color: O.ink2 }}>{`For ${invite.reference}`}</Text>
        </View>
        <SmallOutline label="Look" accessibilityLabel={`Look at the invitation from ${invite.operator}`} onPress={() => leaveFor("/your-home")} />
      </View> : null}
      <View style={{ flex: 1, gap: 12, marginTop: 22 }}>
        {ways.map((way, i) => <St key={way.to} i={2 + i} style={{ flex: 1, maxHeight: 230 }}>
          <PressScale accessibilityRole="button" accessibilityLabel={`${way.title}. ${way.sub}`} scaleTo={0.985} onPress={() => { haptic.select(); flow.go(way.to); }}
            style={{ flex: 1, borderRadius: 22, overflow: "hidden", backgroundColor: "#ccc" }}>
            <Image source={img(way.img)} resizeMode="cover" style={FILL} />
            <Shade stops={[[0.25, "rgba(0,0,0,0)"], [1, "rgba(0,0,0,0.72)"]]} />
            <View style={{ position: "absolute", top: 12, right: 12, width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.9)", transform: [{ rotate: "180deg" }] }}>
              {/* The circle is white in dark mode too, so the arrow stays dark. */}
              <Chevron size={15} color="#1a1e2b" />
            </View>
            <View style={{ position: "absolute", left: 16, right: 16, bottom: 14 }}>
              <Text style={{ fontSize: 21, lineHeight: 24, letterSpacing: -0.42, color: "#fff", fontFamily: "DMSans_400Regular" }}>{way.title}</Text>
              <Text style={{ fontSize: 13.5, lineHeight: 18.5, color: "rgba(255,255,255,0.88)", marginTop: 4 }}>{way.sub}</Text>
            </View>
          </PressScale>
        </St>)}
      </View>
      <PressScale accessibilityRole="button" accessibilityLabel="Landlord or letting agent? Look after your homes" hitSlop={6} onPress={() => { haptic.select(); leaveFor("/landlord"); }} style={{ alignSelf: "center", paddingTop: 16 }}>
        <Text style={{ fontSize: 14, lineHeight: 20, color: O.ink2 }}>Landlord or letting agent? <Text style={{ color: O.action, fontWeight: "600" }}>Look after your homes</Text></Text>
      </PressScale>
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
/** A small outlined button for the right of a row. The screen's one filled button is at the foot. */
function SmallOutline({ label, accessibilityLabel, onPress }: { label: string; accessibilityLabel?: string; onPress(): void }) {
  return <PressScale accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} scaleTo={0.96} hitSlop={6} onPress={() => { haptic.select(); onPress(); }}
    style={{ height: 34, paddingHorizontal: 14, borderRadius: 17, backgroundColor: O.surface, borderWidth: 1, borderColor: O.outline, alignItems: "center", justifyContent: "center" }}>
    <Text style={{ fontSize: 13.5, fontWeight: "600", color: O.ink }}>{label}</Text>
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

/**
 * Type the code, paste the link, or scan it. Shared by the opening and by
 * someone already signed in (app/join-code/index.tsx).
 */
export function JoinEntry({ entry, setEntry, linked = null, onLooked, onBack, onFound }: {
  entry: string; setEntry(text: string): void;
  /** A code to look up as soon as this opens, from the link they came by. */
  linked?: string | null;
  /** The code has been looked up, whether or not it still works. */
  onLooked?(): void;
  onBack(): void;
  onFound(token: string, preview: JoinCodePreview): void;
}) {
  const { backend } = useApp();
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [scanning, setScanning] = useState(false);
  const read = readJoinEntry(entry);

  const look = async (given?: { token: string }) => {
    const what = given ?? read;
    if (!what || busy) return;
    setBusy(true); setProblem("");
    try {
      const token = "token" in what ? what.token : await backend.findJoinCode(what.code);
      const preview = token ? await backend.previewJoinCode(token) : null;
      onLooked?.();
      if (!token || !preview) { setEntry(""); setProblem(NOT_FOUND); return; }
      haptic.success();
      onFound(token, preview);
    } catch (cause) { setProblem(failure(cause, "Commune couldn’t look that up. Try again.")); } finally { setBusy(false); }
  };
  // Opened from a scanned code while signed out: look it up for them. If that
  // fails for want of a signal, the link stays in the box to try again.
  const first = useRef(linked);
  useEffect(() => {
    const token = first.current;
    first.current = null;
    if (!token) return;
    setEntry(joinCodeUrl(token));
    void look({ token });
    // Runs once, when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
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

  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: O.canvas }}>
    <TopBar onBack={onBack} />
    <View style={{ paddingHorizontal: 24 }}>
      <St i={0}><Text accessibilityRole="header" style={[type.h2, { marginTop: 14 }]}>Join your people.</Text></St>
      <St i={1}><Text style={type.lede}>Type the code you were given, paste their link, or scan the QR code on their phone.</Text></St>
      <St i={2}><View style={{ flexDirection: "row", alignItems: "center", gap: 10, height: 62, paddingLeft: 18, paddingRight: 12, borderRadius: 18, backgroundColor: O.surface, marginTop: 26, borderWidth: focused ? 2 : 1, borderColor: focused ? O.action : O.outline2 }}>
        <TextInput value={entry} onChangeText={(v) => { setEntry((/[/:]/.test(v) ? v : v.toUpperCase()).slice(0, 200)); setProblem(""); }} autoCapitalize="characters" autoCorrect={false} autoComplete="off" spellCheck={false}
          placeholder="PARK-7Q4M2" placeholderTextColor={O.hint} accessibilityLabel="Join code" returnKeyType="go" onSubmitEditing={() => void look()}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          style={[type.num, { flex: 1, minWidth: 0, fontSize: 20, fontWeight: "600", color: O.ink, letterSpacing: 1.6, paddingVertical: 0 }, NO_RING]} />
        {entry ? null : <SmallOutline label="Paste" accessibilityLabel="Paste a link or code" onPress={() => void paste()} />}
      </View></St>
      <St i={3}><View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginTop: 12, paddingVertical: 12, paddingLeft: 14, paddingRight: 12, borderRadius: 18, backgroundColor: O.surface, borderWidth: 1, borderColor: O.outline2 }}>
        <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: O.recessed, alignItems: "center", justifyContent: "center" }}><ScanIcon color={O.ink} /></View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600", color: O.ink }}>Their QR code</Text>
          <Text numberOfLines={1} style={{ fontSize: 13, lineHeight: 18, color: O.ink2 }}>On their Invite screen</Text>
        </View>
        <SmallOutline label="Scan" accessibilityLabel="Scan a QR code" onPress={scan} />
      </View></St>
      <Problem text={problem} />
    </View>
    <View style={{ flex: 1 }} />
    <Foot>
      <Pill label={busy ? "Looking…" : "Find commune"} disabled={!read || busy} onPress={() => void look()} />
    </Foot>
    <Scanner open={scanning} onClose={() => setScanning(false)} onFound={(token) => { setScanning(false); void look({ token }); }} />
  </KeyboardAvoidingView>;
}

export function Join() {
  const flow = useFlow();
  const { backend } = useApp();
  const [entry, setEntry] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [found, setFound] = useState<{ token: string; preview: JoinCodePreview } | null>(null);
  // One id for this screen's ask, so a retry after a dropped connection cannot ask twice.
  const [ask] = useState(requestId);
  const landlordLine = useLandlordLine(found?.token);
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
        <St i={2}><Text style={type.lede}>{preview.alreadyMember ? "You're already in. Its bills, chores and notes are waiting."
          : preview.waiting ? "You've already asked. An admin still needs to approve you."
          : instant ? "You join as soon as you tap, and see what you share from today."
          : `An admin approves you. Until then you see nothing of the group, and they see only your name${addsEmail(flow) ? "" : " and email"}.`}</Text></St>
        {landlordLine && !preview.alreadyMember ? <Text style={type.lede}>{landlordLine}</Text> : null}
        <Problem text={problem} />
      </View>
      <View style={{ flex: 1 }} />
      <Foot>
        <Pill label={busy ? "One moment…" : preview.alreadyMember ? "Open commune" : preview.waiting ? "Carry on" : instant ? "Join now" : "Ask to join"} disabled={busy}
          onPress={() => { if (preview.waiting && !preview.alreadyMember) { flow.set({ joining: { token: found.token, communeName: preview.communeName, status: "pending", communeId: null } }); flow.go("reminders"); } else void join(); }} />
      </Foot>
    </View>;
  }

  return <JoinEntry entry={entry} setEntry={setEntry} linked={flow.link?.kind === "code" ? flow.link.token : null}
    onLooked={() => { if (flow.link) flow.set({ link: null }); }} onBack={flow.back} onFound={(token, preview) => setFound({ token, preview })} />;
}

function Problem({ text }: { text: string }) {
  return text ? <Text accessibilityLiveRegion="polite" style={{ fontSize: 14, lineHeight: 20, color: O.attention, marginTop: 12 }}>{text}</Text> : null;
}
