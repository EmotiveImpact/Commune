import { clearFresh, markFresh } from "../src/lib/fresh";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, TextInput, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
import { ChevronDown, ChevronUp } from "lucide-react-native";
import { activeMembers } from "../src/lib/derive";
import { addDays, amountShares, equalShares, firstName, money, parseAmount, shortDate } from "../src/lib/format";
import { failure, useApp } from "../src/state";
import { Button, ErrorText, T, tap, Panel, TextLink } from "../src/ui/kit";
import { Dashes, Receipt, SlipLine } from "../src/ui/receipt";
import { Text } from "../src/ui/text";
import { BigAmount, Chips, DateChips, People, PersonChip } from "../src/ui/form";
import { Steps } from "../src/ui/steps";
import { Keypad } from "../src/ui/keypad";
import { Sheet } from "../src/ui/sheet";
import { useToast } from "../src/ui/toast";
import { useTheme } from "../src/ui/theme";

const CATEGORIES = ["Bills", "Groceries", "Household", "Food", "Rent", "Travel", "Other"];

/**
 * Add a bill to the commune in view, on one page. The amount comes first on
 * the app's own keypad; Done folds the keypad away and leaves the amount at
 * the top, with the bill under it as one slip: its name, three small choices
 * (who paid, category, due date) that open in place, and who shares it,
 * equally or by amount. Tap the amount to bring the keypad back.
 */
