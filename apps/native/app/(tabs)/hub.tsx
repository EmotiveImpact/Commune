import { InPlaceRow, useInPlace } from "../../src/ui/settled";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { Image, Linking, Platform, RefreshControl, StyleSheet, View, useWindowDimensions } from "react-native";
import { Text } from "../../src/ui/text";
import { useRouter, type Href } from "expo-router";
import { BlurView } from "expo-blur";
import * as Clipboard from "expo-clipboard";
import Animated, { interpolate, useAnimatedRef, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming, Extrapolation, type SharedValue } from "react-native-reanimated";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { Megaphone, CalendarDays, Check, ChevronDown, ChevronRight, Files, Plus, ReceiptText, Repeat2, ShoppingBag, UsersRound } from "lucide-react-native";
import {
  activeMembers, essentials, midSentence, needsYou, oweTotals, owedTotals, payLinksOf, people, statusFor, week,
  type Essential, type ShareNeed, type WeekItem,
} from "../../src/lib/derive";
import { addDays, calParts, firstName, joinAnd, money } from "../../src/lib/format";
import { FEATURES } from "../../src/lib/features";
import { usePrefs } from "../../src/prefs";
import { useApp } from "../../src/state";
import { Ground, PULL_SHOWN, TopBar, usePull } from "../../src/ui/chrome";
import { NoCommunePage } from "../../src/ui/nocommune";
import { Avatar, Button, Empty, Faces, Group, Panel, Row, SectionHead, State, T, tap, TextLink } from "../../src/ui/kit";
import { haptic, PressScale, springs, useCalm } from "../../src/ui/motion";
import { NeedsYouList, TaskCheck, WaitingList } from "../../src/ui/parts";
import { JoinWaitingCard } from "../../src/ui/joins";
import { HOLD, useRemind } from "../../src/ui/remind";
import { SwipeRow } from "../../src/ui/swipe";
import { HERO_HEIGHT, heroHidden, heroReveal, hubHooks } from "../../src/ui/hero";
import { Rolling } from "../../src/ui/rolling";
import { useToast } from "../../src/ui/toast";
import { useCovers } from "../../src/ui/faces";
import { groupLink } from "../../src/lib/share";
import { useOpenWhatsApp } from "../../src/ui/whatsapp";
import { WhatsAppMark } from "../../src/ui/whatsappMark";
import { KIND_NAME, useTheme } from "../../src/ui/theme";

type HubTab = "overview" | "money" | "chores" | "notes";
const HUB_TABS: Array<{ id: HubTab; label: string }> = [
  { id: "overview", label: "Overview" }, { id: "money", label: "Money" }, { id: "chores", label: "Chores" }, { id: "notes", label: "Notes" },
];

/**
 * The Hub, the house at a glance: the commune's photo first with this week's
 * pulse on it, then Overview, Money, Chores and Notes. The tabs sit under the
 * photo and stick below the top bar, or at the bottom, as chosen in Settings.
 * Swiping sideways moves between them; the pill follows the finger.
 */
