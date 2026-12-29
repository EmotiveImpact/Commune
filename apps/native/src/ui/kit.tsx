import { useEffect, useId, useRef, useState, type ComponentType, type ReactNode } from "react";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { hiddenButton, lastPress } from "./origin";
import { ActivityIndicator, Image, View, type GestureResponderEvent, type ImageSourcePropType, type ImageStyle, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { Text } from "./text";
import * as Haptics from "expo-haptics";
import { calParts, initials } from "../lib/format";
import type { Tone } from "../lib/derive";
import { radius, useTheme, type Palette } from "./theme";
import { PressScale, useCalm } from "./motion";
import { useFace } from "./faces";

/** Root style for a page sheet screen: it fills the page sheet it opens in. */
export function useSheetFill(): ViewStyle {
  return { flex: 1 };
}

/**
 * Root style for a fitted sheet (pay, record, did it go). The sheet takes the
 * height of its content, so the root must not stretch with flex.
 */
export const FITTED: ViewStyle = { width: "100%" };

export function tap(kind: "light" | "success" | "select" = "light") {
  // Haptics are a nicety; the web build and older phones simply skip them.
  const run = kind === "success"
    ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    : kind === "select" ? Haptics.selectionAsync()
    : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  run.catch(() => undefined);
}

type TextKind = "display" | "headline" | "title" | "section" | "body" | "bodyL" | "label" | "note" | "strong" | "amount";
const TEXT: Record<TextKind, TextStyle> = {
  display: { fontSize: 31, lineHeight: 35, fontWeight: "500", letterSpacing: -0.7 },
  headline: { fontSize: 28, lineHeight: 34, fontWeight: "600", letterSpacing: -0.5 },
  title: { fontSize: 21, lineHeight: 28, fontWeight: "600", letterSpacing: -0.25 },
  section: { fontSize: 17, lineHeight: 24, fontWeight: "600", letterSpacing: -0.13 },
  body: { fontSize: 14, lineHeight: 20 },
  bodyL: { fontSize: 15.5, lineHeight: 23 },
  label: { fontSize: 13, lineHeight: 18 },
  note: { fontSize: 12, lineHeight: 16 },
  strong: { fontSize: 15, lineHeight: 21, fontWeight: "600" },
  amount: { fontSize: 15, lineHeight: 20, fontWeight: "600", letterSpacing: -0.15, fontVariant: ["tabular-nums"] },
};

export function T({ kind = "body", muted, color, style, children, lines, ...rest }: {
  kind?: TextKind; muted?: boolean; color?: string; style?: StyleProp<TextStyle>; children: ReactNode; lines?: number;
  accessibilityRole?: "header" | "text";
}) {
  const { c } = useTheme();
  return <Text {...rest} numberOfLines={lines} style={[TEXT[kind], { color: color ?? (muted ? c.ink2 : c.ink), flexShrink: 1 }, style]}>{children}</Text>;
}

export function Button({ label, onPress, variant = "primary", size = "md", block, disabled, busy, icon, trailing, accessibilityLabel, onFrame }: {
  label: string; onPress?: () => void; variant?: "primary" | "secondary" | "quiet" | "danger"; size?: "sm" | "md" | "lg";
  block?: boolean; disabled?: boolean; busy?: boolean; icon?: ReactNode; trailing?: ReactNode; accessibilityLabel?: string; onFrame?: boolean;
}) {
  const { c } = useTheme();
  const height = size === "lg" ? 48 : size === "sm" ? 34 : 42;
  // The buttons keep their size on screen; the area that answers a finger reaches 44.
  const slop = size === "sm" ? { top: 5, bottom: 5, left: 3, right: 3 } : size === "md" ? { top: 1, bottom: 1 } : undefined;
  const bg = variant === "primary" ? c.action : variant === "quiet" ? "transparent" : c.surface;
  const fg = variant === "primary" ? c.onAction : variant === "danger" ? c.late : onFrame ? c.onFrame : c.ink;
  // Remember where this button is when pressed, so a sheet it opens can grow out of it.
  const id = useId();
  const ref = useRef<View>(null);
  const hide = useAnimatedStyle(() => ({ opacity: hiddenButton.value === id ? 0 : disabled ? 0.45 : 1 }));
  const box = useRef({ w: 0, h: 0 });
  const mark = (event: GestureResponderEvent) => {
    const save = (x: number, y: number, w: number, h: number) => {
      if (!w || !h) return;
      lastPress.rect = { x, y, w, h }; lastPress.color = variant === "primary" ? c.action : c.surface; lastPress.radius = h / 2; lastPress.at = Date.now(); lastPress.id = id;
    };
    const node = ref.current as unknown as { getBoundingClientRect?: () => DOMRect } | null;
    // The web hands back the element itself; read its box straight away.
    if (node?.getBoundingClientRect) { const r = node.getBoundingClientRect(); save(r.left, r.top, r.width, r.height); return; }
    // On the phone the touch says where the finger is on screen and within the button, so the button's corner follows.
    const { pageX, pageY, locationX, locationY } = event.nativeEvent;
    save(pageX - locationX, pageY - locationY, box.current.w, box.current.h);
  };
  return <PressScale pressRef={ref} onPressIn={mark} onLayout={(e) => { box.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height }; }}
    accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }}
    disabled={disabled || busy} hitSlop={slop}
    onPress={() => { tap(); onPress?.(); }}
    pressedStyle={{ opacity: 0.88 }}
    style={[{
      height, paddingHorizontal: size === "sm" ? 14 : size === "lg" ? 22 : 18, borderRadius: radius.pill, backgroundColor: bg,
      flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, alignSelf: block ? "stretch" : "flex-start",
    }, hide, variant === "secondary" || variant === "danger" ? { borderWidth: 1, borderColor: variant === "danger" ? c.late : c.outline } : null]}>
    {busy ? <ActivityIndicator color={fg} /> : <>{icon}<Text style={{ color: fg, fontSize: size === "lg" ? 15.5 : size === "sm" ? 13 : 14, fontWeight: "500" }}>{label}</Text>{trailing}</>}
  </PressScale>;
}

