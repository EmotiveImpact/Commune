/**
 * Setting up: what you share, its name and face, what you split, bringing
 * people in, reminders, the plan and free week, the welcome and loading.
 * Payment is a placeholder until Apple in-app purchase is wired: nothing is
 * charged and no App Store sheet opens.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, StyleSheet, View, useWindowDimensions } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from "react-native-reanimated";
import Svg, { Path, Rect } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Notifications from "expo-notifications";
import { Text, TextInput } from "../ui/text";
import { PressScale, haptic, useCalm } from "../ui/motion";
import { QrCode } from "../ui/qr";
import { PersonStep, pickPerson, type Person } from "../ui/personInvite";
import { SheetHead } from "../ui/form";
import { Sheet } from "../ui/sheet";
import { useToast } from "../ui/toast";
import { inviteFirstName, type InviteChannel } from "../lib/contactInvite";
import { joinAnd, requestId } from "../lib/format";
import { shareLink } from "../lib/inviteLink";
import { joinCodeUrl, type JoinCode } from "../lib/joinCodes";
import { useApp } from "../state";
import { offerFor, useBilling } from "../billing";
import { useEmailBeforePaying } from "../ui/confirmEmail";
import { covers, planById, type PlanState } from "../lib/plans";
import { addDays, longDate, shortDate, shuffled } from "./engine";
import { CHIP_ICONS, SHARES, startingPicks, type ChipIconName } from "./shares";
import { PLANS, useActive, useFlow, type Currency, type FlowData } from "./flow";
import type { ImageKey } from "./images";
import { CAST_NAMES, COMMUNE_KINDS, GENERAL_LINES, type Kind } from "./stories";
import { Av, CloseX, Drawer, EASE, Foot, Glass, Handle, Ini, LinkBtn, O, Pill, Rise, RowC, Shade, St, Tick, TopBar, Wordmark, YouAv, FILL, img, type } from "./ui";

/** An iPhone SE or mini-sized window: these screens tighten so nothing hides under the button. */
const useShort = () => useWindowDimensions().height < 740;

/* ---------- kind ---------- */

const KINDS: Array<{ k: Kind; img: ImageKey; sub: string }> = [
  { k: "A home", img: "t-home", sub: "Flatshare or family" },
  { k: "A trip", img: "t-trip", sub: "Holidays, weekends" },
  { k: "A workspace", img: "t-work", sub: "Studio or office" },
  { k: "Something else", img: "t-else", sub: "Clubs, allotments" },
];

export function KindScreen() {
  const flow = useFlow();
  const short = useShort();
  // Filled from the story the first time, so going back keeps any change.
  useEffect(() => {
    if (flow.kindSetFor !== flow.story.id) flow.set({ kindSetFor: flow.story.id, kind: flow.story.kind, ...startingPicks(flow.story.kind), communeName: flow.backendMode === "demo" ? flow.story.commune : "", cover: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <View style={{ flex: 1, backgroundColor: O.canvas }}>
    <TopBar onBack={flow.back} prog={[2, 6]} />
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 12 }} showsVerticalScrollIndicator={false}>
      <St i={0}><Text accessibilityRole="header" style={[type.h2, { marginTop: 14 }]}>{`What are you sharing, ${flow.first}?`}</Text></St>
      <St i={1}><Text style={type.lede}>We'll set things up to suit it. You can run more than one.</Text></St>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 22 }}>
        {KINDS.map((x, i) => {
          const on = flow.kind === x.k;
          return <St key={x.k} i={2 + i} style={{ width: "48.4%" }}>
            <PressScale accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={`${x.k}. ${x.sub}`} scaleTo={0.98}
              onPress={() => { haptic.select(); if (flow.kind !== x.k) flow.set({ kind: x.k, ...startingPicks(x.k), communeName: nameFor(x.k, flow) }); }}
              style={{ aspectRatio: short ? 1 / 0.88 : 1 / 1.08, borderRadius: 22, overflow: "hidden", backgroundColor: "#ccc" }}>
              <Image source={img(x.img)} resizeMode="cover" style={FILL} />
              <Shade stops={[[0.45, "rgba(0,0,0,0)"], [1, "rgba(0,0,0,0.6)"]]} />
              <View style={{ position: "absolute", top: 10, right: 10, width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center",
                backgroundColor: on ? O.action : "rgba(255,255,255,0.35)", borderWidth: on ? 0 : 2, borderColor: "#fff" }}>
                {on ? <Tick size={14} /> : null}
              </View>
              <View style={{ position: "absolute", left: 14, right: 12, bottom: 12 }}>
                <Text style={{ fontSize: 16, lineHeight: 19, fontWeight: "600", color: "#fff" }}>{x.k}</Text>
                <Text style={{ fontSize: 12.5, lineHeight: 16, color: "rgba(255,255,255,0.85)", marginTop: 2 }}>{x.sub}</Text>
              </View>
              {on ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 22, borderWidth: 2.5, borderColor: O.action }]} /> : null}
            </PressScale>
          </St>;
        })}
      </View>
    </ScrollView>
    <Foot><Pill label="Continue" onPress={() => flow.go("name-commune")} /></Foot>
  </View>;
}

