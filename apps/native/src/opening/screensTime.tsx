/**
 * Your time back: what keeping the shared money and chores straight costs one
 * person by hand, from what was picked on the "What do you share" screen.
 * Shown after reminders and before the plans, to people starting a commune.
 * The numbers are an estimate and the screen says how it was made
 * (src/lib/timeBack.ts).
 */
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { Text } from "../ui/text";
import { PressScale, haptic, useCalm } from "../ui/motion";
import { LATE_SHARE, STEP_MINUTES, hoursOf, inWorkingTime, shortTime, timeBack } from "../lib/timeBack";
import { useFlow } from "./flow";
import { picked, SHARES } from "./shares";
import { CloseX, Drawer, Foot, Handle, LinkBtn, O, Pill, RowC, St, TopBar, type } from "./ui";

const SPANS = [1, 3, 5] as const;
type Span = (typeof SPANS)[number];
const SPAN_WORD: Record<Span, string> = { 1: "A year", 3: "Three years", 5: "Five years" };
const MIN_PEOPLE = 2;
const MAX_PEOPLE = 15;

/** Counts up to a number when it first shows and whenever it changes. Still for reduced motion. */
function useCountUp(target: number): number {
  const calm = useCalm();
  const [shown, setShown] = useState(calm ? target : 0);
  const from = useRef(calm ? target : 0);
  useEffect(() => {
    if (calm) { setShown(target); from.current = target; return; }
    const start = from.current;
    const began = Date.now();
    const length = 900;
    let frame = 0;
    const step = () => {
      const t = Math.min(1, (Date.now() - began) / length);
      const eased = 1 - Math.pow(1 - t, 3);
      const v = Math.round(start + (target - start) * eased);
      setShown(v);
      from.current = v;
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, calm]);
  return shown;
}

function Sign({ plus, color }: { plus: boolean; color: string }) {
  return <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.6} strokeLinecap="round">
    <Path d={plus ? "M12 5v14M5 12h14" : "M5 12h14"} />
  </Svg>;
}

function Round({ plus, disabled, onPress }: { plus: boolean; disabled: boolean; onPress(): void }) {
  return <PressScale accessibilityRole="button" accessibilityLabel={plus ? "One more person" : "One person fewer"} accessibilityState={{ disabled }} disabled={disabled}
    hitSlop={8} onPress={() => { haptic.select(); onPress(); }}
    style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: O.outline, backgroundColor: O.surface, opacity: disabled ? 0.35 : 1 }}>
    <Sign plus={plus} color={O.ink} />
  </PressScale>;
}

function Spans({ value, onChange }: { value: Span; onChange(s: Span): void }) {
  return <View accessibilityRole="radiogroup" accessibilityLabel="Over how long" style={{ flexDirection: "row", padding: 4, borderRadius: 999, backgroundColor: O.recessed, marginTop: 18 }}>
    {SPANS.map((s) => {
      const on = s === value;
      return <Pressable key={s} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => { haptic.select(); onChange(s); }}
        style={{ flex: 1, height: 36, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: on ? O.surface : "transparent",
          shadowColor: O.shadow, shadowOpacity: on ? 0.08 : 0, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } }}>
        <Text style={{ fontSize: 14, fontWeight: on ? "600" : "500", color: on ? O.ink : O.ink2 }}>{s === 1 ? "1 year" : `${s} years`}</Text>
      </Pressable>;
    })}
  </View>;
}

function Part({ label, minutes }: { label: string; minutes: number }) {
  return <View style={{ flexDirection: "row", alignItems: "center", paddingVertical: 13, borderTopWidth: 1, borderTopColor: O.outline2 }}>
    <Text style={{ flex: 1, fontSize: 14, color: O.ink }} numberOfLines={1}>{label}</Text>
    <Text style={[type.num, { fontSize: 14, fontWeight: "600", color: O.ink }]}>{shortTime(minutes)}</Text>
  </View>;
}

