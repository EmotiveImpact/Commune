import { useState, type ReactNode, type Ref } from "react";
import { Pressable, StyleSheet, View, type TextInput as RNTextInput } from "react-native";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { longDate, money, parseAmount, shortDate } from "../lib/format";
import { typedAmount } from "../lib/keypad";
import type { CurrencyCode } from "../lib/types";
import { monthGrid, monthStart, shiftMonth } from "../lib/month";
import { Text, TextInput } from "./text";
import { Avatar, FITTED, T } from "./kit";
import { PressScale, haptic, useCalm } from "./motion";
import { radius, useTheme } from "./theme";

/** A sheet's heading with its close button, as in the record and invite sheets. */
export function SheetHead({ title, sub, onClose, left }: { title: string; sub?: string; onClose(): void; left?: ReactNode }) {
  const { c } = useTheme();
  return <View style={{ flexDirection: "row", alignItems: left ? "center" : "flex-start", gap: 12 }}>
    {left}
    <View style={{ flex: 1, minWidth: 0 }}>
      <T kind="title" accessibilityRole="header">{title}</T>
      {sub ? <T kind="body" muted>{sub}</T> : null}
    </View>
    <PressScale scaleTo={0.9} accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={8}
      style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}>
      <X size={18} color={c.ink} />
    </PressScale>
  </View>;
}

/** A sheet whose subject has gone (paid, removed, or another commune): the same top as every sheet, and one line on why. */
export function SheetGone({ title, body, onClose }: { title: string; body?: string; onClose(): void }) {
  return <View style={[FITTED, { padding: 20, paddingTop: 12, gap: 10 }]}>
    <SheetHead title={title} onClose={onClose} />
    {body ? <T kind="body" muted>{body}</T> : null}
  </View>;
}

/** A labelled text box. */
export function Field({ label, value, onChange, placeholder, multiline, max = 80, autoFocus, keyboardType, note, plain }: {
  label: string; value: string; onChange(value: string): void; placeholder?: string; multiline?: boolean; max?: number; autoFocus?: boolean;
  keyboardType?: "default" | "decimal-pad" | "email-address" | "phone-pad"; note?: string;
  /** Typed exactly as written: passwords, codes and emails get no capital and no autocorrect. */
  plain?: boolean;
}) {
  const { c, dark } = useTheme();
  return <View style={{ gap: 6 }}>
    <T kind="label" style={{ fontWeight: "600" }}>{label}</T>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} maxLength={max} placeholder={placeholder} placeholderTextColor={c.ink2}
      multiline={multiline} autoFocus={autoFocus} keyboardType={keyboardType} keyboardAppearance={dark ? "dark" : "light"}
      autoCapitalize={plain ? "none" : undefined} autoCorrect={plain ? false : undefined} spellCheck={plain ? false : undefined}
      style={{ minHeight: multiline ? 96 : 48, paddingVertical: multiline ? 12 : 0, textAlignVertical: multiline ? "top" : "center", borderRadius: radius.control, borderWidth: 1, borderColor: c.outline, backgroundColor: c.surface, paddingHorizontal: 14, fontSize: 16, color: c.ink }} />
    {note ? <T kind="note" muted>{note}</T> : null}
  </View>;
}

/** A row of choice chips; one chosen (radio) or several (checkbox). */
export function Chips<V extends string>({ label, options, chosen, onPick, many, note }: {
  label: string; options: Array<[NoInfer<V>, string]>; chosen: V[]; onPick(value: V): void; many?: boolean; note?: ReactNode;
}) {
  const { c } = useTheme();
  return <View style={{ gap: 8 }}>
    {label ? <T kind="label" style={{ fontWeight: "600" }}>{label}</T> : null}
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {options.map(([value, text]) => {
        const on = chosen.includes(value);
        return <PressScale key={value} accessibilityRole={many ? "checkbox" : "radio"} accessibilityState={many ? { checked: on } : { selected: on }} onPress={() => onPick(value)}
          hitSlop={{ top: 4, bottom: 4 }} style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, justifyContent: "center", backgroundColor: on ? c.ink : c.surface, borderWidth: 1, borderColor: on ? c.ink : c.outline }}>
          <Text style={{ fontSize: 13.5, fontWeight: "500", color: on ? c.canvas : c.ink }}>{text}</Text>
        </PressScale>;
      })}
    </View>
    {note ? <T kind="note" muted>{note}</T> : null}
  </View>;
}