/* ---------- name and face ---------- */

const COVERS: ImageKey[] = ["picnic", "chips", "bench", "shadowbox", "jeanphil", "fridge"];
/** The photo each kind starts with, the same ones Commune settings offers. */
const KIND_FACE: Record<Kind, ImageKey> = { "A home": "inv-home", "A trip": "inv-trip", "A workspace": "inv-work", "Something else": "picnic" };
/** The cover on show while naming the commune: the one tapped, the story's own, or the kind's when the story was of another kind. */
export const coverKey = (d: Pick<FlowData, "cover" | "story" | "kind">): ImageKey => d.cover !== null ? COVERS[d.cover]
  : d.kind === d.story.kind ? d.story.beats[0].img : KIND_FACE[d.kind];
/** In the sample build the story lends its commune's name to one of the same kind; "14 Park Street" is no name for a trip. A real commune is named by the person making it. A name typed here stays. */
const nameFor = (kind: Kind, d: Pick<FlowData, "communeName" | "story"> & { backendMode: "demo" | "server" }) =>
  d.communeName && d.communeName !== d.story.commune ? d.communeName : d.backendMode === "demo" && kind === d.story.kind ? d.story.commune : "";
const CURRENCIES: Array<[Currency, string]> = [["GBP", "£ Pounds"], ["EUR", "€ Euros"], ["USD", "$ Dollars"]];

function Chip({ label, on, onPress, icon }: { label: string; on: boolean; onPress(): void; icon?: ChipIconName }) {
  return <PressScale accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={label} onPress={() => { haptic.select(); onPress(); }}
    style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 42, paddingHorizontal: 15, borderRadius: 999, backgroundColor: on ? O.action : O.surface, borderWidth: on ? 0 : 1.5, borderColor: O.outline2 }}>
    {icon ? <ChipIcon name={icon} color={on ? O.onAction : O.ink} /> : null}
    <Text style={{ fontSize: 14.5, fontWeight: "500", color: on ? O.onAction : O.ink }}>{label}</Text>
  </PressScale>;
}

const Label = ({ children }: { children: string }) => <Text style={{ fontSize: 12, fontWeight: "600", letterSpacing: 0.96, textTransform: "uppercase", color: O.ink2, marginTop: 22 }}>{children}</Text>;

export function NameCommune() {
  const flow = useFlow();
  const [focused, setFocused] = useState(false);
  const cover = coverKey(flow);
  const fade = useSharedValue(1);
  const a = useAnimatedStyle(() => ({ opacity: fade.value }));
  const pickCover = (i: number) => { fade.value = 0.4; fade.value = withTiming(1, { duration: 420, easing: EASE }); flow.set({ cover: i }); };
  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: O.canvas }}>
    <TopBar onBack={flow.back} prog={[3, 6]} />
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 12 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <St i={0}><Text accessibilityRole="header" style={[type.h2, { marginTop: 14 }]}>Give it a name and a face.</Text></St>
      <St i={1}><Animated.View style={[{ marginTop: 18, height: 188, borderRadius: 24, overflow: "hidden", backgroundColor: O.recessed }, a]}>
        <Image source={img(cover)} resizeMode="cover" style={FILL} />
        <Shade stops={[[0.4, "rgba(0,0,0,0)"], [1, "rgba(0,0,0,0.55)"]]} />
        <View style={{ position: "absolute", left: 16, top: 14, borderRadius: 999, paddingVertical: 6, paddingHorizontal: 10, backgroundColor: "rgba(0,0,0,0.28)" }}>
          <Text style={{ fontSize: 11, fontWeight: "600", letterSpacing: 0.88, textTransform: "uppercase", color: "#fff" }}>{flow.kind}</Text>
        </View>
        <Text numberOfLines={1} style={{ position: "absolute", left: 16, right: 16, bottom: 14, color: "#fff", fontSize: 28, lineHeight: 30, letterSpacing: -0.84 }}>{flow.communeOrDefault}</Text>
      </Animated.View></St>
      <St i={2}><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, padding: 3 }} style={{ marginTop: 12, marginHorizontal: -3 }}>
        {COVERS.map((c, i) => <Pressable key={c} accessibilityRole="radio" accessibilityState={{ selected: flow.cover === i }} accessibilityLabel={`Cover photo ${i + 1}`} onPress={() => { haptic.select(); pickCover(i); }}
          style={{ width: 62, height: 62, borderRadius: 16, borderWidth: 2, borderColor: flow.cover === i ? O.action : "transparent", padding: 2 }}>
          <Image source={img(c)} resizeMode="cover" style={{ width: 54, height: 54, borderRadius: 12 }} />
        </Pressable>)}
      </ScrollView></St>
      <St i={3}><Label>Name</Label></St>
      <St i={4}><View style={{ flexDirection: "row", alignItems: "center", height: 56, paddingHorizontal: 18, borderRadius: 18, backgroundColor: O.surface, marginTop: 10, borderWidth: focused ? 2 : 1.5, borderColor: focused ? O.action : O.outline2 }}>
        <TextInput value={flow.communeName} onChangeText={(v) => flow.set({ communeName: v.slice(0, 60) })} accessibilityLabel="Commune name" placeholder="Our commune" placeholderTextColor={O.hint}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} returnKeyType="done" style={{ flex: 1, fontSize: 18, fontWeight: "500", color: O.ink, paddingVertical: 0 }} />
      </View></St>
      <St i={5}><Label>Money in</Label></St>
      <St i={6} style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
        {CURRENCIES.map(([code, label]) => <Chip key={code} label={label} on={flow.currency === code} onPress={() => flow.set({ currency: code })} />)}
      </St>
    </ScrollView>
    <Foot><Pill label="Continue" onPress={() => flow.go("shares")} /></Foot>
  </KeyboardAvoidingView>;
}

