import { useState } from "react";
import { View } from "react-native";
import { Text } from "../../src/ui/text";
import { useRouter } from "expo-router";
import { Check, Plus } from "lucide-react-native";
import { billMonths, billStand, byBillDate, memberName, outstanding } from "../../src/lib/derive";
import { firstName, money, shortDate } from "../../src/lib/format";
import type { Expense } from "../../src/lib/types";
import { useApp } from "../../src/state";
import { Body, Pad, ScopeRow, TopBar } from "../../src/ui/chrome";
import { NoCommunePage } from "../../src/ui/nocommune";
import { Avatar, Button, Panel, Row, State, T } from "../../src/ui/kit";
import { PressScale, Still } from "../../src/ui/motion";
import { radius, useTheme } from "../../src/ui/theme";
import { useRemind } from "../../src/ui/remind";
import { SwipeRow } from "../../src/ui/swipe";
import { Arrive } from "../../src/ui/settled";

type Filter = "all" | "open" | "settled";

const FILTERS: Array<{ id: Filter; label: string }> = [{ id: "all", label: "All" }, { id: "open", label: "To settle" }, { id: "settled", label: "Settled" }];

/**
 * Expenses, the commune's record (Edem's option B, 20 Dec): bills under their
 * month with the month's total, newest first. Each row has the face of whoever
 * paid, the bill and its total, then "Theo paid · 26 Dec" and where you stand.
 * Tapping a bill brings up who has paid it back in a sheet (app/who-paid).
 */
export default function Expenses() {
  const { c } = useTheme();
  const router = useRouter();
  const { current, user, today } = useApp();
  const [filter, setFilter] = useState<Filter>("all");
  const remindFor = useRemind();
  if (!current) return <NoCommunePage tab="Expenses" title="No bills yet" body="They show here once you’re in a commune." />;
  const currency = current.commune.currency;
  const viewerId = user?.id ?? "";
  const isOpen = (expense: Expense) => expense.shares.some((share) => outstanding(share) > 0);
  const list = current.expenses
    .filter((expense) => !expense.voidedAt)
    .filter((expense) => filter === "all" || (filter === "open" ? isOpen(expense) : !isOpen(expense)))
    .sort(byBillDate);
  const total = list.reduce((sum, expense) => sum + expense.amountMinor, 0);
  const bills = `${list.length} ${list.length === 1 ? "bill" : "bills"}`;
  const summary = filter === "all" ? `${bills}, ${money(total, currency)} in all.`
    : filter === "open" ? `${bills} still to settle, ${money(total, currency)} in all.`
    : `${bills} settled, ${money(total, currency)} in all.`;

  const row = (expense: Expense, index: number) => {
    const remind = remindFor(`expense:${expense.id}`);
    const mine = expense.paidByUserId === viewerId;
    const payer = mine ? "You" : firstName(memberName(current, expense.paidByUserId));
    const stand = billStand(expense, viewerId, today, currency);
    // Swipe the row left for Remind me, or hold it.
    return <Arrive key={`${filter}-${current.commune.id}-${expense.id}`} communeId={current.commune.id} title={expense.title} amountMinor={expense.amountMinor}>
      <SwipeRow label={expense.title} onRemind={remind}>{(guard) => <Row first={index === 0}
        accessibilityLabel={`${expense.title}, ${money(expense.amountMinor, currency)}, ${payer} paid${expense.dueOn ? ` ${shortDate(expense.dueOn)}` : ""}. ${stand.text}.`}
        onLongPress={guard(remind)} onPress={guard(() => router.push(`/who-paid/${expense.id}`))}
        left={<Avatar name={mine ? user?.name ?? "You" : memberName(current, expense.paidByUserId)} size={36} />}
        title={<View style={{ gap: 3 }}>
          {/* The name has the whole line beside the total; where you stand sits under the total. */}
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
            <T kind="body" lines={2} style={{ flex: 1, fontSize: 15, lineHeight: 20, fontWeight: "500" }}>{expense.title}</T>
            <T kind="amount" style={{ flexShrink: 0 }}>{money(expense.amountMinor, currency)}</T>
          </View>
          {/* A payment waiting to be confirmed takes its own line, since both don't fit on one. */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 10, rowGap: 1 }}>
            <T kind="label" muted lines={1} style={{ flexShrink: 1 }}>{payer} paid{expense.dueOn ? ` · ${shortDate(expense.dueOn)}` : ""}</T>
            <View style={stand.kind === "sent" ? { width: "100%" } : { marginLeft: "auto" }}>{stand.kind === "settled"
              ? <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}><Check size={13} color={c.action} strokeWidth={2.4} /><T kind="note" color={c.action} style={{ fontWeight: "500" }}>Settled</T></View>
              : <State text={stand.text} tone={stand.tone} lines={1} />}</View>
          </View>
        </View>} />}</SwipeRow>
    </Arrive>;
  };

  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <TopBar title="Expenses" />
    <Body>
      <Pad gap={14}>
        <ScopeRow />
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View accessibilityRole="radiogroup" style={{ flexDirection: "row", gap: 6 }}>
            {FILTERS.map(({ id, label }) => {
              const on = filter === id;
              return <PressScale key={id} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ selected: on }} onPress={() => setFilter(id)}
                hitSlop={{ top: 5, bottom: 5 }} style={{ height: 34, paddingHorizontal: 14, borderRadius: radius.pill, justifyContent: "center", borderWidth: 1, borderColor: on ? c.frame : c.outline, backgroundColor: on ? c.frame : c.surface }}>
                <Text style={{ fontSize: 13, fontWeight: on ? "600" : "500", color: on ? c.onFrame : c.ink }}>{label}</Text>
              </PressScale>;
            })}
          </View>
          <Button label="Add" icon={<Plus size={16} color={c.onAction} />} onPress={() => router.push("/add-expense")} />
        </View>
        <T kind="label" muted style={{ paddingHorizontal: 4 }}>{summary}</T>
        {list.length ? <View style={{ gap: 18 }}>{billMonths(list, today).map((month, index) => <Still key={`${filter}-${current.commune.id}-${month.key}`} index={index} style={{ gap: 8 }}>
          <View accessibilityRole="header" style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", paddingHorizontal: 4 }}>
            <T kind="label" style={{ fontWeight: "600" }}>{month.label}</T>
            <T kind="label" muted>{money(month.totalMinor, currency)}</T>
          </View>
          <Panel>{month.items.map(row)}</Panel>
        </Still>)}</View>
          : <Panel pad><T kind="body" muted>{filter === "all" ? "Nothing recorded here yet. Add the first expense." : filter === "open" ? "Nothing left to settle here." : "No settled bills yet."}</T></Panel>}
      </Pad>
    </Body>
  </View>;
}
