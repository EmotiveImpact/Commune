import { useState, type ReactNode } from "react";
import { Pressable, TextInput, View } from "react-native";
import { Plus } from "lucide-react-native";
import { guestId, type BillItems } from "../lib/billItems";
import { addLine, editExtra, editLine, removeLine, splitLine, toggleClaim, type Claims, type ExtrasBy } from "../lib/itemSplit";
import { addsUp, type ReceiptItems } from "../lib/receiptText";
import { money, parseAmount } from "../lib/format";
import { typedAmount } from "../lib/keypad";
import type { CurrencyCode } from "../lib/types";
import { PersonChip } from "./form";
import { Faces, T, TextLink, tap } from "./kit";
import { Dashes, Receipt } from "./receipt";
import { useTheme } from "./theme";

/** Someone who can have a line: a housemate, or a guest at the table. `label` is how a chip names them ("You", "Mei"). */
export type Eater = { id: string; name: string; label: string };

/**
 * "Who had what": every line read off the receipt, with the faces of whoever
 * had it. Tap a line to open it and tap the people who had it (a shared
 * plate takes two); tap it again to close it. A line can be renamed,
 * repriced, split in two or taken off, and a missed one added. What the
 * receipt adds or takes off at the foot is shared by what each person had,
 * or equally; tap its words to switch.
 */