/* ---------- what you share ---------- */

function ChipIcon({ name, color }: { name: ChipIconName; color: string }) {
  return <Svg width={17} height={17} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><Path d={CHIP_ICONS[name]} /></Svg>;
}

/** What happens to the picks, said as it will be: chores start by themselves, bills need an amount. */
export function sharesLine(bills: number, chores: number): string {
  const b = bills ? `Your ${bills === 1 ? "bill waits" : `${bills} bills wait`} on Home for ${bills === 1 ? "its amount" : "their amounts"}.` : "";
  const c = chores ? `${chores === 1 ? "The chore starts" : `The ${chores} chores start`} next week.` : "";
  return [b, c].filter(Boolean).join(" ") || "Nothing picked yet, and that's fine.";
}

export function Shares() {
  const flow = useFlow();
  const short = useShort();
  const chips = SHARES[flow.kind];
  const m = flow.money.filter(Boolean).length;
  const c = flow.chores.filter(Boolean).length;
  // A name of its own line-breaks as one, so "14 Park Street" never splits after 14.
  const place = flow.communeOrDefault.length <= 18 ? flow.communeOrDefault.replace(/ /g, "\u00a0") : flow.communeOrDefault;
  const note = <St i={6}><View style={{ marginHorizontal: short ? 0 : 24, marginTop: short ? 22 : 0, paddingVertical: 14, paddingHorizontal: 16, borderRadius: 18, backgroundColor: O.pale, flexDirection: "row", gap: 10, alignItems: "center" }}>
    <Tick size={20} color={O.onSettled} width={2.2} />
    <Text style={{ flex: 1, fontSize: 14, lineHeight: 19.6, color: O.onSettled }}>{sharesLine(m, c)}</Text>
  </View></St>;
  return <View style={{ flex: 1, backgroundColor: O.canvas }}>
    <TopBar onBack={flow.back} prog={[4, 6]} />
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 12 }} showsVerticalScrollIndicator={false}>
      <St i={0}><Text accessibilityRole="header" style={[type.h2, { marginTop: 14 }]}>{flow.kind === "A trip" ? `What are you sharing on ${place}?` : `What do you share at ${place}?`}</Text></St>
      <St i={1}><Text style={type.lede}>Pick a few to start. Add the rest later.</Text></St>
      <St i={2}><Label>Money</Label></St>
      <St i={3} style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
        {chips.money.map(([n, icon], i) => <Chip key={n} label={n} icon={icon} on={flow.money[i]} onPress={() => flow.set({ money: flow.money.map((v, k) => (k === i ? !v : v)) })} />)}
      </St>
      <St i={4}><Label>Chores</Label></St>
      <St i={5} style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
        {chips.chores.map(([n, icon], i) => <Chip key={n} label={n} icon={icon} on={flow.chores[i]} onPress={() => flow.set({ chores: flow.chores.map((v, k) => (k === i ? !v : v)) })} />)}
      </St>
      {/* On a short phone the note scrolls with the chores instead of covering them. */}
      {short ? note : null}
    </ScrollView>
    {short ? null : note}
    <Foot><Pill label="Continue" onPress={() => flow.go("invite")} /></Foot>
  </View>;
}

/* ---------- bring your people in ---------- */

/** The sample build's code for a commune: the same shape as a real one (migration 0048), and the same each time it is shown. */
export function joinCodeFor(name: string): string {
  const word = (name.replace(/[^A-Za-z ]/g, "").split(" ").find((w) => w.length >= 3) ?? "HOME").toUpperCase().slice(0, 4);
  return `${word}-7Q4M2`;
}

