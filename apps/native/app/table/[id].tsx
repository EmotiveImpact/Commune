import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Check } from "lucide-react-native";
import { firstName, money, shortDate } from "../../src/lib/format";
import { tableServer } from "../../src/lib/table";
import { useApp } from "../../src/state";
import { useTableLive } from "../../src/tableLive";
import { SheetGone, SheetHead } from "../../src/ui/form";
import { Button, ErrorText, Faces, FITTED, Panel, T, tap } from "../../src/ui/kit";
import { Dashes, Receipt } from "../../src/ui/receipt";
import { Sheet } from "../../src/ui/sheet";
import { useTheme } from "../../src/ui/theme";

const TABLE_ID = /^[A-Za-z0-9_-]{22}$/;
const seatKey = (id: string) => `commune.table.${id}`;

/**
 * A table opened in Commune (commune://table/<id>, from the button on the
 * table's page or a shared link): a housemate ticks what they had as
 * themselves, with no name to type. Whoever paid sees the ticks arrive and
 * adds the bill.
 */
export default function TableRoute() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return <Sheet closing={closing} onClosed={leave}><TableBody close={() => setClosing(true)} /></Sheet>;
}

function TableBody({ close }: { close(): void }) {
  const { c } = useTheme();
  const { id: raw } = useLocalSearchParams<{ id: string }>();
  const id = typeof raw === "string" && TABLE_ID.test(raw) ? raw : null;
  const { user } = useApp();
  const server = tableServer();
  // The seat this phone was given last time, so it comes back as the same person. Null while it is looked up.
  const [seat, setSeat] = useState<string | undefined | null>(null);
  const [there, setThere] = useState<boolean | null>(null);
  useEffect(() => {
    if (!id) return;
    AsyncStorage.getItem(seatKey(id)).then((value) => setSeat(value ?? undefined)).catch(() => setSeat(undefined));
    if (server) fetch(`${server}/api/tables/${id}`).then((response) => setThere(response.ok)).catch(() => setThere(true));
  }, [id, server]);
  const join = seat === null || !user || !there ? null : { name: firstName(user.name), member: user.id, seat };
  const live = useTableLive(server, id, join, { onSeat: (value) => { if (id) void AsyncStorage.setItem(seatKey(id), value).catch(() => undefined); } });

  if (!server) return <SheetGone title="Tables aren’t on yet" body="This version of Commune can’t open a table. Ask whoever paid to send you the link." onClose={close} />;
  if (!id || there === false || live.gone) return <SheetGone title="This table has closed" body="Tables are cleared a day after the meal. Ask whoever paid what you owe." onClose={close} />;
  const state = live.state;
  if (!state) return <View style={[FITTED, { padding: 20, paddingTop: 12, gap: 10 }]}>
    <SheetHead title="Opening the table…" onClose={close} />
    <ErrorText>{live.error}</ErrorText>
  </View>;

  const me = live.me;
  const names = (ids: string[]) => ids.map((who) => state.people.find((person) => person.id === who)?.name ?? "").filter(Boolean);
  const part = me ? state.parts[me] : undefined;
  const amount = part ? part.itemsMinor + part.extrasMinor : 0;
  const isHost = me === state.hostId;
  const others = state.people.filter((person) => person.id !== me).map((person) => person.name);

  return <View style={FITTED}>
    <ScrollView style={FITTED} contentContainerStyle={{ padding: 20, paddingTop: 12, gap: 16 }}>
      <SheetHead title={state.title} sub={`${state.host}’s table · ${shortDate(state.day)}`} onClose={close} />
      {others.length ? <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Faces names={others} size={24} />
        <T kind="label" muted style={{ flex: 1 }}>{others.length === 1 ? `${others[0]} is here` : `${others.slice(0, -1).join(", ")} and ${others[others.length - 1]} are here`}</T>
      </View> : null}
      <T kind="body" muted>{state.closed ? `${state.host} has added the bill.` : "Tap what you had. Shared something? You both tap it."}</T>
      <ErrorText>{live.error}</ErrorText>
      <Receipt style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, gap: 0 }}>
        {state.lines.map((line, index) => {
          const who = state.claims[index] ?? [];
          const mine = !!me && who.includes(me);
          const rest = names(who.filter((person) => person !== me));
          return <Pressable key={index} disabled={!me || state.closed} accessibilityRole="checkbox" accessibilityState={{ checked: mine, disabled: !me || state.closed }}
            accessibilityLabel={`${line.name}${line.units > 1 ? `, ${line.unit + 1} of ${line.units}` : ""}, ${money(line.minor, state.currency)}${rest.length ? `, also ${rest.join(" and ")}` : ""}`}
            onPress={() => { tap("select"); live.send({ t: "tick", line: index, on: !mine }); }}
            style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 46 }}>
            <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: mine ? 0 : 1.5, borderColor: c.outline, backgroundColor: mine ? c.action : "transparent", alignItems: "center", justifyContent: "center" }}>
              {mine ? <Check size={14} color={c.onAction} strokeWidth={3} /> : null}
            </View>
            <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "baseline", gap: 6 }}>
              <T kind="body" lines={1} style={{ fontWeight: mine ? "600" : "500" }}>{line.name || "Something else"}</T>
              {line.units > 1 ? <T kind="note" muted>{line.unit + 1} of {line.units}</T> : null}
            </View>
            {rest.length ? <Faces names={rest} size={22} /> : null}
            <T kind="amount" style={{ fontWeight: "500", minWidth: 52, textAlign: "right", fontVariant: ["tabular-nums"] }}>{money(line.minor, state.currency)}</T>
          </Pressable>;
        })}
        {state.extras.length ? <Dashes gap={8} /> : null}
        {state.extras.map((extra, index) => <View key={`extra-${index}`} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 40 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <T kind="body" style={{ fontWeight: "500" }}>{extra.name}</T>
            <T kind="label" muted>{extra.minor < 0 ? "Comes off everyone’s part" : state.extrasBy === "equally" ? "Shared equally" : "Shared by what each person had"}</T>
          </View>
          <T kind="amount" style={{ fontWeight: "500", fontVariant: ["tabular-nums"] }}>{extra.minor < 0 ? `−${money(-extra.minor, state.currency)}` : money(extra.minor, state.currency)}</T>
        </View>)}
      </Receipt>
      {me && !isHost ? <Panel pad>
        <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
          <T kind="strong">{state.ready ? "Your part" : "Your part so far"}</T>
          <T kind="amount" style={{ fontWeight: "600", fontSize: 20, fontVariant: ["tabular-nums"] }}>{money(amount, state.currency)}</T>
        </View>
        <T kind="label" muted>{!amount ? "Tap what you had." : state.ready ? `It goes on your bills when ${state.host} adds it. Nothing to pay now.`
          : `${state.untaken} ${state.untaken === 1 ? "item" : "items"} still to pick, so it may change.`}</T>
      </Panel> : null}
    </ScrollView>
    <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 }}>
      <Button size="lg" block label="Done" onPress={close} />
    </View>
  </View>;
}