export function Panel({ children, pad, style }: { children: ReactNode; pad?: boolean; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return <View style={[{ backgroundColor: c.surface, borderRadius: radius.surface, borderWidth: 1, borderColor: c.outline2, overflow: "hidden" }, pad ? { padding: 20, gap: 12 } : null, style]}>{children}</View>;
}

export function Row({ left, title, meta, right, onPress, onLongPress, first, accessibilityLabel, top }: {
  left?: ReactNode; title: ReactNode; meta?: ReactNode; right?: ReactNode; onPress?: () => void; onLongPress?: () => void; first?: boolean; accessibilityLabel?: string;
  /** For rows several lines tall: the picture and the right side sit on the first line. */
  top?: boolean;
}) {
  const { c } = useTheme();
  const body = <>
    {left}
    <View style={{ flex: 1, minWidth: 0 }}>
      {typeof title === "string" ? <T kind="body" style={{ fontSize: 15, lineHeight: 21, fontWeight: "500" }}>{title}</T> : title}
      {meta ? <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 2, marginTop: 2 }}>{meta}</View> : null}
    </View>
    {/* Buttons hold themselves to the start of a column, so the right side is
        centred here: on a row three lines tall it sits in the middle (Edem, 21 Dec). */}
    {right ? <View style={{ alignSelf: top ? "flex-start" : "center" }}>{right}</View> : null}
  </>;
  const style = { flexDirection: "row" as const, alignItems: top ? "flex-start" as const : "center" as const, gap: 12, paddingVertical: 12, paddingHorizontal: 16, borderTopWidth: first ? 0 : 1, borderTopColor: c.outline2 };
  return onPress || onLongPress
    ? <PressScale accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityHint={onLongPress ? "Hold for a reminder" : undefined} onPress={onPress} onLongPress={onLongPress} delayLongPress={450} style={style} scaleTo={0.985} pressedStyle={{ backgroundColor: c.press }}>{body}</PressScale>
    : <View style={style}>{body}</View>;
}