export function InviteScreen() {
  const flow = useFlow();
  const short = useShort();
  const { backend } = useApp();
  const real = flow.backendMode === "server";
  // On a real server the commune is made here, so the code on screen is one that works.
  const [made, setMade] = useState<JoinCode | null>(null);
  const [failed, setFailed] = useState(false);
  const ensure = flow.ensureCommune;
  const toast = useToast();
  // One person picked from the phone's contacts, and the first names already invited here.
  const [person, setPerson] = useState<Person | null>(null);
  const [closing, setClosing] = useState(false);
  const [invited, setInvited] = useState<string[]>([]);
  useEffect(() => {
    if (!real) return;
    let live = true;
    ensure().then((communeId) => backend.createJoinCode(communeId, "now", requestId()))
      .then((code) => { if (live) setMade(code); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [real, ensure, backend]);
  const code = real ? made?.code ?? "" : joinCodeFor(flow.communeOrDefault);
  const link = real ? (made ? joinCodeUrl(made.token) : "") : `https://app.ourcommune.io/j/${code.toLowerCase()}`;
  const share = async () => {
    if (real && link) await Share.share({ message: `Join ${flow.communeOrDefault} on Commune: ${link}${code ? `\nOr type the code ${code} in the app.` : ""}` }).catch(() => undefined);
    flow.go("reminders");
  };
  const pick = async () => {
    const chosen = await pickPerson();
    if (!chosen) return;
    if (chosen.refused) toast("No problem. Type their name instead.");
    setClosing(false);
    setPerson(chosen.person);
  };
  // The sample build has no commune until the end, so its link is only for show.
  const linkFor = async (name: string, channel: InviteChannel, phone: string | null) => {
    if (!real) return "https://app.ourcommune.io/join/demo";
    return shareLink((await backend.invitePerson(await ensure(), name, channel, phone)).url);
  };
  return <View style={{ flex: 1, backgroundColor: O.canvas }}>
    <TopBar onBack={flow.back} prog={[5, 6]} />
    <View style={{ paddingHorizontal: 24 }}>
      <St i={0}><Text accessibilityRole="header" style={[type.h2, { marginTop: 14 }]}>Bring your people in.</Text></St>
      <St i={1}><Text style={type.lede}>{failed ? "Your join code will be on the Invite screen once you're in." : "No email needed. They scan this with their camera, or type the code in the app."}</Text></St>
    </View>
    {failed ? null : <St i={2}><View style={{ marginTop: short ? 14 : 22, alignSelf: "center", width: 250, backgroundColor: O.surface, borderRadius: 28, paddingTop: short ? 14 : 20, paddingHorizontal: 20, paddingBottom: 16, alignItems: "center",
      shadowColor: O.shadow, shadowOpacity: 0.18, shadowRadius: 25, shadowOffset: { width: 0, height: 24 } }}>
      {link ? <QrCode value={link} size={short ? 124 : 180} label={`Join code for ${flow.communeOrDefault}`} /> : <View style={{ width: short ? 124 : 180, height: short ? 124 : 180, borderRadius: 12, backgroundColor: O.recessed }} />}
      <Text numberOfLines={1} style={{ fontSize: 21, lineHeight: 23, letterSpacing: -0.42, marginTop: 14, color: O.ink, fontFamily: "DMSans_400Regular" }}>{flow.communeOrDefault}</Text>
      <Text style={{ fontSize: 12.5, color: O.ink2, marginTop: 6, textAlign: "center" }}>Lasts an hour · you approve</Text>
      <View style={{ marginTop: 12, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, backgroundColor: O.recessed, minWidth: 130, alignItems: "center" }}>
        <Text selectable style={[type.num, { fontSize: 15, fontWeight: "600", letterSpacing: 1.8, color: O.ink }]}>{code || " "}</Text>
      </View>
    </View></St>}
    <View style={{ flex: 1 }} />
    <Foot>
      <Pill height={short ? 50 : 56} label="Share the join link" disabled={real && !made && !failed} onPress={() => void share()} />
      <Pill kind="light" height={short ? 50 : 56} label="From your contacts" onPress={() => void pick()} />
      <LinkBtn text={invited.length ? `${joinAnd(invited)} invited. Carry on` : "I'll do this later"} onPress={() => flow.go("reminders")} />
    </Foot>
    {person ? <View style={StyleSheet.absoluteFill}>
      <Sheet closing={closing} onClosed={() => setPerson(null)}>
        <PersonStep person={person} communeName={flow.communeOrDefault} kind={COMMUNE_KINDS[flow.kind]} currency={flow.currency}
          back={<SheetHead title="Invite one person" onClose={() => setClosing(true)} />}
          send={linkFor}
          done={(name) => {
            setInvited((list) => [...new Set([...list, inviteFirstName(name)])]);
            setClosing(true);
          }} />
      </Sheet>
    </View> : null}
  </View>;
}

/* ---------- reminders ---------- */

const REMINDERS_NEW: Array<[string, string, string]> = [
  ["Bins go out tonight", "Your turn this week, {name}.", "18:00"],
  ["Jean Phil paid you £9.72", "Picnic in the park. Tap to confirm.", "now"],
  ["Rent goes out on Friday", "Everyone's share is in.", "Wed"],
];

export function Reminders() {
  const flow = useFlow();
  const rem = flow.mode === "invite" ? flow.inv.rem : REMINDERS_NEW;
  const fill = (t: string) => t.replace("{name}", flow.first === "there" ? "you" : flow.first);
  const turnOn = async () => {
    if (Platform.OS !== "web") await Notifications.requestPermissionsAsync().catch(() => undefined);
    flow.go("time");
  };
  return <View style={{ flex: 1, backgroundColor: O.canvas }}>
    <TopBar onBack={flow.back} prog={flow.joining ? undefined : [6, 6]} />
    <View style={{ marginTop: 32, marginHorizontal: 20, marginBottom: 34, gap: 12 }}>
      {rem.map(([t, s, tm], i) => <Rise key={t} delay={200 + i * 160} from={26} duration={700} scale={0.96}>
        <View style={{ flexDirection: "row", gap: 12, alignItems: "center", paddingVertical: 12, paddingHorizontal: 14, borderRadius: 20, backgroundColor: O.surface,
          shadowColor: O.shadow, shadowOpacity: 0.16, shadowRadius: 18, shadowOffset: { width: 0, height: 14 } }}>
          <View style={{ width: 36, height: 36, borderRadius: 9, backgroundColor: O.frame, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ fontSize: 12, fontFamily: "CommuneWordmark25", letterSpacing: -0.5, color: "#f5f1ea" }}>c.</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 14, lineHeight: 17.5, fontWeight: "600", color: O.ink }}>{fill(t)}</Text>
            <Text style={{ fontSize: 13, color: O.ink2, marginTop: 2 }}>{fill(s)}</Text>
          </View>
          <Text style={{ alignSelf: "flex-start", fontSize: 11.5, color: O.ink2 }}>{tm}</Text>
        </View>
      </Rise>)}
    </View>
    <View style={{ paddingHorizontal: 24 }}>
      <St i={0}><Text accessibilityRole="header" style={type.h2}>A nudge when it matters.</Text></St>
      <St i={1}><Text style={type.lede}>Money you owe or are owed, your chores and anything your commune flags. Never adverts. Change it any time.</Text></St>
    </View>
    <View style={{ flex: 1 }} />
    <Foot>
      <Pill label="Turn on reminders" onPress={() => void turnOn()} />
      <LinkBtn text="Not now" onPress={() => flow.go("time")} />
    </Foot>
  </View>;
}

/* ---------- plans ---------- */

export function Plans() {
  const flow = useFlow();
  const billing = useBilling();
  const emailBeforePaying = useEmailBeforePaying();
  const active = useActive();
  const [restore, setRestore] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const offer = offerFor(billing.offers, flow.plan.id);
  async function lookForPlan() {
    setRestore("Looking…");
    const found = await billing.restore().catch(() => null);
    if (found && covers(found)) { setRestore(`Found your ${planById(found.plan!).name} plan.`); setTimeout(() => { if (active) flow.go("welcome"); }, 900); }
    else setRestore(`Nothing to restore yet. Plans you buy through ${STORE} come back here.`);
  }
  // A host who has had their free week starts the plan straight away, once their email is confirmed.
  async function startNow() {
    if (!emailBeforePaying()) return;
    setBusy(true);
    const result = await billing.buy(flow.plan.id);
    setBusy(false);
    if (result === "bought") { haptic.success(); flow.go("welcome"); }
    else if (result === "failed") setRestore("The store couldn’t start the plan. Nothing was charged. Try again in a moment.");
  }
  return <View style={{ flex: 1, backgroundColor: O.canvas }}>
    <TopBar onBack={flow.back} right={<Pressable accessibilityRole="button" onPress={() => void lookForPlan()} hitSlop={8} style={{ paddingVertical: 10, paddingHorizontal: 4 }}>
      <Text style={{ fontSize: 14, fontWeight: "600", color: O.ink2 }}>Restore</Text></Pressable>} />
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 12 }} showsVerticalScrollIndicator={false}>
      <St i={0}><Text accessibilityRole="header" style={[type.h2, { marginTop: 10 }]}>{offer.trialDays ? `${flow.communeOrDefault} is ready. Keep it free for a week.` : `${flow.communeOrDefault} is ready. Pick a plan to keep it.`}</Text></St>
      {restore ? <Text style={[type.small, { marginTop: 10 }]}>{restore}</Text> : null}
      <View accessibilityRole="radiogroup" accessibilityLabel="Plans" style={{ gap: 10, marginTop: 20 }}>
        {PLANS.map((p, i) => {
          const on = flow.plan.n === p.n;
          const price = offerFor(billing.offers, p.id).price;
          return <St key={p.n} i={1 + i}>
            <PressScale accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={`${p.n}, ${price} a month. ${p.lead} ${p.line}`} scaleTo={0.985}
              onPress={() => { haptic.select(); flow.set({ plan: p }); }}
              style={{ backgroundColor: O.surface, borderRadius: 22, paddingVertical: 16, paddingHorizontal: 18, borderWidth: on ? 2.5 : 1.5, borderColor: on ? O.action : O.outline2 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
                <Text style={{ fontSize: 18, fontWeight: "600", color: O.ink }}>{p.n}</Text>
                <Text style={{ fontSize: 20, fontWeight: "600", letterSpacing: -0.4, color: O.ink }}>{price}<Text style={{ fontSize: 13, fontWeight: "500", color: O.ink2, letterSpacing: 0 }}> /month</Text></Text>
              </View>
              <Text style={{ fontSize: 13.5, lineHeight: 18.9, color: O.ink2, marginTop: 7, paddingRight: 30 }}><Text style={{ fontWeight: "600", color: O.ink }}>{p.lead}</Text>{`\n${p.line}`}</Text>
              <View style={{ position: "absolute", right: 18, bottom: 16, width: 22, height: 22, borderRadius: 11, borderWidth: on ? 7 : 2, borderColor: on ? O.action : O.outline }} />
            </PressScale>
          </St>;
        })}
      </View>
      <St i={4}><Text style={{ marginTop: 16, fontSize: 13, lineHeight: 19.5, color: O.ink2 }}><Text style={{ fontWeight: "600", color: O.ink }}>Every plan has it all:</Text> bills and splits, chores and rotas, pay links, reminders, receipts and statements.</Text></St>
    </ScrollView>
    <Foot>{offer.trialDays
      ? <Pill label={`Try ${flow.plan.n} free for ${offer.trialDays} days`} onPress={() => flow.go("trial")} />
      : <>
        <Text style={{ fontSize: 13, color: O.ink2, textAlign: "center" }}>Your free week has been used. Each host gets one.</Text>
        <Pill disabled={busy} label={busy ? "Opening the store" : `Start ${flow.plan.n}, ${offer.price} a month`} onPress={() => void startNow()} />
      </>}</Foot>
  </View>;
}

/* ---------- the free week ---------- */

function Lock({ color }: { color: string }) { return <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"><Path d="M7 11V8a5 5 0 0110 0" /><Rect x={5} y={11} width={14} height={10} rx={2} /></Svg>; }
function Bell({ color }: { color: string }) { return <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round"><Path d="M6 16V11a6 6 0 0112 0v5l1.5 2h-15z" /><Path d="M10 21h4" /></Svg>; }
function CardIcon({ color }: { color: string }) { return <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round"><Path d="M4 7h16v12H4z" /><Path d="M4 11h16" /></Svg>; }

function Step({ lit, when, title, body, Icon }: { lit: boolean; when: string; title: string; body: string; Icon: (p: { color: string }) => React.ReactElement }) {
  const p = useSharedValue(0);
  useEffect(() => { p.value = withTiming(lit ? 1 : 0, { duration: 300 }); }, [lit, p]);
  const dot = useAnimatedStyle(() => ({ backgroundColor: p.value > 0.5 ? O.action : O.surface, borderWidth: p.value > 0.5 ? 0 : 2 }));
  return <View>
    <Animated.View style={[{ position: "absolute", left: -44, top: 0, width: 33, height: 33, borderRadius: 17, borderColor: O.outline, alignItems: "center", justifyContent: "center" }, dot]}>
      <Icon color={lit ? O.onAction : O.ink2} />
    </Animated.View>
    <Text style={{ fontSize: 12, fontWeight: "600", letterSpacing: 0.96, textTransform: "uppercase", color: O.action }}>{when}</Text>
    <Text style={{ marginTop: 6, marginBottom: 4, fontSize: 17, lineHeight: 20.4, fontWeight: "600", color: O.ink }}>{title}</Text>
    <Text style={{ fontSize: 14, lineHeight: 20.3, color: O.ink2 }}>{body}</Text>
  </View>;
}

export function Trial() {
  const flow = useFlow();
  const billing = useBilling();
  const active = useActive();
  const price = offerFor(billing.offers, flow.plan.id).price;
  const [failed, setFailed] = useState<string | null>(null);
  const calm = useCalm();
  const today = useMemo(() => new Date(), []);
  const [lit, setLit] = useState(0);
  const [h, setH] = useState(0);
  const fill = useSharedValue(0);
  const [open, setOpen] = useState(false);
  const [buy, setBuy] = useState<"idle" | "checking" | "done">("idle");
  useEffect(() => {
    if (!h) return;
    const ts = [setTimeout(() => { fill.value = withTiming(h - 28, { duration: calm ? 0 : 1600, easing: EASE }); }, 450),
      ...[0, 1, 2].map((i) => setTimeout(() => setLit(i + 1), 450 + i * 640))];
    return () => ts.forEach(clearTimeout);
  }, [h, calm, fill]);
  const fillStyle = useAnimatedStyle(() => ({ height: fill.value }));
  const confirm = async () => {
    setBuy("checking"); setFailed(null);
    const result = await billing.buy(flow.plan.id);
    if (result === "bought") { haptic.success(); setBuy("done"); setTimeout(() => { if (active) flow.go("welcome"); }, 650); return; }
    setBuy("idle");
    if (result === "pending") setFailed("Waiting for the store to finish. Your free week starts when it does.");
    else if (result === "failed") setFailed("The store couldn’t start your free week. Nothing was charged. Try again in a moment.");
  };
  // With a real store, its own payment sheet is the confirmation; the sample build shows ours.
  const start = () => { if (billing.mode === "store") void confirm(); else setOpen(true); };
  const plan = flow.plan;
  return <View style={{ flex: 1, backgroundColor: O.canvas }}>
    <TopBar onBack={flow.back} />
    <View style={{ paddingHorizontal: 24 }}>
      <St i={0}><Text accessibilityRole="header" style={[type.h2, { marginTop: 10 }]}>How your free week works</Text></St>
      <View onLayout={(e) => setH(e.nativeEvent.layout.height)} style={{ marginTop: 26, paddingLeft: 44, gap: 26 }}>
        <View style={{ position: "absolute", left: 15, top: 14, bottom: 14, width: 3, borderRadius: 2, backgroundColor: O.outline }} />
        <Animated.View style={[{ position: "absolute", left: 15, top: 14, width: 3, borderRadius: 2, backgroundColor: O.action }, fillStyle]} />
        <St i={1}><Step lit={lit >= 1} Icon={Lock} when={`Today · ${shortDate(today)}`} title="Everything unlocked" body={`Set up ${flow.communeOrDefault}, bring people in, split the first bill.`} /></St>
        <St i={2}><Step lit={lit >= 2} Icon={Bell} when={shortDate(addDays(today, 5))} title="We remind you" body="An email and a notification two days before anything is charged." /></St>
        <St i={3}><Step lit={lit >= 3} Icon={CardIcon} when={shortDate(addDays(today, 7))} title={`${plan.n} starts, ${price} a month`} body={`Cancel in ${STORE} before then and you pay nothing.`} /></St>
      </View>
    </View>
    <View style={{ flex: 1 }} />
    <Foot>
      <St i={4} style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}><Tick size={16} color={O.onSettled} width={2.6} /><Text style={{ fontSize: 14, fontWeight: "500", color: O.onSettled }}>Nothing to pay today</Text></St>
      {failed ? <Text style={{ fontSize: 13, color: O.ink2, textAlign: "center" }}>{failed}</Text> : null}
      <Pill disabled={billing.mode === "store" && buy !== "idle"} label={billing.mode === "store" && buy === "checking" ? "Opening the store" : "Start my free week"} onPress={start} />
    </Foot>
    <Drawer open={open} onClose={() => { if (buy === "idle") setOpen(false); }} label="Confirm your free week">
      <Handle />
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 14 }}>
        <View><Text style={{ fontSize: 20, lineHeight: 24, fontWeight: "600", color: O.ink }}>Confirm your free week</Text><Text style={type.small}>{`Billed through ${STORE}`}</Text></View>
        <CloseX onPress={() => { if (buy === "idle") setOpen(false); }} />
      </View>
      <RowC><View><Text style={{ fontSize: 14.5, fontWeight: "600", color: O.ink }}>{`Commune ${plan.n}`}</Text><Text style={{ fontSize: 12.5, color: O.ink2, marginTop: 2 }}>{`Free for 7 days, then ${price} a month`}</Text></View></RowC>
      <RowC>
        <View style={{ flex: 1 }}><Text style={{ fontSize: 14.5, fontWeight: "600", color: O.ink }}>Today</Text><Text style={{ fontSize: 12.5, color: O.ink2, marginTop: 2 }}>{`Free until ${longDate(addDays(today, 7))}`}</Text></View>
        <Text style={[type.num, { fontWeight: "600", color: O.ink }]}>£0.00</Text>
      </RowC>
      <Pill style={{ marginTop: 10 }} disabled={buy !== "idle"} onPress={() => void confirm()}
        icon={buy === "done" ? <Tick size={20} width={2.8} /> : buy === "checking" ? <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke={O.onAction} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round"><Path d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2" /></Svg> : undefined}
        label={buy === "done" ? "Done" : buy === "checking" ? "Checking" : "Confirm with Face ID"} />
    </Drawer>
  </View>;
}

/* ---------- welcome ---------- */

/** The store the plan is billed through, in a sentence. */
const STORE = Platform.OS === "android" ? "Google Play" : "the App Store";

function welcomePlanLine(name: string, state: PlanState): string {
  if (state.inTrial && state.endsOn) return `${name} free until ${shortDate(new Date(`${state.endsOn}T12:00:00`))}`;
  if (covers(state)) return `${name} started`;
  return `${name} free until ${shortDate(addDays(new Date(), 7))}`;
}

export function Welcome() {
  const flow = useFlow();
  const billing = useBilling();
  const insets = useSafeAreaInsets();
  const m = flow.money.filter(Boolean).length;
  const c = flow.chores.filter(Boolean).length;
  const items = [...(m ? [`${m} bill${m === 1 ? "" : "s"} waiting for ${m === 1 ? "an amount" : "amounts"}`] : []), ...(c ? [`${c} weekly chore${c === 1 ? "" : "s"} set up`] : []), "Join code live for the next hour", ...(billing.mode === "closed" ? [] : [welcomePlanLine(flow.plan.n, billing.state)])];
  return <View style={{ flex: 1, backgroundColor: O.frame }}>
    <Image source={img("jeanphil")} resizeMode="cover" style={FILL} />
    <Shade stops={[[0, "rgba(10,30,70,0.35)"], [0.3, "rgba(0,0,0,0)"], [0.45, "rgba(0,0,0,0)"], [0.72, "rgba(9,14,10,0.7)"], [1, "rgba(9,14,10,0.92)"]]} />
    <View style={{ marginTop: Math.max(insets.top, 20) + 14, paddingHorizontal: 22 }}>
      <St i={0}><Text accessibilityRole="header" style={[type.h1, { fontSize: 44, lineHeight: 45, color: "#fff" }]}>{`You're in, ${flow.first}.`}</Text></St>
    </View>
    <St i={2} style={{ position: "absolute", left: 16, right: 16, bottom: 108 + Math.max(insets.bottom - 20, 0) }}>
      <Glass alpha={0.9} radius={24} style={{ paddingVertical: 16, paddingHorizontal: 18 }}>
        <Text style={{ fontSize: 22, lineHeight: 24, letterSpacing: -0.44, marginBottom: 10, color: O.ink, fontFamily: "DMSans_400Regular" }}>{flow.communeOrDefault}</Text>
        {items.map((t, i) => <Rise key={t} delay={700 + i * 140} from={0} duration={500} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 }}>
          <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: O.settled, alignItems: "center", justifyContent: "center" }}><Tick size={12} color={O.onSettled} width={3.2} /></View>
          <Text style={{ fontSize: 14.5, color: O.ink }}>{t}</Text>
        </Rise>)}
      </Glass>
    </St>
    <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16) + 14 }}>
      <Pill label={`Open ${flow.communeOrDefault}`} onPress={() => flow.go("loading")} />
    </View>
  </View>;
}