/**
 * Date choices: the quick chips, then "Pick a date", which opens a full month
 * calendar under the chips. A date picked there shows as its own chosen chip.
 * Pass "" as a value for "No due date" style options.
 */
export function DateChips({ label, options, chosen, onPick, min, max }: {
  label: string; options: Array<[string, string]>; chosen: string; onPick(value: string): void; min?: string; max?: string;
}) {
  const { c } = useTheme();
  const calm = useCalm();
  const [open, setOpen] = useState(false);
  const preset = options.some(([value]) => value === chosen);
  const [month, setMonth] = useState(() => monthStart(chosen || min || options.find(([value]) => value)?.[0] || new Date().toISOString().slice(0, 10)));
  const chip = (key: string, text: string, on: boolean, onPress: () => void, icon?: ReactNode) =>
    <PressScale key={key} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={onPress}
      hitSlop={{ top: 4, bottom: 4 }} style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: on ? c.ink : c.surface, borderWidth: 1, borderColor: on ? c.ink : c.outline }}>
      {icon}<Text style={{ fontSize: 13.5, fontWeight: "500", color: on ? c.canvas : c.ink }}>{text}</Text>
    </PressScale>;
  const pickedText = !preset && chosen ? shortDate(chosen) : "Pick a date";
  const weeks = monthGrid(month);
  const monthName = longDate(month).split(" ").slice(2).join(" ");
  const year = month.slice(0, 4);
  return <View style={{ gap: 8 }}>
    <T kind="label" style={{ fontWeight: "600" }}>{label}</T>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {options.map(([value, text]) => chip(value || "none", text, chosen === value, () => { onPick(value); setOpen(false); }))}
      {chip("pick", pickedText, (!preset && !!chosen) || open, () => { haptic.select(); setOpen((now) => !now); },
        <CalendarDays size={15} color={(!preset && !!chosen) || open ? c.canvas : c.ink} />)}
    </View>
    {open ? <Animated.View entering={calm ? undefined : FadeIn.duration(180)} accessibilityLabel="Calendar"
      style={{ marginTop: 4, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: c.outline, backgroundColor: c.surface, gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={8} onPress={() => setMonth(shiftMonth(month, -1))}
          style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}><ChevronLeft size={20} color={c.ink} /></Pressable>
        <T kind="strong" accessibilityRole="header" style={{ flex: 1, textAlign: "center" }}>{monthName} {year}</T>
        <Pressable accessibilityRole="button" accessibilityLabel="Next month" hitSlop={8} onPress={() => setMonth(shiftMonth(month, 1))}
          style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}><ChevronRight size={20} color={c.ink} /></Pressable>
      </View>
      <View style={{ flexDirection: "row" }}>
        {["M", "T", "W", "T", "F", "S", "S"].map((day, i) => <Text key={i} maxFontSizeMultiplier={1} style={{ flex: 1, textAlign: "center", fontSize: 11.5, fontWeight: "600", color: c.ink2 }}>{day}</Text>)}
      </View>
      {weeks.map((week, w) => <View key={w} style={{ flexDirection: "row" }}>
        {week.map((iso, d) => {
          if (!iso) return <View key={d} style={{ flex: 1, height: 42 }} />;
          const on = iso === chosen;
          const isToday = iso === new Date().toISOString().slice(0, 10);
          const off = (!!min && iso < min) || (!!max && iso > max);
          return <Pressable key={d} disabled={off} accessibilityRole="button" accessibilityState={{ selected: on, disabled: off }} accessibilityLabel={longDate(iso)}
            onPress={() => { haptic.select(); onPick(iso); setOpen(false); }}
            style={{ flex: 1, height: 42, alignItems: "center", justifyContent: "center" }}>
            <View style={{ width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.ink : "transparent", borderWidth: isToday && !on ? 1.5 : 0, borderColor: c.action }}>
              <Text maxFontSizeMultiplier={1.1} style={{ fontSize: 15, fontWeight: on || isToday ? "600" : "400", color: on ? c.canvas : off ? c.outline : c.ink, fontVariant: ["tabular-nums"] }}>{Number(iso.slice(8))}</Text>
            </View>
          </Pressable>;
        })}
      </View>)}
    </Animated.View> : null}
  </View>;
}

