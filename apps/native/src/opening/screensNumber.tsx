/**
 * Confirming a number. Every new account has one real person behind it,
 * checked by a number, and housemates who have that number can find each
 * other (Edem, 22 Dec 2026). The main way is one WhatsApp message the person
 * sends Commune, written for them with a one-time code in it: WhatsApp says
 * which number it came from, so nothing is typed and nothing is paid for. A
 * texted code is there for people without WhatsApp.
 *
 * The same screen signs people up, signs them back in, and confirms the
 * number of an account made by email, Apple or Google.
 */
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Linking, View } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { Text } from "../ui/text";
import { haptic } from "../ui/motion";
import { failure, useApp } from "../state";
import type { WhatsAppStart } from "../lib/backend";
import { CODE_MINUTES, TRIES_PER_HOUR, clockTime, minutesLeft, shownNumber, spacedCode } from "../lib/whatsapp";
import { nextAccountStep, useActive, useFlow } from "./flow";
import { Foot, LinkBtn, O, Pill, St, Tick, TopBar, type } from "./ui";

/** A speech bubble: WhatsApp's own mark is theirs, so Commune draws a plain one. */
export const Bubble = ({ size = 20, color = O.onAction }: { size?: number; color?: string }) =>
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M20.5 11.6a8.4 8.4 0 01-12.3 7.4L3.5 20.5l1.5-4.5a8.4 8.4 0 1115.5-4.4z" /><Path d="M9 10.5h6M9 13.5h4" />
  </Svg>;
const Lock = () => <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={O.ink2} strokeWidth={2} strokeLinecap="round"><Rect x={5} y={11} width={14} height={9} rx={2} /><Path d="M8 11V8a4 4 0 018 0v3" /></Svg>;
const People = () => <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={O.ink2} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
  <Circle cx={9} cy={8} r={3.2} /><Path d="M3 19c.6-3.2 3-5 6-5s5.4 1.8 6 5" /><Path d="M15.5 5.2a3 3 0 010 5.6M17.5 14.4c1.8.6 3 2.2 3.5 4.6" />
</Svg>;

function Head({ title, lede, i = 0 }: { title: string; lede: string; i?: number }) {
  return <View style={{ paddingHorizontal: 24 }}>
    <St i={i}><Text accessibilityRole="header" style={[type.h2, { marginTop: 14 }]}>{title}</Text></St>
    <St i={i + 1}><Text style={type.lede}>{lede}</Text></St>
  </View>;
}
const Card = ({ children, style }: { children: React.ReactNode; style?: object }) =>
  <View style={[{ marginHorizontal: 24, marginTop: 26, backgroundColor: O.surface, borderRadius: 18, borderWidth: 1, borderColor: O.outline2, padding: 18 }, style]}>{children}</View>;
const Note = ({ icon, children }: { icon: React.ReactNode; children: string }) =>
  <View style={{ flexDirection: "row", gap: 8, marginHorizontal: 24, marginTop: 14, alignItems: "flex-start" }}>
    <View style={{ marginTop: 2 }}>{icon}</View><Text style={[type.small, { flex: 1 }]}>{children}</Text>
  </View>;
function Problem({ text }: { text: string }) {
  return text ? <Text accessibilityLiveRegion="polite" style={{ fontSize: 14, lineHeight: 20, color: O.attention, marginTop: 12, marginHorizontal: 24 }}>{text}</Text> : null;
}

/** Shown once, to people who started with email, Apple or Google: why Commune asks for a number. */
export function ConfirmNumber() {
  const flow = useFlow();
  const byText = () => { flow.set({ phone: "" }); flow.go("phone"); };
  return <View style={{ flex: 1, backgroundColor: O.canvas }}>
    <TopBar onBack={flow.back} />
    <Head title="Confirm your number" lede="Every Commune account has one real person behind it, and a number is how we check. Housemates who have your number can find you too." />
    <St i={2}><Note icon={<Lock />}>We only use it to check it's you and to help people who have it find you. Never for marketing.</Note></St>
    <View style={{ flex: 1 }} />
    <Foot>
      {flow.ways.whatsapp
        ? <>
          <Pill label="Confirm with WhatsApp" icon={<Bubble />} onPress={() => { flow.set({ waFor: "confirm" }); flow.go("whatsapp"); }} />
          {flow.ways.number ? <LinkBtn text="No WhatsApp? Text me a code instead" onPress={byText} /> : null}
        </>
        : <Pill label="Text me a code" onPress={byText} />}
    </Foot>
  </View>;
}

type State = "starting" | "failed" | "send" | "waiting" | "confirmed" | "taken" | "unknown" | "expired" | "limited";