/* ---------- loading ---------- */

function Sweep() {
  const calm = useCalm();
  const x = useSharedValue(-1);
  useEffect(() => { if (!calm) x.value = withRepeat(withTiming(3.3, { duration: 1250, easing: EASE }), -1, false); }, [calm, x]);
  const a = useAnimatedStyle(() => ({ transform: [{ translateX: x.value * 52.8 }] }));
  return <View style={{ width: 132, height: 3, borderRadius: 2, backgroundColor: "rgba(245,241,234,0.14)", overflow: "hidden" }}>
    <Animated.View style={[{ position: "absolute", top: 0, bottom: 0, left: 0, width: 52.8, borderRadius: 2, backgroundColor: O.stagePale }, a]} />
  </View>;
}

function Bob({ i, children }: { i: number; children: React.ReactNode }) {
  const calm = useCalm();
  const y = useSharedValue(0);
  useEffect(() => {
    if (calm) return;
    y.value = withDelay(i * 120, withRepeat(withSequence(withTiming(-6, { duration: 360, easing: EASE }), withTiming(0, { duration: 360, easing: EASE }), withTiming(0, { duration: 1080 })), -1, false));
  }, [calm, i, y]);
  const a = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  return <Animated.View style={[{ marginLeft: i ? -8 : 0 }, a]}>{children}</Animated.View>;
}

