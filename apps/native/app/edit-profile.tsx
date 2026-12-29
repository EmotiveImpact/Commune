import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { ownEmail } from "../src/lib/account";
import { usePrefs } from "../src/prefs";
import { failure, useApp } from "../src/state";
import { Avatar, Button, ErrorText, FITTED, T, TextLink, tap } from "../src/ui/kit";
import { useFace } from "../src/ui/faces";
import { pickPhoto } from "../src/ui/pickPhoto";
import { Field, SheetHead } from "../src/ui/form";
import { Sheet } from "../src/ui/sheet";
import { useToast } from "../src/ui/toast";

/** Edit profile: your photo and name. The keyboard waits until you tap the field. */
export default function EditProfile() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/profile"));
  return <Sheet closing={closing} onClosed={leave}><Body close={() => setClosing(true)} /></Sheet>;
}

function Body({ close }: { close(): void }) {
  const toast = useToast();
  const { user, backend, refresh } = useApp();
  const shared = backend.mode === "server";
  const { setDisplayName, photoUri, setPhotoUri } = usePrefs();
  // The sample account already shows a portrait, so the link offers your own instead of "add".
  const shown = useFace(user?.name || "You", 88);
  async function choosePhoto() {
    setError("");
    const picked = await pickPhoto(true).catch(() => null);
    if (picked === "denied") { setError("Allow photos for Commune in Settings to choose a picture."); return; }
    if (picked) { setPhotoUri(picked); tap("success"); }
  }
  const [name, setName] = useState(user?.name ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    if (busy) return;
    const next = name.trim().replace(/\s+/g, " ");
    if (!next) { setError("Your name can’t be empty."); return; }
    if (shared) {
      setBusy(true); setError("");
      try {
        if (next !== user?.name) { await backend.setName(next); await refresh(); }
      } catch (cause) { setError(failure(cause, "Commune couldn’t save your name. Try again.")); return; } finally { setBusy(false); }
    } else setDisplayName(next);
    tap("success");
    toast("Your profile is updated.");
    close();
  }
  return <ScrollView style={FITTED} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingTop: 12, gap: 16 }}>
    <SheetHead title="Edit profile" sub={ownEmail(user)} onClose={close} />
    <View style={{ alignItems: "center", gap: 6, paddingVertical: 4 }}>
      <Avatar name={user?.name || "You"} size={88} />
      <View style={{ flexDirection: "row", gap: 18 }}>
        <TextLink label={photoUri ? "Change photo" : shown ? "Use your own photo" : "Add a photo"} onPress={() => void choosePhoto()} />
        {photoUri ? <TextLink muted label="Remove" accessibilityLabel="Remove your photo" onPress={() => setPhotoUri(null)} /> : null}
      </View>
    </View>
    <Field label="Your name" value={name} onChange={(value) => { setName(value); setError(""); }} max={48} placeholder="Maya Chen" />
    <T kind="note" muted>{shared ? "Everyone in your communes sees this name. Your photo stays on this phone." : "This is how you appear on this phone."}</T>
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label="Save" busy={busy} onPress={() => void save()} />
  </ScrollView>;
}
