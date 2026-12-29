import { useRef, useState } from "react";
import { Image, ScrollView, Switch, View } from "react-native";
import { useRouter } from "expo-router";
import { Camera, ImagePlus } from "lucide-react-native";
import { requestId } from "../src/lib/format";
import { useHome, useLandlord } from "../src/homes";
import { failure, useApp } from "../src/state";
import { Field, SheetGone, SheetHead } from "../src/ui/form";
import { Button, ErrorText, FITTED, T, tap } from "../src/ui/kit";
import { repairPhoto, type RepairPhoto } from "../src/ui/repairPhoto";
import { Sheet } from "../src/ui/sheet";
import { useTheme } from "../src/ui/theme";
import { useToast } from "../src/ui/toast";

/** Tell the landlord about something broken, with a photo if it helps. */
export default function HomeReport() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/your-home"));
  return <Sheet closing={closing} onClosed={leave}><Body close={() => setClosing(true)} /></Sheet>;
}

function Body({ close }: { close(): void }) {
  const { c } = useTheme();
  const toast = useToast();
  const { backend, current } = useApp();
  const landlord = useLandlord();
  const communeId = current?.commune.id;
  const { load } = useHome(communeId);
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [photo, setPhoto] = useState<RepairPhoto | null>(null);
  const [busy, setBusy] = useState(false);
  // A big photo takes a moment to get ready; the report waits for it.
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  // One id for this report, so a retry after a dropped connection cannot send it twice.
  const [ask] = useState(requestId);
  // The photo is sent once, however many times the report is tried.
  const sent = useRef<{ photo: RepairPhoto; id: string } | null>(null);
  if (!landlord || !communeId) return <SheetGone title="Report a repair" body="No landlord pays for this commune." onClose={close} />;

  async function choose(from: "camera" | "library") {
    setError(""); setAdding(true);
    try {
      const picked = await repairPhoto(from);
      if (picked === "denied") setError(from === "camera" ? "Allow the camera for Commune in Settings to take a photo." : "Allow photos for Commune in Settings to choose one.");
      else if (picked) setPhoto(picked);
    } catch (cause) { setError(failure(cause, "That photo couldn’t be read. Choose another one.")); } finally { setAdding(false); }
  }
  async function send() {
    if (title.trim().length < 3) { setError("Say what’s wrong in a few words."); return; }
    setBusy(true); setError("");
    try {
      if (photo && sent.current?.photo !== photo) sent.current = { photo, id: await backend.homes.keepPhoto(photo.base64) };
      await backend.homes.report(communeId!, { title: title.trim(), detail: detail.trim(), urgent, fileId: photo ? sent.current!.id : null, requestId: ask });
      await load();
      tap("success");
      toast(`Sent to ${landlord}.`);
      close();
    } catch (cause) { setError(failure(cause, "Couldn’t send it. Try again.")); } finally { setBusy(false); }
  }

  return <ScrollView style={FITTED} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingTop: 12, gap: 16 }}>
    <SheetHead title="Report a repair" onClose={close} />
    <Field label="What’s wrong?" value={title} onChange={(value) => { setTitle(value); setError(""); }} placeholder="The boiler won’t light" />
    <Field label="Anything that helps (optional)" value={detail} onChange={setDetail} max={600} multiline />
    {photo ? <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Image source={{ uri: photo.uri }} accessibilityLabel="Your photo of the repair" style={{ width: 64, height: 64, borderRadius: 12, backgroundColor: c.recessed }} />
      <View style={{ flex: 1 }} />
      <Button size="sm" variant="secondary" label="Remove" accessibilityLabel="Remove the photo" disabled={busy} onPress={() => setPhoto(null)} />
    </View> : <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      <Button size="sm" variant="secondary" label="Take a photo" icon={<Camera size={16} color={c.ink} />} disabled={busy || adding} onPress={() => void choose("camera")} />
      <Button size="sm" variant="secondary" label="Choose one" accessibilityLabel="Choose a photo" icon={<ImagePlus size={16} color={c.ink} />} disabled={busy || adding} onPress={() => void choose("library")} />
    </View>}
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <T kind="strong">It can’t wait</T>
        <T kind="label" muted>No heating or water, a leak, or a door that won’t lock. If you smell gas, ring 0800 111 999 first.</T>
      </View>
      <Switch accessibilityLabel="It can’t wait" value={urgent} disabled={busy} onValueChange={(on) => { tap("select"); setUrgent(on); }} trackColor={{ true: c.action, false: c.recessed }} ios_backgroundColor={c.recessed} />
    </View>
    <T kind="note" muted>{landlord} sees your words, the photo and which home it is, and can pass them to whoever fixes it. They aren’t told who sent it.</T>
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label="Send it" busy={busy} disabled={adding} onPress={() => void send()} />
  </ScrollView>;
}
