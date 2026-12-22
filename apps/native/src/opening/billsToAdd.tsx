import { View } from "react-native";
import { useRouter } from "expo-router";
import { X } from "lucide-react-native";
import { useApp } from "../state";
import { Button, Panel, T } from "../ui/kit";
import { PressScale } from "../ui/motion";
import { useTheme } from "../ui/theme";
import { billsToAdd } from "./shares";
import { useOpening } from "./store";

/** The bills picked while setting up that have no amount yet, and the commune they are for. */
export function useBillsToAdd(): { communeId: string; names: string[] } | null {
  const { snapshotOf } = useApp();
  const opening = useOpening();
  const snapshot = opening.communeId ? snapshotOf(opening.communeId) : undefined;
  if (!snapshot || !opening.bills.length) return null;
  const names = billsToAdd(opening.bills, [...snapshot.expenses, ...(snapshot.recurringBills ?? [])]);
  return names.length ? { communeId: snapshot.commune.id, names } : null;
}

/**
 * "What do you share?" said the amounts come later: this is later. Each bill
 * picked there opens Add a bill with its name filled in, and leaves the list
 * once it is added. The ✕ puts the list away for good.
 */
export function BillsToAdd({ communeId, names }: { communeId: string; names: string[] }) {
  const { c } = useTheme();
  const router = useRouter();
  const { setCurrent } = useApp();
  const opening = useOpening();
  return <Panel style={{ paddingTop: 12 }}>
    <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 16, paddingRight: 10, gap: 8 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <T kind="body" accessibilityRole="header" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>Bills to add</T>
        <T kind="note" muted>Put in an amount and Commune splits it.</T>
      </View>
      <PressScale scaleTo={0.9} accessibilityRole="button" accessibilityLabel="Close bills to add" hitSlop={8}
        onPress={() => opening.save({ bills: [] })} style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}>
        <X size={16} color={c.ink2} />
      </PressScale>
    </View>
    <View style={{ paddingHorizontal: 16, paddingTop: 6, paddingBottom: 6 }}>
      {names.map((name, index) => <View key={name} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 50, borderTopWidth: index ? 1 : 0, borderTopColor: c.outline2 }}>
        <T kind="body" lines={1} style={{ flex: 1, fontSize: 14.5, lineHeight: 19, fontWeight: "500" }}>{name}</T>
        {/* A button holds itself to the start of its box, so the box is what sits in the middle. */}
        <View>
          <Button size="sm" variant={index ? "secondary" : "primary"} label="Add" accessibilityLabel={`Add ${name}`}
            onPress={() => { setCurrent(communeId); router.push({ pathname: "/add-expense", params: { title: name } }); }} />
        </View>
      </View>)}
    </View>
  </Panel>;
}
