import { useState } from "react";
import { Image, ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { memberName } from "../../src/lib/derive";
import { firstName } from "../../src/lib/format";
import { repairState, sentWhen } from "../../src/lib/homes";
import { useHome } from "../../src/homes";
import { failure, useApp } from "../../src/state";
import { SheetGone, SheetHead } from "../../src/ui/form";
import { useHomeFile } from "../../src/ui/homeFile";
import { Button, ErrorText, FITTED, State, T, tap } from "../../src/ui/kit";
import { Sheet } from "../../src/ui/sheet";
import { useTheme } from "../../src/ui/theme";
import { useToast } from "../../src/ui/toast";

/** One repair: where it has got to, what the landlord said, and what was sent. */
export default function HomeRepair() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/your-home"));
  return <Sheet closing={closing} onClosed={leave}><Body close={() => setClosing(true)} /></Sheet>;
}

function Body({ close }: { close(): void }) {
  const { c } = useTheme();
  const toast = useToast();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { backend, current, user } = useApp();
  const { loaded, load } = useHome(current?.commune.id);
  const found = loaded?.work.repairs.find((item) => item.id === id);
  // What it said when it opened stays while the drawer closes on a repair taken back.
  const [first] = useState(found);
  const repair = found ?? first;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!repair || !loaded || !current) return <SheetGone title="Repair" body="This one is no longer here." onClose={close} />;
  const { home, work } = loaded;
  const by = repair.sentBy === user?.id ? "you" : firstName(memberName(current, repair.sentBy));

  async function change(action: "withdraw" | "still_broken", said: string) {
    setBusy(true); setError("");
    try {
      await backend.homes.changeRepair(repair!, action);
      await load();
      tap("success"); toast(said); close();
    } catch (cause) { setError(failure(cause, "Couldn’t save that. Try again.")); } finally { setBusy(false); }
  }
  return <ScrollView style={FITTED} contentContainerStyle={{ padding: 20, paddingTop: 12, gap: 14 }}>
    <SheetHead title={repair.title} onClose={close} />
    <State {...repairState(repair, work.today)} />
    {repair.reply ? <View style={{ padding: 14, gap: 4, borderRadius: 14, backgroundColor: c.settled }}>
      <T kind="body" color={c.onSettled}>{repair.reply}</T>
      <T kind="label" color={c.onSettled} style={{ fontWeight: "600" }}>{home.operator}</T>
    </View> : null}
    {repair.detail ? <T kind="body">{repair.detail}</T> : null}
    {repair.fileId ? <Photo id={repair.fileId} /> : null}
    {repair.passedTo && repair.status !== "fixed" ? <T kind="note" muted>{home.operator} has passed this to {repair.passedTo}.</T> : null}
    <T kind="note" muted>Sent by {by} {sentWhen(repair.sentAt, work.today)}. Only your commune sees who.</T>
    <ErrorText>{error}</ErrorText>
    {repair.status === "booked" ? null : <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
      {repair.status === "new" ? <Button variant="secondary" label="Take it back" busy={busy} onPress={() => void change("withdraw", "Taken back.")} />
        : <Button variant="secondary" label="It’s still broken" busy={busy} onPress={() => void change("still_broken", `${home.operator} knows it’s still broken.`)} />}
    </View>}
  </ScrollView>;
}

function Photo({ id }: { id: string }) {
  const { c } = useTheme();
  const { picture, problem, open } = useHomeFile(id, "Photo", true);
  if (problem) return <View style={{ gap: 8, alignItems: "flex-start" }}><ErrorText>{problem}</ErrorText><Button size="sm" variant="secondary" label="Try again" onPress={() => void open()} /></View>;
  // Its place is kept while it opens, so the drawer doesn't jump.
  return <View style={{ height: 260, borderRadius: 14, overflow: "hidden", backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}>
    {picture ? <Image source={{ uri: picture }} accessibilityLabel="What was sent with the repair" resizeMode="contain" style={{ width: "100%", height: "100%" }} /> : <T kind="label" muted>Opening the photo…</T>}
  </View>;
}
