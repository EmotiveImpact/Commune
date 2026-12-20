import { View } from "react-native";
import { Check, Clock3 } from "lucide-react-native";
import type { BillPerson } from "../lib/derive";
import { money, shortDate } from "../lib/format";
import type { CurrencyCode } from "../lib/types";
import { Avatar, T } from "./kit";
import { useTheme } from "./theme";

type People = { payerName: string; people: BillPerson[]; backCount: number; backMinor: number; dueMinor: number };

/** "2 of 3 have paid Mei back", with how much has come back and a bar that fills as it does. */
export function PaidBack({ who, currency, big }: { who: People; currency: CurrencyCode; big?: boolean }) {
  const { c } = useTheme();
  const { people, backCount, backMinor, dueMinor, payerName } = who;
  const to = payerName === "You" ? "you" : payerName;
  const all = people.length > 0 && backCount === people.length;
  const line = all ? (people.length === 1 ? `${people[0].name === "You" ? "You have" : `${people[0].name} has`} paid ${to} back` : `Everyone has paid ${to} back`)
    : people.length === 1 ? `${people[0].name === "You" ? "You haven’t" : `${people[0].name} hasn’t`} paid ${to} back yet`
    : `${backCount} of ${people.length} have paid ${to} back`;
  const share = dueMinor ? backMinor / dueMinor : 0;
  const amounts = `${money(backMinor, currency)} of ${money(dueMinor, currency)} back`;
  return <View style={{ gap: 10 }} accessibilityLabel={`${line}. ${amounts}.`}>
    <T kind={big ? "strong" : "label"} lines={1} style={big ? null : { fontWeight: "600" }}>{line}</T>
    <View style={{ height: big ? 8 : 6, borderRadius: 4, backgroundColor: c.recessed, overflow: "hidden" }}>
      <View style={{ width: `${Math.round(share * 100)}%`, height: "100%", borderRadius: 4, backgroundColor: c.action }} />
    </View>
    <T kind="label" muted style={{ fontVariant: ["tabular-nums"] }}>{amounts}</T>
  </View>;
}

/** A face with a small mark: a tick once they've paid back, a clock while it waits to be confirmed. */
export function Marked({ person, size, ring }: { person: BillPerson; size: number; ring: string }) {
  const { c } = useTheme();
  const mark = Math.round(size * 0.38);
  return <View>
    <Avatar name={person.fullName} size={size} />
    {person.state === "owes" ? null : <View style={{ position: "absolute", right: -3, bottom: -3, width: mark, height: mark, borderRadius: mark / 2, borderWidth: 2, borderColor: ring,
      backgroundColor: person.state === "paid" ? c.action : c.attention, alignItems: "center", justifyContent: "center" }}>
      {person.state === "paid" ? <Check size={mark * 0.55} color="#fff" strokeWidth={3.2} /> : <Clock3 size={mark * 0.58} color="#fff" strokeWidth={2.6} />}
    </View>}
  </View>;
}

export function spoken(person: BillPerson, currency: CurrencyCode, payerName: string): string {
  const to = payerName === "You" ? "you" : payerName;
  if (person.state === "paid") return `${person.name}, paid ${to} back ${money(person.amountMinor, currency)}`;
  if (person.state === "sent") return `${person.name}, ${person.you ? "say you’ve" : "says they’ve"} sent ${money(person.leftMinor, currency)}, waiting for ${to} to confirm`;
  return `${person.name}, ${person.you ? "owe" : "owes"} ${money(person.leftMinor, currency)}${person.late ? ", overdue" : ""}`;
}

/** What someone has done about their share, in the words under their name. */
export function personWords(person: BillPerson, payerName: string): string {
  const to = payerName === "You" ? "you" : payerName;
  return person.state === "paid" ? `Paid ${to} back${person.on ? ` · ${shortDate(person.on)}` : ""}`
    : person.state === "sent" ? `Sent${person.on ? ` ${shortDate(person.on)}` : ""}, ${to === "you" ? "to confirm" : `${to} to confirm`}`
    : person.late ? "Overdue" : "Still to pay";
}

export function personTone(person: BillPerson, c: { onSettled: string; attention: string; late: string; ink2: string }): string {
  return person.state === "paid" ? c.onSettled : person.state === "sent" ? c.attention : person.late ? c.late : c.ink2;
}

/** One person on the bill: their face, the name, what they've done and when, and the amount. */
export function PersonLine({ person, currency, payerName, first }: { person: BillPerson; currency: CurrencyCode; payerName: string; first?: boolean }) {
  const { c } = useTheme();
  const words = personWords(person, payerName);
  const tone = personTone(person, c);
  return <View accessible accessibilityLabel={spoken(person, currency, payerName)} style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 12, paddingHorizontal: 16, borderTopWidth: first ? 0 : 1, borderTopColor: c.outline2 }}>
    <Marked person={person} size={44} ring={c.surface} />
    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
      <T kind="body" lines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>{person.name}</T>
      <T kind="label" lines={2} color={tone} style={{ fontWeight: "500" }}>{words}</T>
    </View>
    <T kind="amount" color={person.state === "paid" ? c.ink2 : undefined} style={{ flexShrink: 0, fontWeight: "500" }}>{money(person.state === "paid" ? person.amountMinor : person.leftMinor, currency)}</T>
  </View>;
}