export default function Hub() {
  const { c } = useTheme();
  const calm = useCalm();
  const { width } = useWindowDimensions();
  const { current } = useApp();
  const { hubTabsAt } = usePrefs();
  const [tab, setTab] = useState<HubTab>("overview");
  const [heights, setHeights] = useState<Partial<Record<HubTab, number>>>({});
  const pull = usePull();
  const scroller = useAnimatedRef<Animated.ScrollView>();
  useEffect(() => { hubHooks.scrollTop = () => scroller.current?.scrollTo({ y: 0, animated: false }); return () => { hubHooks.scrollTop = undefined; }; }, [scroller]);
  const { refresh } = useApp();
  const [pulling, setPulling] = useState(false);
  const index = HUB_TABS.findIndex((item) => item.id === tab);
  const at = useSharedValue(index);
  const pager = useSharedValue(-index * width);
  const left = useSharedValue(index);
  const right = useSharedValue(index);
  const communeId = current?.commune.id;

  // A new commune opens on its Overview.
  useEffect(() => { setTab("overview"); at.value = 0; pager.value = 0; left.value = 0; right.value = 0; }, [communeId, at, pager, left, right]);

  const movePill = useCallback((to: number) => {
    "worklet";
    if (calm) { left.value = withTiming(to, { duration: 180 }); right.value = withTiming(to, { duration: 180 }); return; }
    // Both edges move together, so the pill slides cleanly without stretching.
    left.value = withSpring(to, springs.smooth);
    right.value = withSpring(to, springs.smooth);
  }, [calm, left, right]);

  const choose = useCallback((next: HubTab, slid = false) => {
    const to = HUB_TABS.findIndex((item) => item.id === next);
    if (to === at.value && !slid) return;
    at.value = to;
    // A tapped tab switches at once; only the pill slides. No entrance animation.
    if (!slid) { pager.value = -to * width; movePill(to); }
    setTab(next);
    haptic.select();
  }, [at, pager, width, movePill]);

  const landed = useCallback((to: number) => choose(HUB_TABS[to].id, true), [choose]);
  const swipe = Gesture.Pan().activeOffsetX([-16, 16]).failOffsetY([-12, 12]).onUpdate((event) => {
    const i = at.value;
    let f = Math.max(-1, Math.min(1, -event.translationX / width));
    const j = i + Math.sign(f);
    if (j < 0 || j >= HUB_TABS.length) f *= 0.25; // Past the first or last tab it only gives a little.
    pager.value = -i * width - f * width;
    if (j < 0 || j >= HUB_TABS.length || f === 0) return;
    const amount = Math.abs(f), lead = amount, trail = amount;
    const forward = j > i;
    left.value = i + (j - i) * (forward ? trail : lead);
    right.value = i + (j - i) * (forward ? lead : trail);
  }).onEnd((event) => {
    const i = at.value;
    const f = -event.translationX / width;
    let to = i;
    if (f > 0.22 || event.velocityX < -600) to = Math.min(HUB_TABS.length - 1, i + 1);
    else if (f < -0.22 || event.velocityX > 600) to = Math.max(0, i - 1);
    pager.value = calm ? withTiming(-to * width, { duration: 200 }) : withSpring(-to * width, { ...springs.release, velocity: event.velocityX });
    movePill(to);
    if (to !== i) { at.value = to; runOnJS(landed)(to); }
  });
  const track = useAnimatedStyle(() => ({ transform: [{ translateX: pager.value }] }));
  // The tabs sit over the scroll view, not in it: under the photo, then held
  // under the top bar once the photo has gone. Pulled down, they follow the
  // photo's bottom edge exactly (the content moves PULL_SHOWN of the pull),
  // including while the refresh spinner holds the page down. The scroll
  // view's own sticky header dropped out of step with the photo on a pull.
  const [tabsHeight, setTabsHeight] = useState(61);
  const tabsAt = useAnimatedStyle(() => {
    const y = pull.y.value;
    return { transform: [{ translateY: y < 0 ? HERO_HEIGHT - y * PULL_SHOWN : Math.max(0, HERO_HEIGHT - y) }] };
  });

  if (!current) return <NoCommunePage tab="Hub" title="Your Hub starts with a commune" body="Its bills, chores and notes live here." />;
  const pills = <HubPills tab={tab} onPick={(next) => choose(next)} left={left} right={right} floating={hubTabsAt === "bottom"} scrollY={pull.y} />;
  const pages: Record<HubTab, ReactNode[]> = {
    overview: [<JoinWaitingCard key="joins" communeId={current.commune.id} />, <Notice key="notice" />, <MoneyHere key="money" onOpen={() => choose("money")} />, <WeekPanel key="week" onAll={() => choose("chores")} />, <PeoplePanel key="people" />],
    money: moneySections(),
    chores: [<ChoresPage key="chores" />],
    notes: [<Essentials key="essentials" />],
  };
  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <TopBar title="Hub" />
    <View style={{ flex: 1 }}>
    <Animated.ScrollView ref={scroller} onScroll={pull.onScroll} scrollEventThrottle={16} style={{ flex: 1 }}
      refreshControl={<RefreshControl refreshing={pulling} tintColor="#ffffff" onRefresh={async () => { setPulling(true); await refresh(); setPulling(false); }} />}
      contentContainerStyle={{ paddingBottom: hubTabsAt === "bottom" ? 96 : 32 }}>
      <Animated.View style={pull.damp}><Hero scrollY={pull.y} /></Animated.View>
      {hubTabsAt === "top" ? <View style={{ height: tabsHeight }} /> : null}
      <Animated.View style={pull.damp}><GestureDetector gesture={swipe}>
        <View style={{ overflow: "hidden", height: heights[tab] }}>
          <Animated.View style={[{ flexDirection: "row", width: width * HUB_TABS.length, alignItems: "flex-start" }, track]}>
            {HUB_TABS.map((item) => <View key={item.id} accessibilityElementsHidden={item.id !== tab} importantForAccessibility={item.id === tab ? "auto" : "no-hide-descendants"}
              onLayout={(event) => { const h = Math.ceil(event.nativeEvent.layout.height); setHeights((all) => (all[item.id] === h ? all : { ...all, [item.id]: h })); }}
              style={{ width, padding: 16, gap: 22 }}>
              {pages[item.id]}
            </View>)}
          </Animated.View>
        </View>
      </GestureDetector></Animated.View>
    </Animated.ScrollView>
    {hubTabsAt === "top" ? <Animated.View style={[{ position: "absolute", left: 0, right: 0, top: 0, zIndex: 2 }, tabsAt]}
      onLayout={(event) => { const h = Math.ceil(event.nativeEvent.layout.height); if (h && h !== tabsHeight) setTabsHeight(h); }}>{pills}</Animated.View> : null}
    </View>
    {hubTabsAt === "bottom" ? pills : null}
  </View>;
}

function moneySections(): ReactNode[] {
  return [<OweHere key="owe" />, <OwedHere key="owed" />, <MoneyActions key="acts" />, <MoneyMore key="more" />];
}

/** The photo, its place and people, and the week's pulse, with Change and Invite on glass. */
const HERO_GROUND = "#1f3350";