export function Meta({ children }: { children: ReactNode }) {
  return <T kind="label" muted>{children}</T>;
}

/**
 * The one date card used everywhere (lists, the week, the expense page):
 * always 46 by 52, so dates line up the same on every screen. `small` is
 * kept for old call sites and no longer changes the size.
 */
export function Cal({ iso, today }: { iso: string | null; today: string; small?: boolean }) {
  const { c } = useTheme();
  const box = { width: 46, height: 52, borderRadius: 10, borderWidth: 1, alignItems: "center", overflow: "hidden" } as const;
  if (!iso) {
    return <View accessibilityLabel="No date" style={[box, { borderStyle: "dashed", borderColor: c.calEdge, justifyContent: "center" }]}>
      <Text maxFontSizeMultiplier={1} style={{ fontSize: 9.5, fontWeight: "500", color: c.ink2, textAlign: "center" }}>No date</Text>
    </View>;
  }
  const p = calParts(iso, today);
  return <View accessibilityLabel={`${p.dow} ${p.day} ${p.mon}`} style={[box, { borderColor: c.calEdge, backgroundColor: c.calFace }]}>
    <View style={{ alignSelf: "stretch", height: 15, borderTopLeftRadius: 9, borderTopRightRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: p.isToday ? "#2d6a4f" : c.calStrip }}>
      <Text maxFontSizeMultiplier={1} style={{ fontSize: 9, fontWeight: "800", letterSpacing: 0.7, color: p.isToday ? "#fff" : c.calStripInk }}>{p.dow.toUpperCase()}</Text>
    </View>
    <Text maxFontSizeMultiplier={1} style={{ fontSize: 18, fontWeight: "800", letterSpacing: -0.6, color: c.ink, lineHeight: 22, fontVariant: ["tabular-nums"] }}>{p.day}</Text>
    <Text maxFontSizeMultiplier={1} style={{ fontSize: 9.5, lineHeight: 12, fontWeight: "700", color: c.calStripInk }}>{p.mon}</Text>
  </View>;
}

export function State({ text, tone = "plain", lines }: { text: string; tone?: Tone | "settled"; lines?: number }) {
  const { c } = useTheme();
  const color = tone === "late" ? c.late : tone === "attention" ? c.attention : tone === "settled" ? c.onSettled : c.ink2;
  // The dot sits on the first line, so it stays put when the words wrap.
  return <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 6, flexShrink: 1 }}>
    {tone === "settled" ? null : <View style={{ width: 6, height: 6, borderRadius: 3, marginTop: 5, backgroundColor: tone === "plain" ? c.outline : color }} />}
    <Text numberOfLines={lines} style={{ fontSize: 12.5, lineHeight: 16, fontWeight: "500", color, flexShrink: 1 }}>{text}</Text>
  </View>;
}

export function Badge({ text, tone = "plain", icon }: { text: string; tone?: "plain" | "late" | "attention" | "settled"; icon?: ReactNode }) {
  const { c } = useTheme();
  const [bg, fg] = tone === "late" ? [c.lateSoft, c.late] : tone === "attention" ? [c.attentionSoft, c.attention] : tone === "settled" ? [c.settled, c.onSettled] : [c.recessed, c.ink2];
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 5, height: 22, paddingHorizontal: 9, borderRadius: 11, backgroundColor: bg }}>
    {icon}<Text style={{ fontSize: 12, fontWeight: "500", color: fg }}>{text}</Text>
  </View>;
}

