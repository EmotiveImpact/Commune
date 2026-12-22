import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Plus } from "lucide-react-native";
import { failure, useApp } from "../src/state";
import { Button, ErrorText, FITTED, TextLink, tap } from "../src/ui/kit";
import { Chips, Field, SheetHead } from "../src/ui/form";
import { Sheet } from "../src/ui/sheet";
import { NOTE_KINDS, kindInfo, readNote, writeNote, type NoteDraft, type NoteKind } from "../src/lib/noteKinds";
import { useConfirm } from "../src/ui/confirm";
import { useToast } from "../src/ui/toast";
import { useTheme } from "../src/ui/theme";

/**
 * Add a note to the commune in view. What kind it is comes first, and each
 * kind has its own fields: Wi-Fi asks for the network and password, a contact
 * for their name, what they do, phone and email, and so on, the same as the
 * web app. Opened with ?id= it edits that note (earlier versions are kept) and
 * can remove it.
 */
export default function AddNote() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  // Opened straight from a link, the note may arrive after the first draw: the form starts again once, when it does.
  const { current } = useApp();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [seen, setSeen] = useState(false);
  if (!seen && id && current?.notes?.some((item) => item.id === id)) setSeen(true);
  return <Sheet closing={closing} onClosed={leave}><Body key={seen ? "found" : "waiting"} close={() => setClosing(true)} /></Sheet>;
}

function Body({ close }: { close(): void }) {
  const { c } = useTheme();
  const toast = useToast();
  const confirm = useConfirm();
  const { backend, current, refresh } = useApp();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [editing] = useState(() => (id ? current?.notes?.find((item) => item.id === id) ?? null : null));
  const [draft, setDraft] = useState<NoteDraft>(() => readNote(editing));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!current) return null;
  const info = kindInfo(draft.kind);
  const change = (patch: Partial<NoteDraft>) => { setDraft((now) => ({ ...now, ...patch })); setError(""); };
  const value = (label: string) => draft.values[label] ?? "";
  const setValue = (label: string, next: string) => change({ values: { ...draft.values, [label]: next } });

  function pickKind(kind: NoteKind) {
    // A title still as the last kind suggested it follows the new kind.
    const title = !draft.title.trim() || draft.title === kindInfo(draft.kind).title ? kindInfo(kind).title : draft.title;
    change({ kind, title });
  }

  async function save() {
    const input = writeNote(draft, editing);
    if ("error" in input) { setError(input.error); return; }
    setBusy(true); setError("");
    try {
      if (editing) await backend.updateNote(editing.id, { ...input, expectedVersion: editing.version ?? 1 });
      else await backend.addNote(current!.commune.id, input);
      await refresh();
      tap("success");
      toast(editing ? `${input.title} saved.` : `${input.title} added to ${current!.commune.name}.`);
      close();
    } catch (cause) {
      setError(failure(cause, editing ? "Couldn’t save the note. Try again." : "Couldn’t add the note. Try again."));
    } finally { setBusy(false); }
  }

  async function remove() {
    if (!editing) return;
    if (!(await confirm({ title: `Remove ${editing.title}?`, message: "It leaves Notes for everyone. Earlier versions are kept.", yes: "Remove", destructive: true }))) return;
    setBusy(true); setError("");
    try {
      await backend.removeNote(editing.id);
      await refresh();
      tap("success");
      toast(`${editing.title} removed.`);
      close();
    } catch (cause) {
      setError(failure(cause, "Couldn’t remove it. Try again."));
    } finally { setBusy(false); }
  }

  const extra = draft.extra;
  const setExtra = (index: number, part: 0 | 1, next: string) => change({ extra: extra.map((fact, i) => (i === index ? (part === 0 ? [next, fact[1]] : [fact[0], next]) : fact)) });
  // "Other" is nothing but free details, so it opens with one empty line to fill in.
  const lines = draft.kind === "other" && !extra.length ? [["", ""] as [string, string]] : extra;
  return <ScrollView style={FITTED} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingTop: 12, gap: 16 }}>
    <SheetHead title={editing ? "Edit note" : "Add a note"} sub={`Everyone in ${current.commune.name} can see it.`} onClose={close} />
    <Chips label="What kind" options={NOTE_KINDS.map((item) => [item.kind, item.pill])} chosen={[draft.kind]} onPick={pickKind} />
    <Field label="Title" value={draft.title} onChange={(title) => change({ title })} placeholder={info.titleHint} />
    {info.fields.map((field) => <View key={field.label} style={{ gap: 8 }}>
      <Field label={field.name} value={value(field.label)} onChange={(next) => setValue(field.label, next)} max={120}
        placeholder={field.placeholder} keyboardType={field.keyboard} plain={field.plain} />
      {field.picks ? <Chips label="" options={field.picks.map((pick) => [pick, pick])} chosen={[value(field.label)]} onPick={(pick) => setValue(field.label, pick)} /> : null}
    </View>)}
    <Field label={draft.kind === "rules" ? "The rules" : "A note (optional)"} value={draft.body} onChange={(body) => change({ body })} multiline max={2000}
      placeholder={info.bodyHint} />
    <View style={{ gap: 10 }}>
      {lines.map(([label, text], index) => <View key={index} style={{ flexDirection: "row", gap: 8 }}>
        <View style={{ width: 120 }}><Field label={index ? " " : draft.kind === "other" ? "Details" : "More details"} value={label} onChange={(next) => (lines === extra ? setExtra(index, 0, next) : change({ extra: [[next, ""]] }))} max={120} placeholder="Meter" /></View>
        <View style={{ flex: 1 }}><Field label=" " value={text} onChange={(next) => (lines === extra ? setExtra(index, 1, next) : change({ extra: [["", next]] }))} max={120} placeholder="Under the stairs" /></View>
      </View>)}
      {lines.length < 8 ? <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Plus size={15} color={c.ink} /><TextLink label={lines.length ? "Add another detail" : "Add a detail"} onPress={() => change({ extra: [...lines, ["", ""]] })} />
      </View> : null}
    </View>
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label={editing ? "Save note" : "Add note"} busy={busy} onPress={() => void save()} />
    {editing ? <Button block variant="danger" label="Remove note" disabled={busy} onPress={() => void remove()} /> : null}
  </ScrollView>;
}