function Hero({ scrollY }: { scrollY: SharedValue<number> }) {
  const router = useRouter();
  // Pulled past the top, the photo grows from its bottom edge to fill the
  // gap, like a music app's album header, instead of showing a blank band.
  const stretch = useAnimatedStyle(() => {
    const gap = Math.max(0, -scrollY.value) * PULL_SHOWN;
    return { opacity: 1 - heroHidden.value, transform: [{ translateY: -gap / 2 }, { scale: interpolate(gap, [0, HERO_HEIGHT], [1, 2], Extrapolation.EXTEND) }] };
  });
  // After the photo lands from a tile, the buttons and words rise in.
  const reveal = useAnimatedStyle(() => ({ opacity: heroReveal.value, transform: [{ translateY: 10 * (1 - heroReveal.value) }] }));
  const revealLate = useAnimatedStyle(() => {
    const k = Math.max(0, Math.min(1, heroReveal.value * 1.25 - 0.25));
    return { opacity: k, transform: [{ translateY: 10 * (1 - k) }] };
  });
  const { current, communes } = useApp();
  const coverOf = useCovers();
  if (!current) return null;
  const { commune } = current;
  const members = activeMembers(current);
  const place = commune.address || commune.destination || "";
  // v7's glass buttons: dark frosted glass with a soft light edge.
  const glass = { flexDirection: "row" as const, alignItems: "center" as const, gap: 6, height: 36, paddingHorizontal: 13, borderRadius: 18, overflow: "hidden" as const, borderWidth: 1, borderColor: "rgba(255,255,255,0.18)" };
  const glassIn = { flexDirection: "row" as const, alignItems: "center" as const, gap: 6, zIndex: 1 };
  const frost = <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 18, overflow: "hidden" }]}>
    <BlurView intensity={20} tint="dark" style={StyleSheet.absoluteFill} />
    <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(14,16,24,0.45)" }]} />
  </View>;
  return <View style={{ height: HERO_HEIGHT, backgroundColor: HERO_GROUND }}>
    <Ground color={HERO_GROUND} />
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: "hidden" }, stretch]}>
    {/* A bundled photo carries its own size, so the size is given here or it
        spills past the hero. */}
    <Image source={coverOf(commune)} resizeMode="cover" accessibilityIgnoresInvertColors style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%" }} />
    {/* A smooth scrim, clear at the top and dark under the name, drawn with
        react-native-svg so it needs no extra native module. */}
    <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="none" pointerEvents="none">
      <Defs>
        <LinearGradient id="heroScrim" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#0e1018" stopOpacity={0.42} />
          <Stop offset="0.28" stopColor="#0e1018" stopOpacity={0} />
          <Stop offset="0.42" stopColor="#0e1018" stopOpacity={0.14} />
          <Stop offset="0.66" stopColor="#0e1018" stopOpacity={0.62} />
          <Stop offset="1" stopColor="#0e1018" stopOpacity={0.9} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#heroScrim)" />
    </Svg>
    </Animated.View>
    <Animated.View style={[{ flexDirection: "row", padding: 14, gap: 8 }, reveal]}>
      {communes.length > 1 ? <PressScale accessibilityRole="button" accessibilityLabel={`Commune: ${commune.name}. Change commune.`} onPress={() => router.push("/switch")} style={glass}>
        {frost}<View style={glassIn}><ChevronDown size={15} color="#fff" /><Text style={{ color: "#fff", fontSize: 13, fontWeight: "500" }}>Change</Text></View>
      </PressScale> : null}
      <View style={{ flex: 1 }} />
      <PressScale accessibilityRole="button" accessibilityLabel={`Announce something to ${commune.name}`} onPress={() => router.push("/announce")} style={[glass, { width: 36, paddingHorizontal: 0, justifyContent: "center" }]}>
        {frost}<View style={glassIn}><Megaphone size={15} color="#fff" /></View>
      </PressScale>
      <PressScale accessibilityRole="button" accessibilityLabel={`Invite people to ${commune.name}`} onPress={() => router.push("/invite")} style={glass}>
        {frost}<View style={glassIn}><UsersRound size={15} color="#fff" /><Text style={{ color: "#fff", fontSize: 13, fontWeight: "500" }}>Invite</Text></View>
      </PressScale>
    </Animated.View>
    <View style={{ flex: 1 }} />
    <Animated.View style={[{ paddingHorizontal: 18, paddingBottom: 18, gap: 4 }, revealLate]}>
      <Text style={{ color: "rgba(255,255,255,0.92)", fontSize: 12.5, lineHeight: 17, fontWeight: "500", textShadowColor: "rgba(8,10,16,0.55)", textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } }}>{KIND_NAME[commune.kind]}{place ? ` · ${place}` : ""}</Text>
      <Text accessibilityRole="header" style={{ color: "#fff", fontSize: 28, lineHeight: 34, fontWeight: "600", letterSpacing: -0.6, textShadowColor: "rgba(8,10,16,0.5)", textShadowRadius: 10, textShadowOffset: { width: 0, height: 1 } }}>{commune.name}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 2 }}>
        <Faces names={members.map((member) => member.name)} size={24} ring="rgba(255,255,255,0.9)" />
        <Text style={{ color: "#fff", fontSize: 12.5 }}>{members.length} {members.length === 1 ? "person" : "people"}</Text>
        <GroupChat link={groupLink(commune.chatLink)} />
      </View>
    </Animated.View>
  </View>;
}

/**
 * The house's WhatsApp group, where the chatting happens. Commune has no chat
 * of its own; an admin links the group from the menu. A small round glass
 * button beside the people, so it takes no room of its own.
 */