function Line({ text }: { text: string }) {
  return <Rise key={text} from={8} duration={450} style={StyleSheet.absoluteFill}>
    <Text style={{ fontSize: 15, lineHeight: 20, textAlign: "center", color: "rgba(245,241,234,0.62)", fontFamily: "DMSans_400Regular" }}>{text}</Text>
  </Rise>;
}

export function Loading() {
  const flow = useFlow();
  const lines = useMemo(() => {
    if (flow.mode === "invite") {
      const gl = shuffled(GENERAL_LINES.filter((l) => !CAST_NAMES.some((n) => l.includes(n))));
      return [flow.inv.lines[0], gl[0], flow.inv.lines[1], flow.inv.lines[2]];
    }
    const sl = shuffled(flow.story.lines);
    const gl = shuffled(GENERAL_LINES);
    return [sl[0], gl[0], sl[1], flow.story.sig];
  }, [flow.mode, flow.inv, flow.story]);
  const [i, setI] = useState(0);
  const finishRef = useRef(flow.finish);
  finishRef.current = flow.finish;
  useEffect(() => {
    const t = setTimeout(() => { if (i + 1 >= lines.length) void finishRef.current(); else setI(i + 1); }, 900);
    return () => clearTimeout(t);
  }, [i, lines.length]);
  const you = (flow.name.trim().charAt(0) || "Y").toUpperCase();
  return <View style={{ flex: 1, backgroundColor: O.stage2 }}>
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 28 }}>
      <Wordmark size={46} color="#f5f1ea" />
      <Sweep />
      <View accessibilityLiveRegion="polite" style={{ height: 20, width: 280 }}><Line text={lines[i]} /></View>
    </View>
    <View style={{ flexDirection: "row", justifyContent: "center", paddingBottom: 60 }}>
      {flow.mode === "invite"
        ? [...flow.inv.people.map((n, k) => <Bob key={n} i={k}><Ini name={n} i={k} size={30} style={{ borderWidth: 2.5, borderColor: O.stage2 }} /></Bob>),
          <Bob key="you" i={flow.inv.people.length}><YouAv size={30} initial={you} style={{ borderWidth: 2.5, borderColor: O.stage2 }} /></Bob>]
        : (["maya", "jp", "theo", "ama", "leo"] as const).map((k, n) => <Bob key={k} i={n}><Av who={k} size={30} ring={O.stage2} /></Bob>)}
    </View>
  </View>;
}
