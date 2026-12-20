import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Line, Path } from "react-native-svg";
import type { BillPerson } from "../lib/derive";
import { money } from "../lib/format";
import type { CurrencyCode } from "../lib/types";
import { Marked, personTone, personWords, spoken } from "./billpeople";
import { Avatar, T } from "./kit";
import { Text } from "./text";
import { useTheme } from "./theme";

const TEETH = 24;
const EDGE = `M0 0 H240 ${Array.from({ length: TEETH }, (_, i) => `L${240 - i * 10 - 5} 9 L${240 - (i + 1) * 10} 0`).join(" ")} Z`;

/** A paper slip: square-cornered at the foot, with a torn edge instead of a border. */
export function Receipt({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return <View>
    <View style={[{ backgroundColor: c.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 20, paddingHorizontal: 20, paddingBottom: 14, gap: 6 }, style]}>{children}</View>
    <Svg width="100%" height={10} viewBox="0 0 240 10" preserveAspectRatio="none"><Path d={EDGE} fill={c.surface} /></Svg>
  </View>;
}

/** A dotted rule, drawn rather than bordered so it stays dotted on iPhone. */
export function Dashes({ gap = 10 }: { gap?: number }) {
  const { c } = useTheme();
  return <View style={{ marginVertical: gap }}>
    <Svg width="100%" height={2}><Line x1="0" y1="1" x2="100%" y2="1" stroke={c.outline} strokeWidth={1.2} strokeDasharray="4 4" /></Svg>
  </View>;
}

/** The till's stamp once everyone has paid back. */
export function Stamp({ text = "ALL SQUARE" }: { text?: string }) {
  const { c } = useTheme();
  return <View accessibilityLabel="All square" style={{ transform: [{ rotate: "-6deg" }], borderWidth: 2, borderColor: c.action, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 3, alignSelf: "center" }}>
    <Text style={{ color: c.action, fontSize: 12, lineHeight: 16, fontWeight: "700", letterSpacing: 1.2 }}>{text}</Text>
  </View>;
}

/** One line of the receipt: a face with its mark, the name, what they've done, and their part of the total. */
export function ReceiptLine({ person, payer, currency, payerName }: {
  person?: BillPerson; payer?: { name: string; fullName: string; shareMinor: number; words: string }; currency: CurrencyCode; payerName: string;
}) {
  const { c } = useTheme();
  const name = person ? person.name : payer?.name ?? "";
  const words = person ? personWords(person, payerName) : payer?.words ?? "";
  const amount = person ? (person.state === "paid" ? person.amountMinor : person.leftMinor) : payer?.shareMinor ?? 0;
  const quiet = !person || person.state === "paid";
  return <View accessible accessibilityLabel={person ? spoken(person, currency, payerName) : `${name}, paid the bill, share ${money(amount, currency)}`}
    style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 7 }}>
    {person ? <Marked person={person} size={36} ring={c.surface} /> : <Avatar name={payer?.fullName ?? name} size={36} />}
    <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
      <T kind="body" lines={1} style={{ fontWeight: "600" }}>{name}</T>
      <T kind="label" lines={1} color={person ? personTone(person, c) : c.ink2} style={{ fontWeight: "500" }}>{words}</T>
    </View>
    <T kind="amount" color={quiet ? c.ink2 : undefined} style={{ flexShrink: 0, fontWeight: "500", fontVariant: ["tabular-nums"] }}>{money(amount, currency)}</T>
  </View>;
}
