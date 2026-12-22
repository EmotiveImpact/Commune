import { clearFresh, markFresh } from "../src/lib/fresh";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, Keyboard, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams, useRouter } from "expo-router";
import { activeMembers, CURRENCY_WORD } from "../src/lib/derive";
import type { CurrencyCode } from "../src/lib/types";
import { addDays, amountShares, equalShares, money, parseAmount, shortDate } from "../src/lib/format";
import { readReceipt, scanReceipt } from "../src/lib/receiptReader";
import { addsUp, type ReceiptItems } from "../src/lib/receiptText";
import type { Claims, ExtrasBy } from "../src/lib/itemSplit";
import { billItems, guestName, isGuest, itemShares } from "../src/lib/billItems";
import { firstName } from "../src/lib/format";
import { WhoHad, type Eater } from "../src/ui/whohad";
import { appIds, changesFor, claimsFor, claimsFrom, tableBody, tableServer, type Opened } from "../src/lib/table";
import { useTableLive } from "../src/tableLive";
import { TableCode, TableRow } from "../src/ui/tablePanel";
import { failure, useApp } from "../src/state";
import { Button, ErrorText, T, tap, Panel, TextLink } from "../src/ui/kit";
import { BillSlip } from "../src/ui/billslip";
import { AmountField } from "../src/ui/form";
import { Steps } from "../src/ui/steps";
import { Sheet } from "../src/ui/sheet";
import { useToast } from "../src/ui/toast";
import { useTheme } from "../src/ui/theme";


/**
 * Add a bill to the commune in view, on one page. The amount comes first, on
 * the phone's own number keyboard as in every sheet; Done puts the keyboard
 * away and leaves the amount at the top, with the bill under it as one slip:
 * its name, three small choices (who paid, category, due date) that open in
 * place, and who shares it, equally or by amount. Tap the amount to type it again.
 *
 * A receipt can fill it in: the phone scans it, reads the total, the shop and
 * the date itself (nothing is sent anywhere), and shows the slip to check.
 * The photo is kept with the bill; a long receipt is taken in several photos,
 * joined where their lines repeat, and all of them are kept. When it reads
 * the lines too, the bill can be split by item: "Who had what" lists them,
 * each person's part is what they had plus their share of the service, and
 * who had what is kept with the bill. Someone at the table who isn't in the
 * commune can have lines; their part sits with whoever paid.
 */