export function WhatsApp() {
  const flow = useFlow();
  const active = useActive();
  const { backend, refresh } = useApp();
  const purpose = flow.waFor;
  const [start, setStart] = useState<WhatsAppStart | null>(null);
  const [state, setState] = useState<State>("starting");
  const [phone, setPhone] = useState("");
  const [until, setUntil] = useState("");
  const [problem, setProblem] = useState("");
  const [now, setNow] = useState(() => Date.now());

  const begin = useCallback(async () => {
    setState("starting"); setProblem(""); setStart(null);
    try {
      if (!backend.startWhatsApp) throw new Error("WhatsApp isn’t available in this build.");
      setStart(await backend.startWhatsApp(purpose));
      setNow(Date.now());
      setState("send");
    } catch (cause) { setProblem(failure(cause, "Commune couldn’t make a code. Try again.")); setState("failed"); }
  }, [backend, purpose]);
  useEffect(() => { void begin(); }, [begin]);

  // While waiting, look for the message every two seconds.
  useEffect(() => {
    if (state !== "waiting" || !start || !backend.checkWhatsApp) return;
    const check = backend.checkWhatsApp.bind(backend);
    let stopped = false;
    let looking = false;
    const look = async () => {
      if (looking) return;
      looking = true;
      try {
        const seen = await check(start.code);
        if (stopped || !active) return;
        setNow(Date.now());
        if (seen.status === "waiting") return;
        if (seen.status === "confirmed") {
          haptic.success();
          setPhone(seen.phone);
          // A sign-in, or a sign-up from a number that already has an account: straight in.
          if (purpose === "signin" || (purpose === "signup" && !seen.fresh)) {
            if (flow.backendMode === "server") await refresh();
            flow.set({ returning: true, phoneConfirmed: seen.phone });
            flow.go("loading");
            return;
          }
          if (purpose === "signup" && flow.backendMode === "server") await refresh();
          flow.set({ phoneConfirmed: seen.phone });
          setState("confirmed");
          return;
        }
        if (seen.status === "taken" || seen.status === "unknown") setPhone(seen.phone);
        if (seen.status === "limited") setUntil(seen.until);
        setState(seen.status);
      } catch { /* a missed look is tried again two seconds later */ } finally { looking = false; }
    };
    void look();
    const timer = setInterval(() => void look(), 2000);
    return () => { stopped = true; clearInterval(timer); };
  }, [state, start, backend, purpose, active, flow, refresh]);

  const open = async () => {
    if (!start) return;
    setProblem("");
    // The demo has no business number to message, so it only shows the wait.
    if (flow.backendMode === "server") {
      try { await Linking.openURL(start.link); } catch { setProblem("WhatsApp didn’t open. Is it on this phone?"); return; }
    }
    setState("waiting");
  };
  const byText = () => { flow.set({ phone: "" }); flow.go("phone"); };
  const byEmail = () => { flow.set(flow.returning || purpose === "signin" ? { returning: true } : { startedWith: "email" }); flow.go("email"); };
  const carryOn = () => flow.go(nextAccountStep({ ...flow, phoneConfirmed: phone || flow.phoneConfirmed }, flow.ways));
  const shown = phone ? shownNumber(phone) : "";
  const forWhat = purpose === "signin" ? "sign-in" : purpose === "confirm" ? "account" : "sign-up";

  if (state === "confirmed") {
    return <View style={{ flex: 1, backgroundColor: O.canvas }}>
      <TopBar />
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32 }}>
        <St i={0}><View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: O.action, alignItems: "center", justifyContent: "center" }}><Tick size={40} width={3.2} /></View></St>
        <St i={1}><Text accessibilityRole="header" style={[type.h2, { marginTop: 26, textAlign: "center" }]}>{purpose === "confirm" ? "Number confirmed" : "You're in"}</Text></St>
        <St i={2}><Text style={[type.lede, { textAlign: "center" }]}>Your number is the one your WhatsApp uses:</Text></St>
        <St i={3}><Text style={[type.num, { fontSize: 22, fontWeight: "600", color: O.ink, marginTop: 10 }]}>{shown}</Text></St>
      </View>
      <Foot><Pill label="Continue" onPress={carryOn} /></Foot>
    </View>;
  }

  if (state === "taken") {
    return <View style={{ flex: 1, backgroundColor: O.canvas }}>
      <TopBar onBack={flow.back} />
      <Head title="This number has another account" lede={`${shown} already signs in to Commune. Each number has one account and one free week.`} />
      <View style={{ flex: 1 }} />
      <Foot>
        <Pill label="Sign in to that account" onPress={() => { flow.set({ returning: true, waFor: "signin" }); flow.go("signin"); }} />
        {flow.ways.number ? <LinkBtn text="Use a different number" onPress={byText} /> : null}
      </Foot>
    </View>;
  }

  if (state === "unknown") {
    return <View style={{ flex: 1, backgroundColor: O.canvas }}>
      <TopBar onBack={flow.back} />
      <Head title="No account uses this number" lede={`${shown} hasn't been used to sign up. Sign in with your email, or make an account.`} />
      <View style={{ flex: 1 }} />
      <Foot>
        <Pill label="Use my email instead" onPress={byEmail} />
        <LinkBtn text="Make an account" onPress={() => { flow.set({ returning: false, startedWith: "whatsapp", waFor: "signup" }); }} />
      </Foot>
    </View>;
  }

  if (state === "expired" || state === "limited" || state === "failed") {
    const title = state === "expired" ? "That code ran out" : state === "limited" ? "Too many tries for now" : "Commune couldn't make a code";
    const lede = state === "expired" ? `Codes last ${CODE_MINUTES} minutes. Make a new one and send that instead.`
      : state === "limited" ? `To keep accounts safe, a number gets ${TRIES_PER_HOUR} tries an hour. You can try again after ${clockTime(until)}.`
      : problem;
    return <View style={{ flex: 1, backgroundColor: O.canvas }}>
      <TopBar onBack={flow.back} />
      <Head title={title} lede={lede} />
      <View style={{ flex: 1 }} />
      <Foot>
        {state === "limited"
          ? (flow.ways.number ? <Pill label="Text me a code instead" onPress={byText} /> : null)
          : <Pill label={state === "expired" ? "Make a new code" : "Try again"} onPress={() => void begin()} />}
        {purpose !== "confirm" ? <LinkBtn text="Use email instead" onPress={byEmail} /> : null}
      </Foot>
    </View>;
  }

  const waiting = state === "waiting";
  const left = start ? minutesLeft(start.expiresAt, now) : CODE_MINUTES;
  return <View style={{ flex: 1, backgroundColor: O.canvas }}>
    <TopBar onBack={flow.back} />
    {waiting
      ? <Head title="Waiting for your message" lede="It usually takes a few seconds once you've pressed send." />
      : <Head title={purpose === "signin" ? "Sign in with one message" : "Send us one message"} lede="WhatsApp opens with it written for you. Press send, then come back here." />}
    {waiting && start
      ? <St i={2}><Card style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <ActivityIndicator color={O.action} />
        <View style={{ flex: 1 }}>
          <Text style={[type.num, { fontSize: 15, fontWeight: "600", color: O.ink }]}>{`Looking for code ${spacedCode(start.code)}`}</Text>
          <Text style={[type.small, type.num, { marginTop: 2 }]}>{left === 1 ? "1 minute left" : `${left} minutes left`}</Text>
        </View>
      </Card></St>
      : <St i={2}><Card>
        <Text style={[type.eyebrow, { color: O.ink2 }]}>Your message</Text>
        {start
          ? <View style={{ alignSelf: "flex-start", marginTop: 12, backgroundColor: O.pale, borderRadius: 14, borderTopLeftRadius: 4, paddingVertical: 10, paddingHorizontal: 14 }}>
            <Text style={{ fontSize: 15, lineHeight: 21, color: O.onSettled }}>{start.message}</Text>
          </View>
          : <ActivityIndicator color={O.action} style={{ marginTop: 14, alignSelf: "flex-start" }} />}
      </Card></St>}
    {waiting ? null : <>
      <St i={3}><Note icon={<Lock />}>{`The code works once, for ${CODE_MINUTES} minutes, and only for this ${forWhat}.`}</Note></St>
      {purpose === "signup" ? <St i={4}><Note icon={<People />}>This confirms your number: one real person per account, and housemates who have it can find you.</Note></St> : null}
    </>}
    <Problem text={problem} />
    <View style={{ flex: 1 }} />
    <Foot>
      {waiting
        ? <Pill kind="light" label="Open WhatsApp again" icon={<Bubble color={O.ink} />} onPress={() => void open()} />
        : <Pill label="Open WhatsApp" icon={<Bubble />} disabled={!start} onPress={() => void open()} />}
      {flow.ways.number
        ? <LinkBtn text={waiting ? "Text me a code instead" : "No WhatsApp? Text me a code instead"} onPress={byText} />
        : purpose !== "confirm" ? <LinkBtn text="Use email instead" onPress={byEmail} /> : null}
    </Foot>
  </View>;
}
