import { useState, type ReactNode } from "react";
import { Pressable, TextInput, View } from "react-native";
import { firstName, money, parseAmount, shortDate } from "../lib/format";
import { typedAmount } from "../lib/keypad";
import type { CurrencyCode } from "../lib/types";
import { useApp } from "../state";
import { Chips, DateChips, People, PersonChip } from "./form";
import { T, TextLink, tap } from "./kit";
import { Dashes, Pill, Receipt, SlipLine } from "./receipt";
import { Text } from "./text";
import { useTheme } from "./theme";

export const CATEGORIES = ["Bills", "Groceries", "Household", "Food", "Rent", "Travel", "Other"];

export type SlipPerson = { userId: string; name: string };
type Share = { userId: string; amountMinor: number };

/**
 * A bill as one slip, the same when it is added and when it is edited: its
 * name as the heading, three small choices (who paid, category, due date)
 * that open in place, then who shares it, equally (tap a person to take them
 * off or put them back) or by the amount typed beside each. The amount itself
 * sits above the slip, so the slip never says the total again.
 */
export function BillSlip({ people, currency, totalMinor, title, onTitle, autoFocusTitle, payer, onPayer, category, onCategory, due, onDue, dueOptions,
  byAmount, onByAmount, included, onIncluded, typed, onTyped, shares, leftMinor, help, children, byItem }: {
  people: SlipPerson[]; currency: CurrencyCode; totalMinor: number;
  title: string; onTitle(value: string): void; autoFocusTitle?: boolean;
  payer: string; onPayer(userId: string): void;
  category: string; onCategory(value: string): void;
  due: string; onDue(value: string): void; dueOptions: Array<[string, string]>;
  byAmount: boolean; onByAmount(value: boolean): void;
  included: string[]; onIncluded(userIds: string[]): void;
  typed: Record<string, string>; onTyped(typed: Record<string, string>): void;
  shares: Share[] | null; leftMinor: number;
  /** What to do next, under an equal split. */
  help: string;
  /** Anything more to say at the foot of the slip. */
  children?: ReactNode;
  /**
   * A third way to split, offered when the receipt's lines were read: by what
   * each person had. While it is chosen the slip shows each person's part,
   * read-only, and what is still to do.
   */
  byItem?: {
    on: boolean; choose(): void; leave(): void;
    lines: Array<{ id: string; fullName: string; name: string; words: string; minor: number | null }>;
    status: string; tone: "done" | "todo" | "wrong"; open(): void; openLabel: string;
  };
}) {
  const { c, dark } = useTheme();
  const { user, today } = useApp();
  // Which of the three small choices is open under them, if any.
  const [open, setOpen] = useState<null | "payer" | "category" | "due">(null);
  const label = (userId: string, name: string) => userId === user?.id ? "You" : firstName(name);
  const fullName = (userId: string, name: string) => userId === user?.id ? user?.name ?? "You" : name;
  const payerName = payer === user?.id ? "you" : firstName(people.find((member) => member.userId === payer)?.name ?? "");
  const shareOf = (userId: string) => shares?.find((share) => share.userId === userId)?.amountMinor ?? null;
  const lineWords = (userId: string, on: boolean) => !on ? "Not sharing" : userId === payer ? "Paid the bill" : `Owes ${payerName}`;
  const everyone = people.map((member) => member.userId);
  const toggle = (userId: string) => onIncluded(included.includes(userId)
    ? included.filter((value) => value !== userId)
    : everyone.filter((value) => value === userId || included.includes(value)));
  function switchSplit(next: boolean) {
    tap("select");
    // Starting from the equal split, so the amounts already add up and only the ones that differ need typing.
    if (next && totalMinor && shares) onTyped(Object.fromEntries(everyone.map((userId) => [userId, shareOf(userId) ? (shareOf(userId)! / 100).toFixed(2) : ""])));
    if (!next) onIncluded(everyone.filter((userId) => byAmount ? (parseAmount(typed[userId] ?? "") ?? 0) > 0 : included.includes(userId)));
    onByAmount(next);
  }

  const dueChoice = due ? (due === today ? "Due today" : `Due ${shortDate(due)}`) : "No due date";
  const pill = (key: "payer" | "category" | "due", text: string) => <Pill key={key} text={text} open={open === key}
    label={key === "payer" ? `${text}. Change who paid` : key === "category" ? `Category, ${text}. Change it` : `${text}. Change the due date`}
    onPress={() => { tap("select"); setOpen(open === key ? null : key); }} />;

  return <Receipt style={{ paddingHorizontal: 16, paddingTop: 18 }}>
    <TextInput accessibilityLabel="What was it for?" value={title} onChangeText={onTitle} maxLength={80} placeholder="What was it for?" placeholderTextColor={c.ink2} autoFocus={autoFocusTitle}
      keyboardAppearance={dark ? "dark" : "light"}
      style={{ fontSize: 20, lineHeight: 26, fontWeight: "600", color: c.ink, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: c.outline }} />
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 12 }}>
      {pill("payer", `Paid by ${payerName}`)}
      {pill("category", category)}
      {pill("due", dueChoice)}
    </View>
    {open === "payer" ? <View style={{ marginTop: 12 }}><People label="Who paid">
      {people.map((member) => <PersonChip key={member.userId} name={member.name} label={label(member.userId, member.name)}
        on={payer === member.userId} onPress={() => { tap("select"); onPayer(member.userId); setOpen(null); }} />)}
    </People></View> : null}
    {open === "category" ? <View style={{ marginTop: 12 }}><Chips label="Category" options={CATEGORIES.map((value) => [value, value])} chosen={[category]} onPick={(value) => { onCategory(value); setOpen(null); }} /></View> : null}
    {open === "due" ? <View style={{ marginTop: 12 }}><DateChips label="Due" options={dueOptions} chosen={due} onPick={(value) => { onDue(value); setOpen(null); }} /></View> : null}
    <Dashes gap={14} />

    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 30 }}>
      <T kind="label" style={{ fontWeight: "600", flex: 1 }}>Who shares it</T>
      <View accessibilityRole="radiogroup" style={{ flexDirection: "row", backgroundColor: c.recessed, borderRadius: 15, padding: 2 }}>
        {([[false, "Equally"], [true, "By amount"]] as const).map(([value, text]) => {
          const chosen = !byItem?.on && byAmount === value;
          return <Pressable key={text} accessibilityRole="radio" accessibilityState={{ selected: chosen }}
            onPress={() => { if (chosen) return; if (byItem?.on) { tap("select"); byItem.leave(); if (byAmount !== value) switchSplit(value); } else switchSplit(value); }} hitSlop={{ top: 6, bottom: 6 }}
            style={{ height: 26, paddingHorizontal: byItem ? 10 : 12, borderRadius: 13, justifyContent: "center", backgroundColor: chosen ? c.surface : "transparent" }}>
            <Text style={{ fontSize: 12.5, fontWeight: "600", color: chosen ? c.ink : c.ink2 }}>{text}</Text>
          </Pressable>;
        })}
        {byItem ? <Pressable accessibilityRole="radio" accessibilityState={{ selected: byItem.on }} onPress={() => { if (!byItem.on) { tap("select"); byItem.choose(); } }} hitSlop={{ top: 6, bottom: 6 }}
          style={{ height: 26, paddingHorizontal: 10, borderRadius: 13, justifyContent: "center", backgroundColor: byItem.on ? c.surface : "transparent" }}>
          <Text style={{ fontSize: 12.5, fontWeight: "600", color: byItem.on ? c.ink : c.ink2 }}>By item</Text>
        </Pressable> : null}
      </View>
    </View>
    <Dashes gap={8} />
    {byItem?.on ? <>
      {byItem.lines.map((line) => <SlipLine key={line.id} fullName={line.fullName} name={line.name} words={line.words} on={line.minor !== null}
        right={<T kind="amount" color={line.minor === null ? c.ink2 : undefined} style={{ fontWeight: "500", fontVariant: ["tabular-nums"] }}>{line.minor === null ? "–" : money(line.minor, currency)}</T>} />)}
      <Dashes gap={10} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <T kind="label" color={byItem.tone === "done" ? c.onSettled : byItem.tone === "todo" ? c.attention : c.late} style={{ fontWeight: "500", flex: 1 }}>{byItem.status}</T>
        <TextLink muted label={byItem.openLabel} onPress={byItem.open} />
      </View>
    </> : people.map((member) => {
      const on = byAmount ? (parseAmount(typed[member.userId] ?? "") ?? 0) > 0 : included.includes(member.userId);
      const amountMinor = shareOf(member.userId);
      const name = label(member.userId, member.name);
      return byAmount
        ? <SlipLine key={member.userId} fullName={fullName(member.userId, member.name)} name={name} words={lineWords(member.userId, on)} on={on}
          right={<TextInput accessibilityLabel={`${name}’s amount`} value={typed[member.userId] ?? ""} onChangeText={(text) => onTyped({ ...typed, [member.userId]: typedAmount(text) })}
            onBlur={() => { const typedMinor = parseAmount(typed[member.userId] ?? ""); onTyped({ ...typed, [member.userId]: typedMinor ? (typedMinor / 100).toFixed(2) : "" }); }}
            keyboardType="decimal-pad" keyboardAppearance={dark ? "dark" : "light"} placeholder="0.00" placeholderTextColor={c.ink2} selectTextOnFocus
            style={{ width: 92, height: 40, borderRadius: 10, borderWidth: 1, borderColor: c.outline, backgroundColor: c.canvas, paddingHorizontal: 10, textAlign: "right", fontSize: 15, fontWeight: "500", color: c.ink, fontVariant: ["tabular-nums"] }} />} />
        : <SlipLine key={member.userId} fullName={fullName(member.userId, member.name)} name={name} words={lineWords(member.userId, on)} on={on}
          label={`${name}, ${on ? "sharing" : "not sharing"}`} onToggle={() => { tap("select"); toggle(member.userId); }}
          right={<T kind="amount" color={on ? undefined : c.ink2} style={{ fontWeight: "500", fontVariant: ["tabular-nums"] }}>{on && amountMinor ? money(amountMinor, currency) : "–"}</T>} />;
    })}
    {byItem?.on ? null : <Dashes gap={10} />}
    {byItem?.on ? null : byAmount
      ? <T kind="label" color={leftMinor === 0 ? c.onSettled : leftMinor > 0 ? c.attention : c.late} style={{ fontWeight: "500" }}>
        {leftMinor === 0 ? "Adds up to the total." : leftMinor > 0 ? `${money(leftMinor, currency)} still to share out.` : `${money(-leftMinor, currency)} more than the total.`}</T>
      : <T kind="label" muted>{help}</T>}
    {children}
  </Receipt>;
}