const AV = [["#d9ebe5", "#1b4332"], ["#f7e8d6", "#8a4b1f"], ["#e3e4f3", "#343a7a"], ["#f3e0e6", "#7a2f4a"], ["#e6eef6", "#24506e"]];
function toneOf(name: string, c: Palette): [string, string] {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % AV.length === 0 ? [c.settled, c.onSettled] : (AV[h % AV.length] as [string, string]);
}
export function Avatar({ name, size = 32, ring }: { name: string; size?: number; ring?: string }) {
  const { c } = useTheme();
  const [bg, fg] = toneOf(name, c);
  // A photo where there is one (the sample people, or your own); initials otherwise.
  const face = useFace(name, size);
  if (face) {
    return <Image source={face} accessibilityLabel={name} accessibilityIgnoresInvertColors
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, borderWidth: ring ? 2 : 0, borderColor: ring }} />;
  }
  return <View accessibilityLabel={name} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: "center", justifyContent: "center", borderWidth: ring ? 2 : 0, borderColor: ring }}>
    <Text style={{ color: fg, fontSize: Math.round(size * 0.36), fontWeight: "600" }}>{initials(name)}</Text>
  </View>;
}
export function Faces({ names, size = 24, ring }: { names: string[]; size?: number; ring?: string }) {
  const { c } = useTheme();
  // Someone new (just joined, or just approved) drops into the row; the faces already there stay put.
  const counts = new Map<string, number>();
  const keys = names.slice(0, 5).map((name) => { const n = (counts.get(name) ?? 0) + 1; counts.set(name, n); return `${name}#${n}`; });
  const isNew = useNewKeys(keys);
  return <View style={{ flexDirection: "row" }}>
    {keys.map((key, index) => <Drop key={key} drop={isNew(key)} style={{ marginLeft: index ? -7 : 0, zIndex: keys.length - index }}>
      <Avatar name={names[index]} size={size} ring={ring ?? c.surface} />
    </Drop>)}
  </View>;
}

const DROP = Easing.bezier(0.32, 0.72, 0, 1);

/** True for keys that were not in the list last time it drew (never on its first draw). */
export function useNewKeys(keys: string[]): (key: string) => boolean {
  const seen = useRef<Set<string> | null>(null);
  const before = seen.current;
  useEffect(() => { seen.current = new Set(keys); });
  return (key) => !!before && !before.has(key);
}

/** Drops in from a little above as it appears, when `drop` is true on its first draw. */
export function Drop({ drop, style, children }: { drop: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const calm = useCalm();
  const [play] = useState(drop);
  const shown = useSharedValue(play ? 0 : 1);
  useEffect(() => { if (play) shown.value = withTiming(1, { duration: calm ? 160 : 460, easing: DROP }); }, [play, calm, shown]);
  const look = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: calm ? [] : [{ translateY: (1 - shown.value) * -12 }, { scale: 0.9 + shown.value * 0.1 }],
  }));
  return <Animated.View style={[style, look]}>{children}</Animated.View>;
}

/** A person with the commune's photo at their shoulder. */
export function Who({ name, photo, size = 40 }: { name: string; photo?: ImageSourcePropType; size?: number }) {
  const { c } = useTheme();
  return <View style={{ width: size, height: size }}>
    <Avatar name={name} size={size} />
    {photo ? <Image source={photo} accessibilityIgnoresInvertColors style={{ position: "absolute", right: -4, bottom: -4, width: 20, height: 20, borderRadius: 6, borderWidth: 2, borderColor: c.surface }} /> : null}
  </View>;
}

export function SectionHead({ title, count, countText, right }: { title: string; count?: number; countText?: string; right?: ReactNode }) {
  const { c } = useTheme();
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4 }}>
    <T kind="section" accessibilityRole="header">{title}</T>
    {count != null || countText ? <View style={{ minWidth: 22, height: 22, paddingHorizontal: 8, borderRadius: 11, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ fontSize: 12, fontWeight: "600", color: c.ink2 }}>{countText ?? count}</Text></View> : null}
    <View style={{ flex: 1 }} />
    {right}
  </View>;
}