function GroupChat({ link }: { link: string }) {
  const open = useOpenWhatsApp();
  if (!link) return null;
  return <PressScale accessibilityRole="link" accessibilityLabel="Open the group chat on WhatsApp" hitSlop={8} onPress={() => open(link)}
    style={{ width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.18)", backgroundColor: "rgba(14,16,24,0.62)" }}>
    <WhatsAppMark size={15} color="#fff" />
  </PressScale>;
}

/** Edge of the pill at a fractional tab position, between two measured buttons. */
function edge(boxes: number[], at: number, side: "left" | "right"): number {
  "worklet";
  const count = boxes.length / 2;
  if (!count) return 0;
  const clamped = Math.max(0, Math.min(count - 1, at));
  const a = Math.floor(clamped), b = Math.min(count - 1, a + 1), t = clamped - a;
  const pick = (i: number) => (side === "left" ? boxes[i * 2] : boxes[i * 2] + boxes[i * 2 + 1]);
  return pick(a) + (pick(b) - pick(a)) * t;
}

/** The four Hub tabs as pills, with one white pill that slides and stretches between them. */
function HubPills({ tab, onPick, left, right, floating, scrollY }: {
  tab: HubTab; onPick(tab: HubTab): void; left: SharedValue<number>; right: SharedValue<number>; floating: boolean; scrollY: SharedValue<number>;
}) {
  const { c } = useTheme();
  const boxes = useSharedValue<number[]>([]);
  const [, setMeasured] = useState(0);
  const sizes = useRef<number[]>([]);
  const pill = useAnimatedStyle(() => {
    const l = edge(boxes.value, left.value, "left");
    const r = edge(boxes.value, right.value, "right");
    return { opacity: boxes.value.length ? 1 : 0, width: Math.max(0, r - l), transform: [{ translateX: l }] };
  });
  // Once the tabs stick under the top bar a soft shadow fades in below them
  // over the last 16 px of scroll. Nothing sits on their top edge, and the
  // bar keeps its size, so nothing jumps.
  const stuck = useAnimatedStyle(() => {
    const on = floating ? 0 : Math.min(1, Math.max(0, (scrollY.value - (HERO_HEIGHT - 16)) / 16));
    return { shadowOpacity: on * 0.1 };
  });
  return <Animated.View style={[floating
    ? { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10, backgroundColor: c.canvas, shadowColor: "#0a0c12", shadowOpacity: 0.07, shadowRadius: 14, shadowOffset: { width: 0, height: -2 }, elevation: 6 }
    : { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10, backgroundColor: c.canvas, shadowColor: "#0a0c12", shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, zIndex: 2 }, floating ? null : stuck]}>
    <View accessibilityRole="tablist" style={{ flexDirection: "row", backgroundColor: c.recessed, borderRadius: 999, padding: 4, borderWidth: StyleSheet.hairlineWidth, borderColor: c.outline }}>
      <Animated.View pointerEvents="none" style={[{ position: "absolute", top: 4, bottom: 4, left: 0, borderRadius: 999, backgroundColor: c.surface, shadowColor: "#1a1e2b", shadowOpacity: 0.12, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 }, pill]} />
      {HUB_TABS.map((item, i) => {
        const on = item.id === tab;
        return <PressScale key={item.id} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={item.label}
          onLayout={(event) => {
            const { x, width } = event.nativeEvent.layout;
            sizes.current[i * 2] = x; sizes.current[i * 2 + 1] = width;
            if (sizes.current.filter((value) => value != null).length === HUB_TABS.length * 2) { boxes.value = [...sizes.current]; setMeasured((n) => n + 1); }
          }}
          onPress={() => onPick(item.id)}
          style={{ flex: 1, height: 40, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ fontSize: 14, fontWeight: on ? "600" : "500", color: on ? c.ink : c.ink2 }}>{item.label}</Text>
        </PressScale>;
      })}
    </View>
  </Animated.View>;
}

/**
 * Money here (Edem, 21 Dec, card A): what you owe on the left and what is
 * owed to you on the right, a bar under them weighing one against the other,
 * then the money things that need you here, each with its button on the right.
 */
function MoneyHere({ onOpen }: { onOpen(): void }) {
  const { c } = useTheme();
  const { current, needs, waiting } = useApp();
  if (!current) return null;
  const { commune } = current;
  const currency = commune.currency;
  const owe = oweTotals(needs, commune.id)[currency] ?? 0;
  const owed = owedTotals(waiting, commune.id)[currency] ?? 0;
  const count = needsYou(needs.filter((need): need is ShareNeed => need.kind === "share" && need.communeId === commune.id), waiting.filter((entry) => entry.communeId === commune.id)).items.length;
  const head = <SectionHead title="Money here" right={<TextLink label={count > 3 ? `See all ${count}` : "Open Money"} onPress={onOpen} />} />;
  return <View style={{ gap: 12 }}>
    {head}
    <View style={{ borderRadius: 18, overflow: "hidden", backgroundColor: c.surface, borderWidth: 1, borderColor: c.outline2 }}>
      <PressScale scaleTo={0.99} accessibilityRole="button" accessibilityLabel={`You owe ${money(owe, currency)}. Owed to you ${money(owed, currency)}.`} onPress={onOpen}
        pressedStyle={{ backgroundColor: c.press }} style={{ paddingHorizontal: 18, paddingTop: 16, paddingBottom: 16, gap: 12 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <MoneyKey label="You owe" amount={money(owe, currency)} dot={c.ink} />
          <MoneyKey right label="Owed to you" amount={money(owed, currency)} dot={c.action} />
        </View>
        <MoneyBar owe={owe} owed={owed} />
      </PressScale>
      <MoneyTodos onOpen={onOpen} />
    </View>
  </View>;
}

/** Owe against owed as one bar: coral for what you owe, green for what is coming to you. */
function MoneyBar({ owe, owed }: { owe: number; owed: number }) {
  const { c } = useTheme();
  if (!owe && !owed) return <View style={{ height: 8, borderRadius: 4, backgroundColor: c.recessed }} />;
  return <View style={{ flexDirection: "row", gap: owe && owed ? 3 : 0, height: 8 }}>
    {owe ? <View style={{ flex: owe, borderRadius: 4, backgroundColor: c.ink }} /> : null}
    {owed ? <View style={{ flex: owed, borderRadius: 4, backgroundColor: c.action }} /> : null}
  </View>;
}

/** One side of the money card: its colour dot and label, then the amount. */
function MoneyKey({ label, amount, dot, right }: { label: string; amount: string; dot: string; right?: boolean }) {
  const { c } = useTheme();
  return <View style={{ alignItems: right ? "flex-end" : "flex-start", gap: 2 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} />
      <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: "500", color: c.ink2 }}>{label}</Text>
    </View>
    <Rolling text={amount} style={{ fontSize: 24, lineHeight: 30, fontWeight: "600", letterSpacing: -0.6, color: c.ink, fontVariant: ["tabular-nums"] }} />
  </View>;
}

/**
 * The money things that need you here, most urgent first: a bill to pay or a
 * payment to confirm, each with its button on the right. Three at most; the
 * rest are in the Money tab.
 */
function MoneyTodos({ onOpen }: { onOpen(): void }) {
  const { c } = useTheme();
  const router = useRouter();
  const { current, needs, waiting } = useApp();
  // Paid or confirmed from here: the row says so in place, as on Home, then the next one comes up.
  const place = useInPlace(3400);
  if (!current) return null;
  const { commune } = current;
  const shares = needs.filter((need): need is ShareNeed => need.kind === "share" && need.communeId === commune.id);
  const here = waiting.filter((entry) => entry.communeId === commune.id);
  const all = needsYou(shares, here).items;
  const shown = all.slice(0, 3);
  const payable = (payerId: string) => payLinksOf(current, payerId).length > 0;
  const rows: ReactNode[] = shown.map((item, index) => {
    const first = index === 0 && !place.done;
    if (item.kind === "need" && item.need.kind === "share") {
      const need = item.need;
      const amount = money(need.amountMinor, need.currency);
      const pay = () => { place.claim(need.shareId); router.push(payable(need.payerId) ? `/pay/${need.shareId}` : `/record/${need.shareId}`); };
      return <Row key={item.key} first={first} onPress={() => router.push(`/expense/${need.expenseId}`)} accessibilityLabel={`${need.title}. You owe ${firstName(need.payerName)} ${amount}. ${need.status.text}.`}
        left={<Avatar name={need.payerName} size={36} />}
        title={<T kind="body" lines={1} style={{ fontSize: 15, lineHeight: 21, fontWeight: "500" }}>{need.title}</T>}
        meta={<State lines={1} text={`${firstName(need.payerName)} · ${need.status.text}`} tone={need.band === "Overdue" ? "late" : "plain"} />}
        right={payable(need.payerId)
          ? <Button size="sm" variant={index > 0 ? "secondary" : "primary"} label={`Pay ${amount}`} accessibilityLabel={`Pay ${firstName(need.payerName)} ${amount} for ${need.title}`} onPress={pay} />
          : <Button size="sm" variant="secondary" label="I’ve paid" accessibilityLabel={`I’ve paid ${firstName(need.payerName)} ${amount} for ${need.title}`} onPress={pay} />} />;
    }
    if (item.kind === "confirm") {
      const entry = item.entry;
      const sent = entry.debtors.find((debtor) => debtor.pending);
      if (!sent?.pending) return null;
      const report = sent.pending;
      const amount = money(report.amountMinor, entry.currency);
      return <Row key={item.key} first={first} onPress={() => router.push(`/expense/${entry.expenseId}`)}
        left={<Avatar name={sent.name} size={36} />}
        title={<T kind="body" lines={1} style={{ fontSize: 15, lineHeight: 21, fontWeight: "500" }}>{entry.title}</T>}
        meta={<State lines={1} text={`Sent by ${firstName(sent.name)}`} tone="attention" />}
        right={<Button size="sm" variant={index > 0 ? "secondary" : "primary"} label={`Confirm ${amount}`} accessibilityLabel={`Confirm ${firstName(sent.name)} paid ${amount} for ${entry.title}`}
          onPress={() => { place.claim(report.id); router.push(`/confirm/${report.id}`); }} />} />;
    }
    return null;
  });
  return <View style={{ borderTopWidth: 1, borderTopColor: c.outline2 }}>
    {place.done ? <InPlaceRow first done={place.done} /> : null}
    {rows}
    {!all.length && !place.done ? <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 14 }}>
      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c.settled, alignItems: "center", justifyContent: "center" }}><Check size={18} color={c.onSettled} /></View>
      <T kind="body" muted style={{ flex: 1 }}>Nothing needs you here</T>
    </View> : null}
  </View>;
}