function AddBody({ close }: { close: () => void }) {
  const { c } = useTheme();
  const toast = useToast();
  const { current, user, today, addExpense, myPayLinks, loadMyPayLinks } = useApp();
  const people = current ? activeMembers(current) : [];
  // Home's "Bills to add" opens this with the bill's name filled in.
  const { title: named } = useLocalSearchParams<{ title?: string }>();
  const [title, setTitle] = useState(typeof named === "string" ? named.slice(0, 80) : "");
  const [amount, setAmount] = useState("");
  const [payer, setPayer] = useState(user?.id ?? "");
  const [included, setIncluded] = useState<string[]>(people.map((member) => member.userId));
  const [category, setCategory] = useState("Other");
  const [due, setDue] = useState<string>(addDays(today, 7));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The receipt's photos, read together and kept with the bill (a long one is taken in parts), and what came of
  // reading them: everything ("read"), a total nothing called a total ("unsure"), no total ("blank"), or a phone
  // with nothing to read it with ("manual").
  const [parts, setParts] = useState<string[]>([]);
  const photo = parts[0] ?? null;
  const [unjoined, setUnjoined] = useState(0);
  const [reading, setReading] = useState<"idle" | "busy" | "read" | "unsure" | "foreign" | "blank" | "manual">("idle");
  const [readIn, setReadIn] = useState<CurrencyCode | null>(null);
  const [receiptDay, setReceiptDay] = useState<string | null>(null);
  // The name the last receipt gave the bill, so another scan may replace it but never what was typed.
  const [readTitle, setReadTitle] = useState("");
  // The amount alone with the keyboard up until Done, then the slip under it.
  const [pad, setPad] = useState(true);
  // Split equally, or by the amount each person typed (blank means not on the bill).
  const [byAmount, setByAmount] = useState(false);
  const [typed, setTyped] = useState<Record<string, string>>({});
  // The receipt's lines, who had each, and whether the bill is split by them ("Who had what" open or not).
  const [items, setItems] = useState<ReceiptItems | null>(null);
  const [claims, setClaims] = useState<Claims>({});
  const [guests, setGuests] = useState<string[]>([]);
  const [extrasBy, setExtrasBy] = useState<ExtrasBy>("what-they-had");
  const [byItem, setByItem] = useState(false);
  const [whoOpen, setWhoOpen] = useState(false);
  // The table: everyone at the meal ticks what they had on their own phone, and the ticks arrive here.
  const server = tableServer();
  const [table, setTable] = useState<Opened | null>(null);
  const [opening, setOpening] = useState(false);
  const [tableError, setTableError] = useState("");
  const [codeOpen, setCodeOpen] = useState(false);
  // People this phone put at the table (a housemate without their phone, or a guest typed here): their id there, and here.
  const [added, setAdded] = useState<Record<string, string>>({});
  const claimsNow = useRef(claims);
  claimsNow.current = claims;
  // Ticks made here for someone the table doesn't know yet, waiting until they've been put at it.
  const pending = useRef<{ claims: Claims; missing: Set<string> } | null>(null);
  const seeded = useRef(false);
  const nameNow = useRef<(id: string) => string>(() => "");
  const live = useTableLive(server, table?.id ?? null, table ? { seat: table.seat } : null, {
    onGuest(id, ref) {
      if (!ref) return;
      setAdded((list) => ({ ...list, [id]: ref }));
      const wait = pending.current;
      if (!wait) return;
      wait.missing.delete(ref);
      idsNow.current = { ...idsNow.current, [id]: ref };
      if (!wait.missing.size) { pending.current = null; live.send({ t: "sync", claims: claimsFor(wait.claims, idsNow.current) }); }
    },
  });
  const hostState = live.state?.members ? live.state : null;
  const ids = useMemo(() => hostState ? appIds(hostState, added) : {}, [hostState, added]);
  const idsNow = useRef(ids);
  idsNow.current = ids;
  // Opened straight from a link, the account and commune can arrive after the
  // first render: the payer is still you and everyone still shares it.
  const everyone = people.map((member) => member.userId).join(",");
  useEffect(() => { if (!payer && user?.id) setPayer(user.id); }, [payer, user?.id]);
  useEffect(() => { if (!included.length && everyone) setIncluded(everyone.split(",")); }, [everyone]); // eslint-disable-line react-hooks/exhaustive-deps
  // What this phone changed, sent to the table: one line at a time, adding anyone it doesn't know first.
  function sendChanges(before: Claims, after: Claims, lineCount: number) {
    const { sets, missing } = changesFor(before, after, lineCount, idsNow.current);
    if (missing.length) {
      pending.current = { claims: after, missing: new Set(missing) };
      for (const id of missing) live.send({ t: "guest", name: firstName(nameNow.current(id)) || "Guest", ref: id, member: isGuest(id) ? undefined : id });
    }
    for (const set of sets) live.send({ t: "set", ...set });
  }
  // Ticks from the table become the list here. Once, when it opens, what was handed out here already goes to it.
  useEffect(() => {
    if (!hostState) return;
    if (!seeded.current) {
      seeded.current = true;
      if (Object.keys(claimsNow.current).length) { sendChanges({}, claimsNow.current, hostState.lines.length); return; }
    }
    if (pending.current) return;
    setClaims(claimsFrom(hostState, ids));
    const atTable = Object.values(ids).filter(isGuest);
    setGuests((list) => atTable.every((id) => list.includes(id)) ? list : [...list, ...atTable.filter((id) => !list.includes(id))]);
  }, [hostState, ids]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (server && myPayLinks === null) void loadMyPayLinks().catch(() => undefined); }, [server]); // eslint-disable-line react-hooks/exhaustive-deps
  const totalNow = parseAmount(amount);
  useEffect(() => { if (hostState && totalNow && totalNow !== hostState.totalMinor) live.send({ t: "sync", totalMinor: totalNow }); }, [totalNow, !!hostState]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!current) return null;
  const currency = current.commune.currency;
  const minor = parseAmount(amount);
  let shares: Array<{ userId: string; amountMinor: number }> | null = null;
  let leftMinor = 0;
  const memberIds = people.map((member) => member.userId);
  const byLines = byItem && items && minor ? itemShares(items, claims, minor, memberIds, guests, payer, extrasBy) : null;
  if (byItem) shares = byLines?.shares ?? null;
  else if (byAmount && minor) { const split = amountShares(minor, memberIds, typed); shares = split.shares; leftMinor = split.leftMinor; }
  else try { if (minor && included.length) shares = equalShares(minor, included); } catch { shares = null; }
  const valid = !!title.trim() && !!shares && !!payer;

  // Each share is on the slip already, so the note only says what to do next.
  let help = "Tap someone to leave them out or put them back.";
  if (!minor) help = "Type the amount, then choose who shares it.";
  else if (!included.length) help = "Choose at least one person to share it.";
  else if (!shares) help = "That’s less than a penny each.";

  // A new receipt, or none, means a new list: the old table closes.
  function dropTable() {
    if (!table) return;
    live.send({ t: "close" });
    setTable(null); setCodeOpen(false); setAdded({}); pending.current = null;
  }

  /** `more`: another part of the same receipt, read with the photos already taken. */
  async function snap(from: "camera" | "library", more = false) {
    setError("");
    try {
      const allowed = from === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!allowed.granted) {
        setError(from === "camera" ? "Allow the camera for Commune in Settings to scan receipts." : "Allow photos for Commune in Settings to choose a receipt.");
        return;
      }
      let taken: string[] = [];
      if (from === "camera") {
        // The phone's document scanner squares the receipt up and crops the table away. Where there isn't one, the ordinary camera.
        const scanned = await scanReceipt();
        if (scanned.status === "cancelled") return;
        if (scanned.status === "scanned") taken = scanned.pages?.length ? scanned.pages : [scanned.uri];
      }
      if (!taken.length) {
        const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.7 };
        // From the library, a long receipt's parts can be chosen together, in the order they're tapped.
        const picked = from === "camera"
          ? await ImagePicker.launchCameraAsync(options).catch(() => ImagePicker.launchImageLibraryAsync(options))
          : await ImagePicker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: true, selectionLimit: 6, orderedSelection: true });
        if (picked.canceled || !picked.assets?.length) return;
        taken = picked.assets.map((asset) => asset.uri);
      }
      const all = more ? [...parts, ...taken] : taken;
      setParts(all);
      setReceiptDay(null);
      tap("light");
      setReading("busy");
      const joined = await readReceipt(all, { today, monthFirst: currency === "USD" });
      if (!joined) { setReading("manual"); return; }
      const found = joined.reading;
      setUnjoined(joined.unjoined);
      if (found.amountMinor) setAmount((found.amountMinor / 100).toFixed(2));
      if (found.title && (!title.trim() || title === readTitle)) { setTitle(found.title); setReadTitle(found.title); }
      if (found.category && category === "Other") setCategory(found.category);
      // A receipt from today is due today. An older one keeps the usual week, with its own date offered beside it.
      if (found.date) { setReceiptDay(found.date); if (found.date === today) setDue(today); }
      // A receipt printed in other money keeps its figure: nothing is converted, so the person is told to check.
      const foreign = !!found.currency && found.currency !== currency;
      setReadIn(foreign ? found.currency : null);
      setReading(!found.amountMinor ? "blank" : foreign ? "foreign" : found.amountSure ? "read" : "unsure");
      // Two or more lines read: the bill can be split by them. A new receipt starts the list again.
      setItems(found.items && found.items.lines.length >= 2 ? found.items : null);
      setClaims({}); setGuests([]); setByItem(false); setWhoOpen(false); dropTable();
      if (found.amountMinor) {
        // Straight to the slip, so everything it filled in can be checked at once.
        tap("success");
        Keyboard.dismiss();
        setPad(false);
      }
    } catch (cause) {
      setError(failure(cause, "Couldn’t open the camera. Try again."));
    }
  }
  const unsnap = () => { dropTable(); setParts([]); setUnjoined(0); setReading("idle"); setReceiptDay(null); setReadIn(null); setItems(null); setClaims({}); setGuests([]); setByItem(false); setWhoOpen(false); };

  const fullNameOf = (id: string) => isGuest(id) ? guestName(id) : id === user?.id ? user?.name ?? "You" : people.find((member) => member.userId === id)?.name ?? "";
  nameNow.current = fullNameOf;
  const eaters: Eater[] = [
    ...people.map((member) => ({ id: member.userId, name: member.userId === user?.id ? user?.name ?? member.name : member.name, label: member.userId === user?.id ? "You" : firstName(member.name) })),
    ...guests.map((id) => ({ id, name: guestName(id), label: guestName(id) })),
  ];
  const payerName = payer === user?.id ? "you" : firstName(people.find((member) => member.userId === payer)?.name ?? "");
  const lineCount = items?.lines.length ?? 0;
  const untaken = byLines?.split.untaken ?? lineCount;
  const offBy = byLines?.split.offByMinor ?? 0;
  const hasService = !!items?.extras.some((extra) => extra.kind === "service" && extra.minor > 0);
  const byItemSlip = items ? {
    on: byItem,
    choose: () => { setByItem(true); if (!Object.keys(claims).length) { Keyboard.dismiss(); setWhoOpen(true); } },
    leave: () => setByItem(false),
    // Only people who had something, and whoever paid, so the slip stays short.
    lines: eaters.filter((eater) => byLines?.split.parts[eater.id] || eater.id === payer).map((eater) => {
      const part = byLines?.split.parts[eater.id];
      const words = isGuest(eater.id) ? `Not on Commune, pays ${payerName} back` : eater.id === payer ? "Paid the bill" : part ? `Owes ${payerName}` : "Had nothing";
      return { id: eater.id, fullName: fullNameOf(eater.id), name: eater.label, words, minor: part ? part.itemsMinor + part.extrasMinor : null };
    }),
    status: untaken ? `${untaken} ${untaken === 1 ? "item" : "items"} to go` : offBy ? "The items don’t add up to the total yet" : `All ${lineCount} picked${hasService ? ", service included" : ""}`,
    tone: (untaken ? "todo" : offBy ? "wrong" : "done") as "todo" | "wrong" | "done",
    open: () => { Keyboard.dismiss(); setWhoOpen(true); },
    openLabel: untaken || offBy ? "Who had what" : "See the items",
  } : undefined;

  function changeItems(nextItems: ReceiptItems, nextClaims: Claims) {
    const before = claims;
    setItems(nextItems); setClaims(nextClaims);
    if (!hostState) return;
    // A line split, taken off or added moves the lines along, so the whole list goes again.
    if (nextItems !== items) live.send({ t: "sync", items: nextItems, claims: claimsFor(nextClaims, idsNow.current), totalMinor: minor });
    else sendChanges(before, nextClaims, nextItems.lines.length);
  }
  function changeExtrasBy(value: ExtrasBy) {
    setExtrasBy(value);
    if (hostState) live.send({ t: "sync", extrasBy: value });
  }
  async function openTable() {
    if (!server || !items || !minor || !user) return;
    setOpening(true); setTableError("");
    try {
      const response = await fetch(`${server}/api/tables`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(tableBody({ title: title.trim() || current!.commune.name, day: receiptDay ?? today, currency, hostName: user.name, hostId: user.id,
          payLinks: myPayLinks, items, totalMinor: minor, extrasBy })),
      });
      const made = await response.json() as Opened & { error?: string };
      if (!response.ok || !made.id) throw new Error(made.error);
      seeded.current = false;
      setTable({ id: made.id, seat: made.seat, url: made.url });
      tap("success");
      Keyboard.dismiss();
      setCodeOpen(true);
    } catch {
      setTableError("Couldn’t open the table. Check your signal and try again.");
    } finally { setOpening(false); }
  }
  // The table closes when the bill is added or put away; friends can still see what they owe until it's cleared.
  const closeTable = () => { if (table) live.send({ t: "close" }); };
  const leave = () => { closeTable(); close(); };

  async function save() {
    if (!valid || !shares || !minor) return;
    setBusy(true); setError("");
    // Marked before saving, so the lists that redraw with it can slide it in.
    markFresh(current!.commune.id, title.trim(), minor);
    try {
      const kept = byItem && items ? billItems(items, claims, extrasBy, fullNameOf) : null;
      const result = await addExpense(current!.commune.id, { title: title.trim(), amountMinor: minor, category, dueOn: due || null, paidByUserId: payer, shares }, parts, kept);
      closeTable();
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

  const readWords: Record<typeof reading, [string, string]> = {
    idle: ["", ""], busy: [parts.length > 1 ? `Reading ${parts.length} photos…` : "Reading the receipt…", ""],
    read: ["Read from your receipt", `${parts.length > 1 ? `${parts.length} photos joined, ` : ""}${items ? `${items.lines.length} items found. ` : ""}Check it before adding.`.replace(/^./, (first) => first.toUpperCase())],
    unsure: [`Is ${minor ? money(minor, currency) : "this"} the total?`, "No line said total, so check it."],
    foreign: [`This receipt is in ${readIn ? CURRENCY_WORD[readIn] : "other money"}`, `The bill is in ${CURRENCY_WORD[currency]}, so check the amount.`],
    blank: ["Couldn’t find the total", `Type the amount. The ${parts.length > 1 ? "photos stay" : "photo stays"} with the bill.`],
    manual: ["Receipt attached", `Type the amount. The ${parts.length > 1 ? "photos stay" : "photo stays"} with the bill.`],
  };
  // Read lines that don't come to the total: on a long receipt, most likely a part that wasn't photographed.
  const offAll = reading === "read" && items && minor ? addsUp(items, minor).offByMinor : 0;
  const [heading, words] = offAll > 0
    ? [`${money(offAll, currency)} of items missing`, parts.length > 1 && unjoined
      ? "Two of the photos don’t overlap. Add the part between them."
      : "Add the part that didn’t fit, with a line or two from the last photo."]
    : offAll < 0
      ? [`Items are ${money(-offAll, currency)} over the total`, "A line may be in two photos. Check them in Who had what."]
      : readWords[reading];
  const receipt = photo ? <Panel style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12 }}>
    <View>
      <Image source={{ uri: photo }} accessibilityLabel={parts.length > 1 ? `Your receipt, in ${parts.length} photos` : "Your receipt photo"} style={{ width: 44, height: 58, borderRadius: 6, backgroundColor: c.recessed }} />
      {parts.length > 1 ? <View style={{ position: "absolute", right: -6, bottom: -6, minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: "center", justifyContent: "center", backgroundColor: c.ink, borderWidth: 2, borderColor: c.surface }}>
        <T kind="note" style={{ color: c.surface, fontWeight: "600" }}>{parts.length}</T>
      </View> : null}
    </View>
    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
      {reading === "busy"
        ? <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><ActivityIndicator size="small" color={c.ink2} /><T kind="strong">{readWords.busy[0]}</T></View>
        : <T kind="strong">{heading}</T>}
      {reading !== "busy" ? <T kind="label" muted>{words}</T> : null}
      {offAll > 0 ? <View style={{ alignSelf: "flex-start", marginTop: 6 }}><Button size="sm" variant="secondary" label="Add a photo" onPress={() => void snap("camera", true)} /></View> : null}
    </View>
    {reading === "busy" ? null : <View style={{ gap: 4 }}>
      <Button size="sm" variant="quiet" label="Retake" onPress={() => void snap("camera")} />
      <Button size="sm" variant="quiet" label="Remove" onPress={unsnap} />
    </View>}
  </Panel>
    : null;
  const scanLinks = photo ? null : <View style={{ flexDirection: "row", justifyContent: "center", gap: 24 }}>
    <TextLink muted label="Scan a receipt" onPress={() => void snap("camera")} />
    <TextLink muted label="Choose a photo" accessibilityLabel="Choose a receipt photo" onPress={() => void snap("library")} />
  </View>;

  // The amount stays at the top of the page; tap it and the keyboard comes back up.
  const amountTop = <View style={{ paddingTop: 4 }}>
    <AmountField value={amount} onChange={setAmount} currency={currency} label="Amount" autoFocus={pad}
      hint={<T kind="label" muted style={{ textAlign: "center" }}>{current.commune.name}{pad ? "" : " · Tap to change"}</T>} />
  </View>;
  const slip = <BillSlip people={people} currency={currency} totalMinor={minor ?? 0} title={title} onTitle={setTitle} autoFocusTitle={!title}
    payer={payer} onPayer={setPayer} category={category} onCategory={setCategory} due={due} onDue={setDue}
    dueOptions={[...(receiptDay && receiptDay !== today ? [[receiptDay, `Receipt date, ${shortDate(receiptDay)}`] as [string, string]] : []),
      [today, "Today"], [addDays(today, 7), `In a week, ${shortDate(addDays(today, 7))}`], ["", "No due date"]]}
    byAmount={byAmount} onByAmount={setByAmount} included={included} onIncluded={setIncluded} typed={typed} onTyped={setTyped}
    shares={shares} leftMinor={leftMinor} help={help} byItem={byItemSlip} />;

  // Just the amount, so the sheet is only as tall as this and sits on the phone's keyboard.
  const page = pad ? <View key="pad" style={{ gap: 18, paddingTop: 12 }}>
    {receipt}
    <View style={{ gap: 12 }}>{amountTop}{scanLinks}</View>
  </View> : <View key="bill" style={{ gap: 16 }}>
    {photo ? receipt : null}
    {amountTop}
    {slip}
    <ErrorText>{error}</ErrorText>
  </View>;
  // "Who had what", beside the bill: every line, and who had it.
  const whoPage = items && !pad ? <View key="who">
    <WhoHad items={items} claims={claims} onChange={changeItems}
      people={eaters} onAddGuest={(name) => setGuests((list) => list.includes(`guest:${name}`) ? list : [...list, `guest:${name}`])}
      communeName={current.commune.name} extrasBy={extrasBy} onExtrasBy={changeExtrasBy} currency={currency} totalMinor={minor ?? 0} heading={title.trim() || "The receipt"}
      top={server && payer === user?.id && minor ? <TableRow state={hostState} opening={opening} error={tableError} onOpen={() => void openTable()} onShow={() => setCodeOpen(true)} /> : null} />
  </View> : null;
  // The code friends scan, beside the list.
  const codePage = table && whoPage ? <View key="code"><TableCode url={table.url} state={hostState} title={title.trim() || current.commune.name} /></View> : null;
  const footer = pad
    ? <Button size="lg" block label="Done" disabled={!minor} onPress={() => { tap("select"); Keyboard.dismiss(); setPad(false); }} />
    : codeOpen && codePage
      ? <Button size="lg" block label="See the list" onPress={() => { tap("select"); setCodeOpen(false); }} />
    : whoOpen
      ? <View style={{ gap: 8 }}>
        <T kind="label" muted style={{ textAlign: "center" }}>{untaken ? `${untaken} ${untaken === 1 ? "item" : "items"} to go. Tap one to say who had it.` : offBy ? "Fix the lines so they come to the total." : "Everything’s picked."}</T>
        <Button size="lg" block label="Done" onPress={() => { tap("select"); Keyboard.dismiss(); setByItem(true); setWhoOpen(false); }} />
      </View>
      : <Button size="lg" block label={minor ? `Add ${money(minor, currency)}` : "Add the bill"} busy={busy} disabled={!valid} onPress={() => void save()} />;
  const showCode = codeOpen && !!codePage;
  return <Steps step={showCode ? 2 : whoOpen ? 1 : 0} title={showCode ? "The table" : whoOpen ? "Who had what" : "Add a bill"}
    onBack={() => showCode ? setCodeOpen(false) : whoOpen ? setWhoOpen(false) : setPad(true)} onCancel={leave}
    pages={whoPage ? (codePage ? [page, whoPage, codePage] : [page, whoPage]) : [page]} footer={footer} count={0} fit={pad} />;
}

export default function AddExpense() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return <Sheet closing={closing} onClosed={leave}><AddBody close={() => setClosing(true)} /></Sheet>;
}