function AddBody({ close }: { close: () => void }) {
  const { c } = useTheme();
  const toast = useToast();
  const { current, user, today, addExpense, backend } = useApp();
  const people = current ? activeMembers(current) : [];
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [payer, setPayer] = useState(user?.id ?? "");
  const [included, setIncluded] = useState<string[]>(people.map((member) => member.userId));
  const [category, setCategory] = useState("Other");
  const [due, setDue] = useState<string>(addDays(today, 7));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // A receipt photo, and whether its details were read from it.
  const [photo, setPhoto] = useState<string | null>(null);
  const [reading, setReading] = useState<"idle" | "busy" | "read" | "manual">("idle");
  const [receiptDay, setReceiptDay] = useState<string | null>(null);
  // The keypad shows under the amount until Done, then folds away; tap the amount to bring it back.
  const [pad, setPad] = useState(true);
  // Which of the three small choices is open under them, if any.
  const [open, setOpen] = useState<null | "payer" | "category" | "due">(null);
  // Split equally, or by the amount each person typed (blank means not on the bill).
  const [byAmount, setByAmount] = useState(false);
  const [typed, setTyped] = useState<Record<string, string>>({});
  // Opened straight from a link, the account and commune can arrive after the
  // first render: the payer is still you and everyone still shares it.
  const everyone = people.map((member) => member.userId).join(",");
  useEffect(() => { if (!payer && user?.id) setPayer(user.id); }, [payer, user?.id]);
  useEffect(() => { if (!included.length && everyone) setIncluded(everyone.split(",")); }, [everyone]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!current) return null;
  const currency = current.commune.currency;
  const minor = parseAmount(amount);
  const nameOf = (userId: string) => userId === user?.id ? "you" : firstName(people.find((member) => member.userId === userId)?.name ?? "");
  let shares: Array<{ userId: string; amountMinor: number }> | null = null;
  let leftMinor = 0;
  if (byAmount && minor) { const split = amountShares(minor, people.map((member) => member.userId), typed); shares = split.shares; leftMinor = split.leftMinor; }
  else try { if (minor && included.length) shares = equalShares(minor, included); } catch { shares = null; }
  const valid = !!title.trim() && !!shares && !!payer;

  // Each share is on the slip already, so the note only says what to do next.
  let help = "Tap someone to leave them out or put them back.";
  if (!minor) help = "Type the amount, then choose who shares it.";
  else if (!included.length) help = "Choose at least one person to share it.";
  else if (!shares) help = "That’s less than a penny each.";

  async function snap(from: "camera" | "library") {
    setError("");
    try {
      const allowed = from === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!allowed.granted) {
        setError(from === "camera" ? "Allow the camera for Commune in Settings to scan receipts." : "Allow photos for Commune in Settings to choose a receipt.");
        return;
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.6 };
      const picked = from === "camera"
        ? await ImagePicker.launchCameraAsync(options).catch(() => ImagePicker.launchImageLibraryAsync(options))
        : await ImagePicker.launchImageLibraryAsync(options);
      if (picked.canceled || !picked.assets?.[0]) return;
      const uri = picked.assets[0].uri;
      setPhoto(uri);
      tap("light");
      setReading("busy");
      try {
        const found = await backend.readReceipt(uri);
        if (found.amountMinor) setAmount((found.amountMinor / 100).toFixed(2));
        if (found.title) setTitle(found.title);
        if (found.date) { setReceiptDay(found.date); setDue(found.date); }
        setReading("read");
        tap("success");
      } catch {
        // Nothing reads receipts yet: the photo stays here and the details are typed in.
        setReading("manual");
      }
    } catch (cause) {
      setError(failure(cause, "Couldn’t open the camera. Try again."));
    }
  }
  const unsnap = () => { setPhoto(null); setReading("idle"); setReceiptDay(null); };

  async function save() {
    if (!valid || !shares || !minor) return;
    setBusy(true); setError("");
    // Marked before saving, so the lists that redraw with it can slide it in.
    markFresh(current!.commune.id, title.trim(), minor);
    try {
      const result = await addExpense(current!.commune.id, { title: title.trim(), amountMinor: minor, category, dueOn: due || null, paidByUserId: payer, shares });
      tap("success");
      toast(result === "queued"
        ? `Saved on this phone. ${title.trim()} goes to ${current!.commune.name} when you’re back online.`
        : `${title.trim()} added to ${current!.commune.name}.`);
      close();
    } catch (cause) {
      clearFresh();
      setError(failure(cause, "Couldn’t add it. Try again."));
    } finally { setBusy(false); }
  }

  const toggle = (userId: string) => setIncluded(included.includes(userId)
    ? included.filter((value) => value !== userId)
    : people.map((member) => member.userId).filter((value) => value === userId || included.includes(value)));
  const label = (userId: string, name: string) => userId === user?.id ? "You" : firstName(name);
  const receipt = photo ? <Panel style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12 }}>
    <Image source={{ uri: photo }} accessibilityLabel="Your receipt photo" style={{ width: 44, height: 58, borderRadius: 6, backgroundColor: c.recessed }} />
    <View style={{ flex: 1, minWidth: 0 }}>
      {reading === "busy"
        ? <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><ActivityIndicator size="small" color={c.ink2} /><T kind="strong">Reading the receipt…</T></View>
        : <T kind="strong">{reading === "read" ? "Read from your receipt" : "Receipt attached"}</T>}
      {reading !== "busy" ? <T kind="label" muted>{reading === "read" ? "Check these before adding." : "Type the amount and what it was for."}</T> : null}
    </View>
    <View style={{ gap: 4 }}>
      <Button size="sm" variant="quiet" label="Retake" onPress={() => void snap("camera")} />
      <Button size="sm" variant="quiet" label="Remove" onPress={unsnap} />
    </View>
  </Panel>
    : null;
  // The photo isn't kept with the bill yet, so the way in is a quiet link rather than two big buttons.
  const scanLinks = photo ? null : <View style={{ flexDirection: "row", justifyContent: "center", gap: 24 }}>
    <TextLink muted label="Scan a receipt" onPress={() => void snap("camera")} />
    <TextLink muted label="Choose a photo" accessibilityLabel="Choose a receipt photo" onPress={() => void snap("library")} />
  </View>;

  const payerName = payer === user?.id ? "you" : nameOf(payer);
  const shareOf = (userId: string) => shares?.find((share) => share.userId === userId)?.amountMinor ?? null;
  const fullName = (userId: string, name: string) => userId === user?.id ? user?.name ?? "You" : name;
  const lineWords = (userId: string, on: boolean) => !on ? "Not sharing" : userId === payer ? "Paid the bill" : `Owes ${payerName}`;
  function switchSplit(next: boolean) {
    tap("select");
    // Starting from the equal split, so the amounts already add up and only the ones that differ need typing.
    if (next && minor && shares) setTyped(Object.fromEntries(people.map((member) => [member.userId, shareOf(member.userId) ? (shareOf(member.userId)! / 100).toFixed(2) : ""])));
    if (!next) setIncluded(people.map((member) => member.userId).filter((userId) => byAmount ? (parseAmount(typed[userId] ?? "") ?? 0) > 0 : included.includes(userId)));
    setByAmount(next);
  }

  // The amount stays at the top of the page; tap it to bring the keypad back.
  const amountTop = <Pressable accessibilityRole="button" accessibilityLabel={`Amount, ${money(minor ?? 0, currency)}. Change the amount`}
    disabled={pad} onPress={() => { tap("select"); setPad(true); }} style={{ alignItems: "center", gap: 2, paddingTop: 4 }}>
    <BigAmount text={money(minor ?? 0, currency)} empty={!minor} />
    <T kind="label" muted style={{ textAlign: "center" }}>{current.commune.name}{pad ? "" : " · Tap to change"}</T>
  </Pressable>;

  // Who shares it, equally (tap a person to take them off or put them back) or by the amount typed beside each.
  const split = <>
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 30 }}>
      <T kind="label" style={{ fontWeight: "600", flex: 1 }}>Who shares it</T>
      <View accessibilityRole="radiogroup" style={{ flexDirection: "row", backgroundColor: c.recessed, borderRadius: 15, padding: 2 }}>
        {([[false, "Equally"], [true, "By amount"]] as const).map(([value, text]) => <Pressable key={text} accessibilityRole="radio" accessibilityState={{ selected: byAmount === value }}
          onPress={() => { if (byAmount !== value) switchSplit(value); }} hitSlop={{ top: 6, bottom: 6 }}
          style={{ height: 26, paddingHorizontal: 12, borderRadius: 13, justifyContent: "center", backgroundColor: byAmount === value ? c.surface : "transparent" }}>
          <Text style={{ fontSize: 12.5, fontWeight: "600", color: byAmount === value ? c.ink : c.ink2 }}>{text}</Text>
        </Pressable>)}
      </View>
    </View>
    <Dashes gap={8} />
    {people.map((member) => {
      const on = byAmount ? (parseAmount(typed[member.userId] ?? "") ?? 0) > 0 : included.includes(member.userId);
      const amountMinor = shareOf(member.userId);
      const name = label(member.userId, member.name);
      return byAmount
        ? <SlipLine key={member.userId} fullName={fullName(member.userId, member.name)} name={name} words={lineWords(member.userId, on)} on={on}
          right={<TextInput accessibilityLabel={`${name}’s amount`} value={typed[member.userId] ?? ""} onChangeText={(text) => setTyped({ ...typed, [member.userId]: text.replace(/[^0-9.]/g, "") })}
            onBlur={() => { const typedMinor = parseAmount(typed[member.userId] ?? ""); setTyped({ ...typed, [member.userId]: typedMinor ? (typedMinor / 100).toFixed(2) : "" }); }}
            keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor={c.ink2} selectTextOnFocus
            style={{ width: 92, height: 40, borderRadius: 10, borderWidth: 1, borderColor: c.outline, backgroundColor: c.canvas, paddingHorizontal: 10, textAlign: "right", fontSize: 15, fontWeight: "500", color: c.ink, fontVariant: ["tabular-nums"] }} />} />
        : <SlipLine key={member.userId} fullName={fullName(member.userId, member.name)} name={name} words={lineWords(member.userId, on)} on={on}
          label={`${name}, ${on ? "sharing" : "not sharing"}`} onToggle={() => { tap("select"); toggle(member.userId); }}
          right={<T kind="amount" color={on ? undefined : c.ink2} style={{ fontWeight: "500", fontVariant: ["tabular-nums"] }}>{on && amountMinor ? money(amountMinor, currency) : "–"}</T>} />;
    })}
    <Dashes gap={10} />
    {/* The amount at the top of the page already says the total, so the slip doesn't say it again. */}
    {byAmount
      ? <T kind="label" color={leftMinor === 0 ? c.onSettled : leftMinor > 0 ? c.attention : c.late} style={{ fontWeight: "500" }}>
        {leftMinor === 0 ? "Adds up to the total." : leftMinor > 0 ? `${money(leftMinor, currency)} still to share out.` : `${money(-leftMinor, currency)} more than the total.`}</T>
      : <T kind="label" muted>{help}</T>}
  </>;

  // The bill as one slip: the name is its heading; who paid, category and due are three small choices that open in place.
  const dueChoice = due ? (due === today ? "Due today" : `Due ${shortDate(due)}`) : "No due date";
  const pill = (key: "payer" | "category" | "due", text: string) => <Pressable key={key} accessibilityRole="button" accessibilityState={{ expanded: open === key }}
    accessibilityLabel={key === "payer" ? `${text}. Change who paid` : key === "category" ? `Category, ${text}. Change it` : `${text}. Change the due date`}
    onPress={() => { tap("select"); setOpen(open === key ? null : key); }} hitSlop={{ top: 4, bottom: 4 }}
    style={{ height: 32, paddingLeft: 11, paddingRight: 8, borderRadius: 16, flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: c.canvas, borderWidth: 1, borderColor: open === key ? c.ink : c.outline }}>
    <Text style={{ fontSize: 13, fontWeight: "500", color: c.ink }}>{text}</Text>
    {open === key ? <ChevronUp size={13} color={c.ink2} /> : <ChevronDown size={13} color={c.ink2} />}
  </Pressable>;
  const slip = <Receipt style={{ paddingHorizontal: 16, paddingTop: 18 }}>
    <TextInput accessibilityLabel="What was it for?" value={title} onChangeText={setTitle} maxLength={80} placeholder="What was it for?" placeholderTextColor={c.ink2} autoFocus={!title}
      style={{ fontSize: 20, lineHeight: 26, fontWeight: "600", color: c.ink, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: c.outline }} />
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 12 }}>
      {pill("payer", `Paid by ${payerName}`)}
      {pill("category", category)}
      {pill("due", dueChoice)}
    </View>
    {open === "payer" ? <View style={{ marginTop: 12 }}><People label="Who paid">
      {people.map((member) => <PersonChip key={member.userId} name={member.name} label={label(member.userId, member.name)}
        on={payer === member.userId} onPress={() => { tap("select"); setPayer(member.userId); setOpen(null); }} />)}
    </People></View> : null}
    {open === "category" ? <View style={{ marginTop: 12 }}><Chips label="Category" options={CATEGORIES.map((value) => [value, value])} chosen={[category]} onPick={(value) => { setCategory(value); setOpen(null); }} /></View> : null}
    {open === "due" ? <View style={{ marginTop: 12 }}><DateChips label="Due" options={[...(receiptDay && receiptDay !== today ? [[receiptDay, `Receipt date, ${shortDate(receiptDay)}`] as [string, string]] : []),
      [today, "Today"], [addDays(today, 7), `In a week, ${shortDate(addDays(today, 7))}`], ["", "No due date"]]}
      chosen={due} onPick={(value) => { setDue(value); setOpen(null); }} /></View> : null}
    <Dashes gap={14} />
    {split}
  </Receipt>;

  const page = pad ? <View key="pad" style={{ flex: 1, gap: 18 }}>
    {receipt}
    {/* The figure in the space above, the keys under the thumb. */}
    <View style={{ flex: 1, minHeight: 96, justifyContent: "center", gap: 8 }}>{amountTop}{scanLinks}</View>
    <Keypad value={amount} onChange={setAmount} />
  </View> : <View key="bill" style={{ gap: 16 }}>
    {photo ? receipt : null}
    {amountTop}
    {slip}
    <ErrorText>{error}</ErrorText>
  </View>;
  const footer = pad
    ? <Button size="lg" block label="Done" disabled={!minor} onPress={() => { tap("select"); setPad(false); }} />
    : <Button size="lg" block label={minor ? `Add ${money(minor, currency)}` : "Add the bill"} busy={busy} disabled={!valid} onPress={() => void save()} />;
  return <Steps step={0} title="Add a bill" onBack={() => setPad(true)} onCancel={close} pages={[page]} footer={footer} count={0} />;
}

export default function AddExpense() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return <Sheet closing={closing} onClosed={leave}><AddBody close={() => setClosing(true)} /></Sheet>;
}