export function TimeBackScreen() {
  const flow = useFlow();
  const [span, setSpan] = useState<Span>(1);
  const [how, setHow] = useState(false);
  const bills = picked(SHARES[flow.kind].money, flow.money);
  const chores = flow.chores.filter(Boolean).length;
  const people = flow.household;
  const year = timeBack({ bills, chores, people });
  // The yearly figure times the years, so 16 a year reads as 48 over three.
  const hours = hoursOf(year.total) * span;
  const shown = useCountUp(hours);
  const equals = inWorkingTime(hours);
  const nothing = year.total === 0;
  const billTimes = year.split / STEP_MINUTES.split;
  const setPeople = (n: number) => flow.set({ household: Math.min(MAX_PEOPLE, Math.max(MIN_PEOPLE, n)) });

  return <View style={{ flex: 1, backgroundColor: O.canvas }}>
    <TopBar onBack={flow.back} />
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 12 }} showsVerticalScrollIndicator={false}>
      <St i={0}><Text accessibilityRole="header" style={[type.h2, { marginTop: 10 }]}>
        {nothing ? "Your time back starts with what you share." : `${SPAN_WORD[span]} of nobody being the one who asks.`}
      </Text></St>

      {nothing ? <St i={1}>
        <Text style={type.lede}>Nothing is picked to split yet, so there is nothing to count. Pick a bill or a chore and we will show the hours Commune saves you.</Text>
        <LinkBtn text="Pick what you share" color={O.action} style={{ alignItems: "flex-start", paddingHorizontal: 0, marginTop: 6 }} onPress={() => flow.backTo("shares")} />
      </St> : <>
        <St i={1} style={{ marginTop: 22 }}>
          <View accessible accessibilityLabel={`About ${hours} hours back${span === 1 ? " a year" : ` over ${span} years`}`} style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}>
            <Text style={[type.num, { fontSize: 84, lineHeight: 84, fontWeight: "300", letterSpacing: -3.4, color: O.ink }]}>{shown}</Text>
            <View style={{ paddingBottom: 9 }}>
              <Text style={{ fontSize: 20, lineHeight: 22, fontWeight: "600", color: O.ink }}>{hours === 1 ? "hour" : "hours"}</Text>
              <Text style={{ fontSize: 14, lineHeight: 18, color: O.ink2 }}>{span === 1 ? "back every year" : `back over ${span} years`}</Text>
            </View>
          </View>
          {equals ? <Text style={{ marginTop: 8, fontSize: 15, fontWeight: "600", color: O.action }}>{equals}</Text> : null}
        </St>
        <St i={2}><Spans value={span} onChange={setSpan} /></St>

        <St i={3} style={{ marginTop: 18, backgroundColor: O.surface, borderRadius: 18, borderWidth: 1, borderColor: O.outline2, paddingHorizontal: 16 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12 }}>
            <Text style={{ flex: 1, fontSize: 15, fontWeight: "600", color: O.ink }}>{`${people} of you`}</Text>
            <Round plus={false} disabled={people <= MIN_PEOPLE} onPress={() => setPeople(people - 1)} />
            <Round plus disabled={people >= MAX_PEOPLE} onPress={() => setPeople(people + 1)} />
          </View>
          {year.split ? <Part label={`Working out ${billTimes * span} bills`} minutes={year.split * span} /> : null}
          {year.check ? <Part label="Checking who has paid" minutes={year.check * span} /> : null}
          {year.ask ? <Part label="Asking again" minutes={year.ask * span} /> : null}
          {year.chores ? <Part label={`Whose turn, ${chores} chore${chores === 1 ? "" : "s"}`} minutes={year.chores * span} /> : null}
        </St>

        <St i={4}><LinkBtn text="How we worked this out" color={O.ink2} size={14} style={{ marginTop: 4 }} onPress={() => setHow(true)} /></St>
      </>}
    </ScrollView>
    <Foot><Pill label="Continue" onPress={() => flow.go("plans")} /></Foot>

    <Drawer open={how} onClose={() => setHow(false)} label="How we worked this out">
      <Handle />
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
        <View style={{ flex: 1, paddingRight: 12 }}>
          <Text style={{ fontSize: 20, lineHeight: 24, fontWeight: "600", color: O.ink }}>How we worked this out</Text>
          <Text style={[type.small, { marginTop: 2 }]}>An estimate of the time one person spends doing it by hand.</Text>
        </View>
        <CloseX onPress={() => setHow(false)} />
      </View>
      <RowC><Text style={{ flex: 1, fontSize: 14, color: O.ink }}>Working out a bill and telling everyone</Text><Text style={{ fontSize: 14, fontWeight: "600", color: O.ink }}>{`${STEP_MINUTES.split} min`}</Text></RowC>
      <RowC><Text style={{ flex: 1, fontSize: 14, color: O.ink }}>Checking one person has paid</Text><Text style={{ fontSize: 14, fontWeight: "600", color: O.ink }}>1½ min</Text></RowC>
      <RowC><Text style={{ flex: 1, fontSize: 14, color: O.ink }}>{`Asking again, twice, for ${Math.round(LATE_SHARE * 10)} in 10 people`}</Text><Text style={{ fontSize: 14, fontWeight: "600", color: O.ink }}>{`${STEP_MINUTES.ask} min`}</Text></RowC>
      <RowC><Text style={{ flex: 1, fontSize: 14, color: O.ink }}>Sorting whose turn a chore is, weekly</Text><Text style={{ fontSize: 14, fontWeight: "600", color: O.ink }}>{`${STEP_MINUTES.chore} min`}</Text></RowC>
      <Text style={[type.small, { marginTop: 6 }]}>{"41% of people in house shares have had to chase a housemate for money (Chored, 1,000+ sharers). People who ask usually ask twice before it comes (VibePay). Rent counts 12 times a year, council tax 10, a weekly food shop 52."}</Text>
    </Drawer>
  </View>;
}