export function Group({ label, count, late, first }: { label: string; count: number; late?: boolean; first?: boolean }) {
  const { c } = useTheme();
  return <View style={{ flexDirection: "row", gap: 8, paddingTop: 10, paddingBottom: 6, paddingHorizontal: 16, borderTopWidth: first ? 0 : 1, borderTopColor: c.outline2 }}>
    <Text style={{ fontSize: 12, fontWeight: "600", color: late ? c.late : c.ink }}>{label}</Text>
    <Text style={{ fontSize: 12, fontWeight: "500", color: c.ink2 }}>{count}</Text>
  </View>;
}

/** Small grey heading above a list, like "Owed to you · euros". */
export function Kicker({ children }: { children: ReactNode }) {
  return <T kind="note" muted style={{ fontSize: 12, lineHeight: 16, fontWeight: "500", paddingHorizontal: 4 }}>{children}</T>;
}

/**
 * An onward link, as in v7's .cm-link: 14 px ink, underlined with a soft line,
 * at least 44 px to tap. `muted` is the smaller grey "Already paid? Tell Sam".
 */
export function TextLink({ label, onPress, centred, muted, accessibilityLabel }: { label: string; onPress: () => void; centred?: boolean; muted?: boolean; accessibilityLabel?: string }) {
  const { c } = useTheme();
  return <PressScale accessibilityRole="link" accessibilityLabel={accessibilityLabel ?? label} onPress={() => { tap("select"); onPress(); }} scaleTo={0.98}
    hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }} style={{ minHeight: 30, justifyContent: "center", alignSelf: centred ? "center" : "flex-start", paddingHorizontal: 2 }} pressedStyle={{ opacity: 0.6 }}>
    <Text style={{ fontSize: muted ? 13.5 : 14, lineHeight: 20, fontWeight: muted ? "400" : "500", color: muted ? c.ink2 : c.ink, textDecorationLine: "underline", textDecorationColor: c.outline, textAlign: centred ? "center" : "left" }}>{label}</Text>
  </PressScale>;
}

export function Empty({ title, body, icon }: { title: string; body?: string; icon?: ReactNode }) {
  const { c } = useTheme();
  return <View style={{ padding: 22, gap: 6, alignItems: "flex-start" }}>
    <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c.settled, alignItems: "center", justifyContent: "center", marginBottom: 4 }}>{icon}</View>
    <T kind="strong">{title}</T>
    {body ? <T kind="body" muted>{body}</T> : null}
  </View>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  if (!children) return null;
  return <Text accessibilityRole="alert" style={{ color: c.late, fontSize: 13, lineHeight: 18, fontWeight: "500" }}>{children}</Text>;
}

/** A list of tappable settings-style rows. */
export function List({ children }: { children: ReactNode }) {
  return <Panel>{children}</Panel>;
}

/**
 * A photo that sits on a quiet placeholder and fades in once it has loaded,
 * so tiles never flash empty and then pop.
 */
export function FadeImage({ source, style, placeholder }: { source?: ImageSourcePropType; style: StyleProp<ImageStyle>; placeholder?: string }) {
  const { c } = useTheme();
  const shown = useSharedValue(0);
  const fade = useAnimatedStyle(() => ({ opacity: shown.value }));
  return <View style={[style as StyleProp<ViewStyle>, { backgroundColor: placeholder ?? c.recessed, overflow: "hidden" }]}>
    <Animated.Image source={source} onLoad={() => { shown.value = withTiming(1, { duration: 200 }); }}
      resizeMode="cover"
      style={[{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%" }, fade]} />
  </View>;
}

/** A heading over a list or card. */
export function Section({ title, count, right, children }: { title: string; count?: number; right?: ReactNode; children: ReactNode }) {
  return <View style={{ gap: 12 }}><SectionHead title={title} count={count} right={right} />{children}</View>;
}

/** The round sage picture at the start of a row. */
export function Mark({ icon: Icon }: { icon: ComponentType<{ size?: number; color?: string }> }) {
  const { c } = useTheme();
  return <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.settled, alignItems: "center", justifyContent: "center" }}><Icon size={18} color={c.onSettled} /></View>;
}