/**
 * v7's week: a strip of seven day buttons with dots for what is on, and the
 * chosen day's chores and bills as chips below. Something missed takes the
 * first place as a red Late card and the seventh day waits until it is
 * cleared, so the strip is always seven wide (Edem, 21 Dec).
 */
function WeekPanel({ onAll }: { onAll(): void }) {
  const { c } = useTheme();
  const { current, user, today } = useApp();
  const [picked, setPicked] = useState<string | null>(null);
  if (!current) return null;
  const viewerId = user?.id ?? "";
  const value = week(current, viewerId, today);
  const empty = !value.late.length && value.days.every((day) => !day.items.length);
  const chosen = picked ?? (value.late.length ? "late" : today);
  const items = chosen === "late" ? value.late : value.days.find((day) => day.date === chosen)?.items ?? [];
  const label = chosen === "late" ? "late" : chosen === today ? "today" : chosen === addDays(today, 1) ? "tomorrow" : "on this day";
  return <View style={{ gap: 12 }}>
    <SectionHead title="This week" right={<TextLink label="All chores" onPress={onAll} />} />
    {empty ? <Panel><Empty icon={<Check size={18} color={c.onSettled} />} title="Nothing planned for this week" body="Tasks, events and bills due will show here." /></Panel> : <>
      <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 2 }}>
        {value.late.length ? <WeekDay late on={chosen === "late"} top="Late" big={String(value.late.length)} bottom="to do" dots={Math.min(3, value.late.length)} onPress={() => setPicked("late")} /> : null}
        {(value.late.length ? value.days.slice(0, 6) : value.days).map((day) => {
          const parts = calParts(day.date, today);
          return <WeekDay key={day.date} today={day.date === today} on={chosen === day.date} top={parts.dow} big={parts.day} bottom={parts.mon} dots={Math.min(3, day.items.length)} onPress={() => setPicked(day.date)} />;
        })}
      </View>
      <View style={{ gap: 6 }}>
        {items.length ? items.map((item) => <WeekChip key={item.key} item={item} late={chosen === "late"} />)
          : <T kind="label" muted style={{ paddingHorizontal: 4, paddingVertical: 6 }}>Nothing {label}.</T>}
      </View>
    </>}
  </View>;
}

/**
 * A day in the week strip: the same date card used everywhere (46 by 52 face,
 * 15 px band, 18 px number, month underneath), with dots for what is on just below it. Every card has
 * the same border and face; "today" is the green band and "chosen" is a dark
 * ring drawn just outside the card, so both can show at once and nothing shifts.
 */
function WeekDay({ top, big, bottom, dots, on, today, late, onPress }: { top: string; big: string; bottom: string; dots: number; on: boolean; today?: boolean; late?: boolean; onPress(): void }) {
  const { c } = useTheme();
  const strip = late ? c.late : today ? "#2d6a4f" : c.calStrip;
  const stripInk = late || today ? "#fff" : c.calStripInk;
  return <PressScale accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={late ? `Late, ${big}` : `${top} ${big}${today ? ", today" : ""}${dots ? `, ${dots} on` : ""}`} onPress={() => { haptic.select(); onPress(); }}
    scaleTo={0.94} style={{ flex: 1, padding: 2, borderRadius: 12, borderWidth: 1.5, borderColor: on ? c.frame : "transparent" }}>
    <View style={{ height: 52, borderRadius: 9, borderWidth: 1, borderColor: c.calEdge, backgroundColor: c.calFace, overflow: "hidden" }}>
      <View style={{ height: 15, borderTopLeftRadius: 8, borderTopRightRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: strip }}>
        <Text maxFontSizeMultiplier={1} style={{ fontSize: 10, fontWeight: "800", letterSpacing: 0.6, color: stripInk }}>{top.toUpperCase()}</Text>
      </View>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <Text maxFontSizeMultiplier={1} style={{ fontSize: 18, lineHeight: 22, fontWeight: "800", letterSpacing: -0.6, color: late ? c.late : c.ink, fontVariant: ["tabular-nums"] }}>{big}</Text>
        <Text maxFontSizeMultiplier={1} numberOfLines={1} style={{ fontSize: 9.5, lineHeight: 12, fontWeight: "700", color: late ? c.late : c.calStripInk }}>{bottom}</Text>
      </View>
    </View>
    <View style={{ flexDirection: "row", justifyContent: "center", gap: 3, height: 5, marginTop: 5 }}>
      {Array.from({ length: dots }, (_, i) => <View key={i} style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: late ? c.late : c.ink2 }} />)}
    </View>
  </PressScale>;
}

