import { useState } from "react";
import { View } from "react-native";
import { Text } from "../../src/ui/text";
import { useRouter } from "expo-router";
import { Check, Plus } from "lucide-react-native";
import { memberName, outstanding } from "../../src/lib/derive";
import { firstName, money } from "../../src/lib/format";
import type { Expense } from "../../src/lib/types";
import { useApp } from "../../src/state";
import { Body, Pad, ScopeRow, TopBar } from "../../src/ui/chrome";
import { Button, Cal, Panel, Row, State, T } from "../../src/ui/kit";
import { PressScale, Still } from "../../src/ui/motion";
import { radius, useTheme } from "../../src/ui/theme";
import { useRemind } from "../../src/ui/remind";
import { SwipeRow } from "../../src/ui/swipe";
import { Arrive } from "../../src/ui/settled";

type Filter = "all" | "open" | "settled";

export default function Expenses() {
  const { c } = useTheme();
  const router = useRouter();
  const { current, user, today } = useApp();
  const [filter, setFilter] = useState<Filter>("all");
  const remindFor = useRemind();
  if (!current) return <View style={{ flex: 1 }}><TopBar title="Expenses" /></View>;
  const currency = current.commune.currency;
  const isOpen = (expense: Expense) => expense.shares.some((share) => outstanding(share) > 0);
  const list = current.expenses
    .filter((expense) => !expense.voidedAt)
    .filter((expense) => filter === "all" || (filter === "open" ? isOpen(expense) : !isOpen(expense)))
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  const total = list.reduce((sum, expense) => sum + expense.amountMinor, 0);
  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <TopBar title="Expenses" />
    <Body>
      <Pad gap={14}>
        <ScopeRow />
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View accessibilityRole="radiogroup" style={{ flexDirection: "row", gap: 6 }}>
            {(["all", "open", "settled"] as Filter[]).map((value) => {
              const on = filter === value;
              return <PressScale key={value} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setFilter(value)}
                hitSlop={{ top: 3, bottom: 3 }} style={{ height: 38, paddingHorizontal: 16, borderRadius: radius.pill, justifyContent: "center", borderWidth: 1, borderColor: on ? c.frame : c.outline, backgroundColor: on ? c.frame : c.surface }}>
                <Text style={{ fontSize: 14, fontWeight: on ? "600" : "500", color: on ? c.onFrame : c.ink }}>{value[0].toUpperCase() + value.slice(1)}</Text>
              </PressScale>;
            })}
          </View>
          <Button label="Add" icon={<Plus size={16} color={c.onAction} />} onPress={() => router.push("/add-expense")} />
        </View>
        <T kind="label" muted style={{ paddingHorizontal: 4 }}>{list.length} {list.length === 1 ? "expense" : "expenses"} · {money(total, currency)} recorded in this view</T>
        {list.length ? <Panel>
          {list.map((expense, index) => {
            const mine = expense.shares.find((share) => share.userId === user?.id);
            const paidByMe = expense.paidByUserId === user?.id;
            const owedToMe = paidByMe ? expense.shares.reduce((sum, share) => sum + (share.userId === user?.id ? 0 : outstanding(share)), 0) : 0;
            const iOwe = !paidByMe && mine ? outstanding(mine) : 0;
            const remind = remindFor(`expense:${expense.id}`);
            const payer = paidByMe ? "You" : firstName(memberName(current, expense.paidByUserId));
            // One line says where you stand on this bill; a settled one says so quietly.
            const stand = iOwe ? <State text={`You owe ${money(iOwe, currency)}`} tone="attention" />
              : owedToMe ? <State text={`You’re owed ${money(owedToMe, currency)}`} tone="plain" />
              : !isOpen(expense) ? <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}><Check size={14} color={c.action} strokeWidth={2.4} /><T kind="note" color={c.action} style={{ fontWeight: "500" }}>Settled</T></View>
              : <State text="Others still to pay" tone="plain" />;
            // Swipe the row left for Remind me, or hold it.
            return <Still key={`${filter}-${current.commune.id}-${expense.id}`} index={index}><Arrive communeId={current.commune.id} title={expense.title} amountMinor={expense.amountMinor}>
              <SwipeRow label={expense.title} onRemind={remind}>{(guard) => <Row first={index === 0}
                accessibilityLabel={`${expense.title}, ${money(expense.amountMinor, currency)}, ${payer} paid`}
                onLongPress={guard(remind)} onPress={guard(() => router.push(`/expense/${expense.id}`))}
                left={<Cal iso={expense.dueOn} today={today} small />}
                title={<View style={{ gap: 3 }}>
                  {/* The name has the whole line beside the total; where you stand sits under the total. */}
                  <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
                    <T kind="body" lines={2} style={{ flex: 1, fontSize: 16, lineHeight: 22, fontWeight: "600" }}>{expense.title}</T>
                    <T kind="amount" style={{ flexShrink: 0, lineHeight: 22 }}>{money(expense.amountMinor, currency)}</T>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <T kind="label" muted lines={1} style={{ flex: 1 }}>{payer} paid</T>
                    <View style={{ flexShrink: 0 }}>{stand}</View>
                  </View>
                </View>} />}</SwipeRow>
            </Arrive></Still>;
          })}
        </Panel> : null}
        {!list.length ? <Panel pad><T kind="body" muted>{filter === "all" ? "Nothing recorded here yet. Add the first expense." : `No ${filter} expenses.`}</T></Panel> : null}
      </Pad>
    </Body>
  </View>;
}