/** The big centred amount (v7 `.amt`, DM Sans 500 44/48), grey while there is nothing to show. */
export function BigAmount({ text, empty, label }: { text: string; empty?: boolean; label?: string }) {
  const { c } = useTheme();
  return <Text accessibilityLabel={label} accessibilityLiveRegion="polite" numberOfLines={1} adjustsFontSizeToFit
    style={{ fontSize: 44, lineHeight: 48, fontWeight: "500", letterSpacing: -1.3, textAlign: "center", fontVariant: ["tabular-nums"], color: empty ? c.ink2 : c.ink }}>{text}</Text>;
}

/**
 * The big amount, typed on the phone's own number keyboard. The figure shows
 * the money as it is typed; the field that takes the keys lies unseen over it,
 * so tapping the figure brings the keyboard up. Used wherever a sheet asks for
 * one amount (Add a bill, Tell them you've paid), so they all type the same way.
 */
export function AmountField({ value, onChange, currency, label, hint, autoFocus, inputRef }: {
  value: string; onChange(value: string): void; currency: CurrencyCode; label: string; hint?: ReactNode; autoFocus?: boolean; inputRef?: Ref<RNTextInput>;
}) {
  const { dark } = useTheme();
  const minor = parseAmount(value);
  return <View style={{ alignItems: "center", gap: 2 }}>
    <BigAmount text={money(minor ?? 0, currency)} empty={!minor} />
    {hint}
    <TextInput ref={inputRef} accessibilityLabel={label} accessibilityHint="Type the amount" value={value} onChangeText={(text) => onChange(typedAmount(text))}
      autoFocus={autoFocus} keyboardType="decimal-pad" inputMode="decimal" keyboardAppearance={dark ? "dark" : "light"}
      caretHidden contextMenuHidden selection={{ start: value.length, end: value.length }}
      style={[StyleSheet.absoluteFill, { opacity: 0, color: "transparent" }]} />
  </View>;
}

/** A person as a pill: a 28 px avatar in a 38 px chip. A chip that is off sits at half strength. */
export function PersonChip({ name, label, on, onPress, many, detail }: {
  name: string; label: string; on: boolean; onPress(): void; many?: boolean; detail?: string;
}) {
  const { c } = useTheme();
  return <PressScale accessibilityRole={many ? "checkbox" : "radio"} accessibilityState={many ? { checked: on } : { selected: on }}
    accessibilityLabel={detail ? `${label}, ${detail}` : label} onPress={onPress}
    style={{ height: 38, paddingLeft: 5, paddingRight: 14, borderRadius: 19, flexDirection: "row", alignItems: "center", gap: 8, opacity: on ? 1 : 0.5,
      backgroundColor: c.surface, borderWidth: 1, borderColor: on ? c.ink : c.outline }}>
    <Avatar name={name} size={28} />
    <Text style={{ fontSize: 13.5, fontWeight: "500", color: c.ink }}>{label}</Text>
    {detail ? <Text style={{ fontSize: 13.5, color: c.ink2, fontVariant: ["tabular-nums"] }}>{detail}</Text> : null}
  </PressScale>;
}

/** A labelled group of person chips. */
export function People({ label, children }: { label: string; children: ReactNode }) {
  return <View style={{ gap: 8 }}>
    <T kind="label" style={{ fontWeight: "600" }}>{label}</T>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{children}</View>
  </View>;
}