/** One chore, event or bill as a chip. A chore carries its tick; a bill sits on a clear chip with its icon. */
/** The Remind me key for a week item: the bill, or the chore or event. */
function weekKey(item: WeekItem): string {
  return item.kind === "bill" ? `expense:${item.expenseId}` : `task:${item.operation?.id ?? item.key.replace(/^op:/, "")}`;
}

function WeekChip({ item, late }: { item: WeekItem; late?: boolean }) {
  const { c } = useTheme();
  const remind = useRemind()(weekKey(item));
  const bill = item.kind === "bill";
  // Swipe a chip left for Remind me, as on the money rows.
  return <View style={{ borderRadius: 12, overflow: "hidden", borderWidth: 1, borderColor: bill ? c.outline : c.outline2 }}>
    <SwipeRow label={item.title} onRemind={remind} background={bill ? c.canvas : late ? c.lateSoft : c.surface}>
      {() => <WeekRow item={item} late={late} chip />}
    </SwipeRow>
  </View>;
}


function WeekRow({ item, late, chip }: { item: WeekItem; late?: boolean; chip?: boolean }) {
  const { c } = useTheme();
  const router = useRouter();
  const { current, user } = useApp();
  const remind = useRemind()(weekKey(item));
  if (!current) return null;
  if (item.kind === "task" && item.operation) {
    const who = item.mine ? "You" : item.who;
    return <TaskCheck communeId={current.commune.id} operationId={item.operation.id} date={item.operation.date} title={item.title}
      assigneeId={item.assigneeId} assigneeName={item.assigneeId === user?.id ? user?.name ?? "You" : current.members.find((member) => member.userId === item.assigneeId)?.name ?? item.who}
      first={chip} late={late} meta={late ? `${who} · late` : item.assigneeId ? who : "Nobody yet"} />;
  }
  const bill = item.kind === "bill";
  const meta = bill
    ? `Bill due · ${money(item.amountMinor ?? 0, item.currency)}${item.yourShareMinor ? ` · your share ${money(item.yourShareMinor, item.currency)}` : item.mine ? " · you paid it" : ""}`
    : [item.operation?.time ? item.operation.time.slice(0, 5) : "", item.assigneeId ? item.who : ""].filter(Boolean).join(" · ") || "Event";
  const Icon = bill ? ReceiptText : CalendarDays;
  return <PressScale scaleTo={0.985} accessibilityRole="button" accessibilityLabel={`${item.title}. ${meta}`} accessibilityHint="Hold for a reminder"
    onLongPress={remind} delayLongPress={HOLD}
    onPress={() => (bill ? router.push(`/expense/${item.expenseId}`) : router.push("/tasks"))}
    style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: chip ? 10 : 12, minHeight: chip ? 52 : undefined, paddingVertical: chip ? 6 : 10, paddingHorizontal: chip ? 10 : 16, backgroundColor: pressed ? c.press : "transparent" })}>
    <View style={{ width: 28, height: 28, borderRadius: chip ? 8 : 14, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}><Icon size={15} color={c.ink2} /></View>
    <View style={{ flex: 1, minWidth: 0 }}>
      <T kind="body" style={chip ? { fontSize: 14, lineHeight: 19, fontWeight: "500" } : { fontSize: 15, lineHeight: 21, fontWeight: "500" }}>{item.title}</T>
      <T kind="label" muted style={chip ? { fontSize: 12.5, lineHeight: 17 } : undefined}>{meta}</T>
    </View>
  </PressScale>;
}

/** Each person's balance with you here, and what they have on next. */
function PeoplePanel() {
  const { c } = useTheme();
  const router = useRouter();
  const { current, user, today } = useApp();
  if (!current) return null;
  const lines = people(current, user?.id ?? "", today);
  return <View style={{ gap: 12 }}>
    <SectionHead title="People" right={<TextLink label="Members" onPress={() => router.push("/members")} />} />
    <Panel>{lines.map((line, index) => <PressScale scaleTo={0.985} key={line.userId} accessibilityRole="button" accessibilityLabel={`${line.name}. ${line.balance}. ${line.job}.`}
      onPress={() => router.push(`/member/${line.userId}`)}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 11, paddingHorizontal: 16, borderTopWidth: index ? StyleSheet.hairlineWidth : 0, borderTopColor: c.outline, backgroundColor: pressed ? c.press : "transparent" })}>
      <Avatar name={line.isYou ? user?.name ?? "You" : line.name} size={36} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <T kind="body" style={{ fontSize: 15, fontWeight: "500" }}>{line.name}</T>
        <T kind="label" muted lines={1}>{line.job}</T>
      </View>
      <T kind="label" color={line.coming ? c.action : c.ink} style={{ fontWeight: "600" }}>{line.balance}</T>
    </PressScale>)}</Panel>
  </View>;
}