export function WhoHad({ items, claims, onChange, people, onAddGuest, communeName, extrasBy, onExtrasBy, currency, totalMinor, heading, top }: {
  items: ReceiptItems; claims: Claims; onChange(items: ReceiptItems, claims: Claims): void;
  people: Eater[]; onAddGuest(name: string): void; communeName: string;
  extrasBy: ExtrasBy; onExtrasBy(value: ExtrasBy): void;
  currency: CurrencyCode; totalMinor: number; heading: string;
  /** Above the list: the table, when everyone can pick from their own phone. */
  top?: ReactNode;
}) {
  const { c, dark } = useTheme();
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ kind: "line" | "extra"; index: number; price: string } | null>(null);
  const [guest, setGuest] = useState<string | null>(null);
  const nameOf = (id: string) => people.find((person) => person.id === id)?.name ?? id;
  const check = addsUp(items, totalMinor);
  const input = { borderRadius: 10, borderWidth: 1, borderColor: c.outline, backgroundColor: c.canvas, paddingHorizontal: 10, height: 40, fontSize: 15, color: c.ink } as const;

  function openLine(index: number) {
    tap("select");
    setEditing(null); setGuest(null);
    setOpen(open === index ? null : index);
  }
  function finishPrice() {
    if (!editing) return;
    const minor = parseAmount(editing.price) ?? 0;
    if (editing.kind === "line") onChange(editLine(items, editing.index, { minor }), claims);
    else onChange(editExtra(items, editing.index, minor), claims);
  }
  function addGuest() {
    const name = (guest ?? "").trim().split(/\s+/)[0]?.slice(0, 30);
    setGuest(null);
    if (!name || open === null) return;
    onAddGuest(name);
    onChange(items, toggleClaim(claims, open, guestId(name)));
  }

  return <View style={{ gap: 14 }}>
    <T kind="label" muted style={{ textAlign: "center" }}>{heading} · {money(totalMinor, currency)}</T>
    {top}
    {check.offByMinor !== 0 ? <View style={{ backgroundColor: c.attentionSoft, borderRadius: 14, padding: 12, gap: 2 }}>
      <T kind="strong" color={c.attention}>{check.offByMinor > 0 ? `${money(check.offByMinor, currency)} short of the total` : `${money(-check.offByMinor, currency)} more than the total`}</T>
      <T kind="label" color={c.attention}>{check.offByMinor > 0 ? "Something wasn’t read. Add what it missed or fix a price." : "Check the prices, or take off a line that isn’t yours."}</T>
    </View> : null}
    <Receipt style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8, gap: 0 }}>
      {items.lines.map((line, index) => {
        const who = claims[index] ?? [];
        const isOpen = open === index;
        const isEditing = editing?.kind === "line" && editing.index === index;
        return <View key={`${line.group}-${line.unit}-${index}`}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: isOpen }}
            accessibilityLabel={`${line.name}${line.units > 1 ? `, ${line.unit + 1} of ${line.units}` : ""}, ${money(line.minor, currency)}, ${who.length ? `had by ${who.map((id) => nameOf(id)).join(" and ")}` : "nobody yet"}`}
            onPress={() => openLine(index)} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 }}>
            <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "baseline", gap: 6 }}>
              <T kind="body" lines={1} style={{ fontWeight: isOpen ? "600" : "500" }}>{line.name || "Something else"}</T>
              {line.units > 1 ? <T kind="note" muted>{line.unit + 1} of {line.units}</T> : null}
            </View>
            {who.length ? <Faces names={who.map(nameOf)} size={24} />
              : <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.outline, alignItems: "center", justifyContent: "center" }}>
                <Plus size={12} color={c.ink2} />
              </View>}
            <T kind="amount" style={{ fontWeight: "500", minWidth: 52, textAlign: "right", fontVariant: ["tabular-nums"] }}>{money(line.minor, currency)}</T>
          </Pressable>
          {isOpen ? <View style={{ gap: 10, paddingBottom: 12 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {people.map((person) => <PersonChip key={person.id} many name={person.name} label={person.label} on={who.includes(person.id)}
                onPress={() => { tap("select"); onChange(items, toggleClaim(claims, index, person.id)); }} />)}
            </View>
            {guest !== null
              ? <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                <TextInput accessibilityLabel="Their first name" value={guest} onChangeText={setGuest} autoFocus placeholder="Their first name" placeholderTextColor={c.ink2}
                  maxLength={30} autoCapitalize="words" returnKeyType="done" onSubmitEditing={addGuest} keyboardAppearance={dark ? "dark" : "light"} style={[input, { flex: 1 }]} />
                <TextLink label="Add" onPress={addGuest} />
              </View>
              : <TextLink muted label={`Add someone who isn’t in ${communeName}`} onPress={() => setGuest("")} />}
            {isEditing ? <View style={{ flexDirection: "row", gap: 8 }}>
              <TextInput accessibilityLabel="What it was" value={line.name} onChangeText={(name) => onChange(editLine(items, index, { name }), claims)} placeholder="What it was"
                placeholderTextColor={c.ink2} maxLength={60} keyboardAppearance={dark ? "dark" : "light"} style={[input, { flex: 1 }]} />
              <TextInput accessibilityLabel="Its price" value={editing.price} onChangeText={(text) => setEditing({ ...editing, price: typedAmount(text) })} onBlur={finishPrice}
                onSubmitEditing={finishPrice} keyboardType="decimal-pad" inputMode="decimal" placeholder="0.00" placeholderTextColor={c.ink2} selectTextOnFocus
                keyboardAppearance={dark ? "dark" : "light"} style={[input, { width: 92, textAlign: "right", fontVariant: ["tabular-nums"] }]} />
            </View> : null}
            <View style={{ flexDirection: "row", gap: 18 }}>
              {isEditing ? <TextLink muted label="Done" onPress={() => { finishPrice(); setEditing(null); }} />
                : <TextLink muted label="Edit" onPress={() => setEditing({ kind: "line", index, price: (line.minor / 100).toFixed(2) })} />}
              {line.minor >= 2 ? <TextLink muted label="Split in two" onPress={() => { const next = splitLine(items, claims, index, 2); setEditing(null); onChange(next.items, next.claims); }} /> : null}
              <TextLink muted label="Take it off" onPress={() => { const next = removeLine(items, claims, index); setOpen(null); setEditing(null); onChange(next.items, next.claims); }} />
            </View>
          </View> : null}
        </View>;
      })}
      <View style={{ paddingVertical: 4 }}>
        <TextLink muted label="Add something it missed" onPress={() => {
          const next = addLine(items, "", 0);
          onChange(next, claims);
          setOpen(next.lines.length - 1); setGuest(null);
          setEditing({ kind: "line", index: next.lines.length - 1, price: "" });
        }} />
      </View>
      {items.extras.length ? <Dashes gap={8} /> : null}
      {items.extras.map((extra, index) => {
        const isEditing = editing?.kind === "extra" && editing.index === index;
        return <View key={`extra-${index}`} style={{ gap: 8, paddingBottom: isEditing ? 10 : 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <T kind="body" style={{ fontWeight: "500" }}>{extra.name}</T>
              {extra.minor > 0 ? <Pressable accessibilityRole="button" accessibilityLabel={`${extra.name} is ${extrasBy === "equally" ? "shared equally" : "shared by what each person had"}. Change it`}
                onPress={() => { tap("select"); onExtrasBy(extrasBy === "equally" ? "what-they-had" : "equally"); }} hitSlop={{ top: 6, bottom: 6 }}>
                <T kind="label" muted style={{ textDecorationLine: "underline", textDecorationColor: c.outline }}>{extrasBy === "equally" ? "Shared equally" : "Shared by what each person had"}</T>
              </Pressable> : <T kind="label" muted>Comes off everyone’s part</T>}
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={`${extra.name}, ${money(extra.minor, currency)}. Change it`} hitSlop={8}
              onPress={() => { tap("select"); setOpen(null); setEditing(isEditing ? null : { kind: "extra", index, price: (Math.abs(extra.minor) / 100).toFixed(2) }); }}>
              <T kind="amount" style={{ fontWeight: "500", fontVariant: ["tabular-nums"] }}>{extra.minor < 0 ? `−${money(-extra.minor, currency)}` : money(extra.minor, currency)}</T>
            </Pressable>
          </View>
          {isEditing ? <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
            <TextInput accessibilityLabel={`${extra.name} amount`} value={editing.price} autoFocus
              onChangeText={(text) => setEditing({ ...editing, price: typedAmount(text) })}
              onBlur={() => onChange(editExtra(items, index, (parseAmount(editing.price) ?? 0) * (extra.minor < 0 ? -1 : 1)), claims)}
              keyboardType="decimal-pad" inputMode="decimal" selectTextOnFocus keyboardAppearance={dark ? "dark" : "light"} style={[input, { width: 110, textAlign: "right", fontVariant: ["tabular-nums"] }]} />
            <TextLink muted label="Done" onPress={() => { onChange(editExtra(items, index, (parseAmount(editing.price) ?? 0) * (extra.minor < 0 ? -1 : 1)), claims); setEditing(null); }} />
            <TextLink muted label="Take it off" onPress={() => { onChange(editExtra(items, index, null), claims); setEditing(null); }} />
          </View> : null}
        </View>;
      })}
    </Receipt>
  </View>;
}

/** Who had what on a bill split by item, as kept with it: each line with the faces of whoever had it, then the extras. */
export function ItemsKept({ record, currency }: { record: BillItems; currency: CurrencyCode }) {
  const { c } = useTheme();
  return <View style={{ paddingHorizontal: 16, paddingVertical: 6 }}>
    {record.lines.map((line, index) => <View key={index} accessible accessibilityLabel={`${line.name}, ${money(line.minor, currency)}, ${line.who.join(" and ") || "nobody"}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 40 }}>
      <T kind="body" lines={1} style={{ flex: 1, fontWeight: "500" }}>{line.name || "Something else"}</T>
      <Faces names={line.who} size={22} />
      <T kind="amount" style={{ fontWeight: "500", minWidth: 52, textAlign: "right", fontVariant: ["tabular-nums"] }}>{money(line.minor, currency)}</T>
    </View>)}
    {record.extras.length ? <Dashes gap={6} /> : null}
    {record.extras.map((extra, index) => <View key={`extra-${index}`} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 36 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <T kind="body" style={{ fontWeight: "500" }} color={c.ink2}>{extra.name}</T>
      </View>
      <T kind="amount" color={c.ink2} style={{ fontWeight: "500", fontVariant: ["tabular-nums"] }}>{extra.minor < 0 ? `−${money(-extra.minor, currency)}` : money(extra.minor, currency)}</T>
    </View>)}
  </View>;
}