/** The details people look up, with the facts in place. Passwords and codes stay hidden until asked for. */
function Essentials() {
  const router = useRouter();
  const { current } = useApp();
  if (!current) return null;
  const items = essentials(current, 8);
  const notes = current.notes?.length ?? 0;
  return <View style={{ gap: 12 }}>
    <SectionHead title="Shared essentials" count={items.length} />
    {items.length ? items.map((item) => <EssentialCard key={item.id} item={item} />)
      : <Panel pad><T kind="body" muted>Nothing written down in {current.commune.name} yet.</T></Panel>}
    <T kind="label" muted style={{ paddingHorizontal: 4 }}>Only people in {current.commune.name} can see these. Passwords and codes stay hidden until you tap Show.</T>
    <View style={{ gap: 10 }}>
      <AddButton label="Add a note" href="/add-note" />
      {notes ? <TextLink centred label={`All ${notes} ${notes === 1 ? "note" : "notes"}`} onPress={() => router.push("/notes")} /> : null}
    </View>
  </View>;
}

/** What you owe in this commune, oldest first, in the same rows as Home: tap one for the Pay sheet. */
function OweHere() {
  const { c } = useTheme();
  const { current, needs } = useApp();
  if (!current) return null;
  const mine = needs.filter((need): need is ShareNeed => need.communeId === current.commune.id && need.kind === "share");
  const total = oweTotals(mine, current.commune.id)[current.commune.currency] ?? 0;
  return <View style={{ gap: 12 }}>
    <SectionHead title="You owe here" countText={mine.length ? `${mine.length} · ${money(total, current.commune.currency)}` : undefined} />
    {mine.length ? <NeedsYouList here items={mine.map((need) => ({ kind: "need" as const, key: need.key, need }))} undated={[]} initial={mine.length} />
      : <Panel><Empty icon={<Check size={18} color={c.onSettled} />} title="Nothing to pay here" body={`Every bill you share in ${current.commune.name} is recorded.`} /></Panel>}
  </View>;
}

/** What people here owe you, with confirm and nudge in place. */
function OwedHere() {
  const { c } = useTheme();
  const { current, waiting } = useApp();
  if (!current) return null;
  const mine = waiting.filter((entry) => entry.communeId === current.commune.id);
  const total = owedTotals(mine, current.commune.id)[current.commune.currency] ?? 0;
  return <View style={{ gap: 12 }}>
    <SectionHead title="Owed to you here" countText={mine.length ? money(total, current.commune.currency) : undefined} />
    <Panel>{mine.length ? <WaitingList items={mine} />
      : <Empty icon={<Check size={18} color={c.onSettled} />} title="Nobody owes you here" />}</Panel>
  </View>;
}

/** One outlined Add expense, as Add a chore and Add a note, with the two money pages as quiet links under it. */
function MoneyActions() {
  const router = useRouter();
  return <View style={{ gap: 10 }}>
    <AddButton label="Add expense" href="/add-expense" />
    <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 8 }}>
      <TextLink label="All expenses" onPress={() => router.navigate("/expenses")} />
      <T kind="label" muted>·</T>
      <TextLink label="Settlement" onPress={() => router.navigate("/settle")} />
    </View>
  </View>;
}

/** Recurring bills, saved splits and shared pots, a tap away (splits and pots only while switched on). */
function MoneyMore() {
  const { c } = useTheme();
  const router = useRouter();
  const { current } = useApp();
  if (!current) return null;
  const bills = current.recurringBills ?? [];
  const templates = (current.splitTemplates ?? []).filter((item) => !item.archivedAt);
  const funds = current.funds.filter((fund) => !fund.archivedAt);
  const rows: Array<{ icon: typeof Repeat2; label: string; sub: string; href: Href; on: boolean }> = [
    { on: true, icon: Repeat2, label: "Recurring", href: "/recurring", sub: bills.length ? joinAnd(bills.slice(0, 3).map((bill) => bill.title)) : "Nothing repeats here" },
    { on: FEATURES.templates, icon: Files, label: "Templates", href: "/templates", sub: templates.length ? `${templates.length} saved ${templates.length === 1 ? "split" : "splits"}` : "None saved yet" },
    { on: FEATURES.funds, icon: ShoppingBag, label: "Funds", href: "/funds", sub: funds.length ? `${funds.length} shared ${funds.length === 1 ? "pot" : "pots"}` : "No shared pots yet" },
  ];
  return <Panel>{rows.filter((row) => row.on).map((row, index) => <Row key={row.label} first={index === 0} onPress={() => router.push(row.href)}
    left={<View style={{ width: 34, height: 34, borderRadius: 9, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}><row.icon size={17} color={c.ink} /></View>}
    title={row.label} meta={<T kind="label" muted lines={1}>{row.sub}</T>} right={<ChevronRight size={17} color={c.ink2} />} />)}</Panel>;
}

/** v7's secondary "+ Add …" button, the same on every tab. */
function AddButton({ label, href }: { label: string; href: Href }) {
  const { c } = useTheme();
  const router = useRouter();
  return <Button variant="secondary" block label={label} icon={<Plus size={16} color={c.ink} />} onPress={() => router.push(href)} />;
}

/** The latest announcement, at the top of the Overview, until it is a fortnight old. */
function Notice() {
  const { c } = useTheme();
  const { current, today } = useApp();
  const latest = (current?.announcements ?? [])[0];
  if (!current || !latest || latest.createdAt.slice(0, 10) < addDays(today, -14)) return null;
  const author = current.members.find((member) => member.userId === latest.authorId)?.name ?? "Someone";
  return <View accessibilityLabel="Announcement" style={{ flexDirection: "row", gap: 12, padding: 14, borderRadius: 15, backgroundColor: c.surface, borderWidth: 1, borderColor: c.outline2 }}>
    <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}><Megaphone size={17} color={c.ink} /></View>
    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
      <T kind="body" style={{ fontSize: 15, fontWeight: "600" }}>{latest.title}</T>
      {latest.body ? <T kind="label" muted>{latest.body}</T> : null}
      <T kind="note" muted>{firstName(author)} · {latest.createdAt.slice(0, 10) === today ? "today" : `${calParts(latest.createdAt.slice(0, 10), today).day} ${calParts(latest.createdAt.slice(0, 10), today).mon}`}</T>
    </View>
  </View>;
}

/**
 * The Chores tab as one list, grouped by day (Late, Today, Tomorrow, then
 * the date), each chore a row with its tick, as on Home. Then the rota, and
 * a button to add a chore.
 */
function ChoresPage() {
  const { c } = useTheme();
  const router = useRouter();
  const { current, user, today } = useApp();
  if (!current) return null;
  const value = week(current, user?.id ?? "", today);
  const tasks = (items: WeekItem[]) => items.filter((item) => item.kind === "task" && item.operation);
  const groups = [
    ...(tasks(value.late).length ? [{ key: "late", label: "Late", late: true, items: tasks(value.late) }] : []),
    ...value.days.map((day) => ({ key: day.date, label: dayLabel(day.date, today), late: false, items: tasks(day.items) })).filter((group) => group.items.length),
  ];
  const count = groups.reduce((sum, group) => sum + group.items.length, 0);
  const rotas = (current.operations ?? []).filter((item) => item.kind === "task" && item.status === "open" && (item.rotationIds?.length ?? 0) > 1);
  const nameOf = (id: string) => (id === user?.id ? "you" : firstName(current.members.find((member) => member.userId === id)?.name ?? "someone"));
  const fullName = (id: string | null, fallback: string) => (id === user?.id ? user?.name ?? "You" : current.members.find((member) => member.userId === id)?.name ?? fallback);
  return <View style={{ gap: 22 }}>
    <View style={{ gap: 12 }}>
      <SectionHead title="This week" count={count} right={<TextLink label="All tasks" onPress={() => router.push("/tasks")} />} />
      <Panel>{!count ? <Empty icon={<Check size={18} color={c.onSettled} />} title="No chores left this week" />
        : groups.map((group, index) => <View key={group.key}>
          <Group label={group.label} count={group.items.length} late={group.late} first={index === 0} />
          {group.items.map((item) => {
            const who = item.mine ? "You" : item.assigneeId ? item.who : "Nobody yet";
            const operation = item.operation!;
            return <TaskCheck key={item.key} plain communeId={current.commune.id} operationId={operation.id} date={operation.date} title={item.title}
              assigneeId={item.assigneeId} assigneeName={fullName(item.assigneeId, item.who)} late={group.late}
              meta={group.late ? `${who} · ${midSentence(statusFor(operation.date, today, "task").text)}` : who} />;
          })}
        </View>)}</Panel>
    </View>
    {rotas.length ? <View style={{ gap: 12 }}>
      <SectionHead title="Rota" />
      <Panel>{rotas.map((item, index) => {
        const ids = item.rotationIds ?? [];
        const at = Math.max(0, ids.indexOf(item.assigneeId ?? ""));
        const next = [ids[at], ids[(at + 1) % ids.length]].map(nameOf);
        return <Row key={item.id} first={index === 0} title={item.title}
          meta={<T kind="label" muted>{item.repeat === "monthly" ? "Monthly" : item.repeat === "weekly" ? "Weekly" : "Once"} · next: {next[0]}, then {next[1]}</T>}
          right={<Faces names={ids.map((id) => fullName(id, "?"))} size={24} />} />;
      })}</Panel>
    </View> : null}
    <AddButton label="Add a chore" href="/add-chore" />
  </View>;
}

/** "Today", "Tomorrow", or the day as "Wed 23 Dec". */
function dayLabel(date: string, today: string): string {
  if (date === today) return "Today";
  if (date === addDays(today, 1)) return "Tomorrow";
  const parts = calParts(date, today);
  return `${parts.dow} ${parts.day} ${parts.mon}`;
}

function EssentialCard({ item }: { item: Essential }) {
  const { c } = useTheme();
  const toast = useToast();
  const [shown, setShown] = useState(false);
  async function copy(label: string, value: string) {
    if (!value) return;
    await Clipboard.setStringAsync(value);
    tap();
    toast(`Copied ${label.toLowerCase()}.`);
  }
  // v7's note card: title, then a grid of labels (84 px) and values; secrets
  // show as dots until asked for, then in a fixed-width face. What you can do
  // with a line (Call, Show, Copy) sits at its end as quiet words, not buttons.
  const mono = Platform.OS === "ios" ? "Menlo" : "monospace";
  return <View style={{ backgroundColor: c.surface, borderRadius: 15, borderWidth: 1, borderColor: c.outline2, paddingVertical: 14, paddingHorizontal: 16, gap: 10 }}>
    <T kind="strong" style={{ fontSize: 16, fontWeight: "600" }}>{item.title}</T>
    {item.facts.length ? <View style={{ gap: 6 }}>{item.facts.map((fact) => <View key={fact.label} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 24 }}>
      <Text style={{ width: 84, fontSize: 14, lineHeight: 20, color: c.ink2 }}>{fact.label}</Text>
      <Text style={fact.secret && shown ? { flex: 1, fontFamily: mono, fontSize: 13.5, lineHeight: 20, color: c.ink } : { flex: 1, fontSize: 14, lineHeight: 20, color: c.ink, letterSpacing: fact.secret ? 1.1 : 0 }}>{fact.secret && !shown ? "••••••••" : fact.value}</Text>
      {fact.phone ? <TextLink label="Call" accessibilityLabel={`Call ${item.title} ${fact.label.toLowerCase()}`}
        onPress={() => void Linking.openURL(`tel:${fact.value.replace(/[^\d+]/g, "")}`)} /> : null}
      {fact.secret ? <View style={{ flexDirection: "row", gap: 14 }}>
        <TextLink label={shown ? "Hide" : "Show"} accessibilityLabel={`${shown ? "Hide" : "Show"} ${item.title} ${fact.label.toLowerCase()}`} onPress={() => setShown(!shown)} />
        <TextLink label="Copy" accessibilityLabel={`Copy ${item.title} ${fact.label.toLowerCase()}`} onPress={() => void copy(fact.label, fact.value)} />
      </View> : null}
    </View>)}</View> : <T kind="label" muted style={{ fontSize: 14, lineHeight: 20 }}>{item.summary}</T>}
  </View>;
}
