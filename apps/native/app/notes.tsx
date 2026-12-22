import { useState } from "react";
import { Linking, Platform, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { Pencil, Plus } from "lucide-react-native";
import { SECRET } from "../src/lib/derive";
import { EMAIL, noteKind, ruleLines, shownFacts, shownLabel } from "../src/lib/noteKinds";
import type { Note } from "../src/lib/types";
import { useApp } from "../src/state";
import { useTheme } from "../src/ui/theme";
import { Body, Pad } from "../src/ui/chrome";
import { Button, Panel, T, TextLink, tap } from "../src/ui/kit";
import { useToast } from "../src/ui/toast";

const PHONE = /^\+?[\d ()-]{7,}$/;

/** Every note in full, each with Edit, which opens the same sheet as Add a note. */
export default function Notes() {
  const { current } = useApp();
  const { c } = useTheme();
  const router = useRouter();
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  // A note opened from search comes first and is marked.
  const notes = [...(current?.notes ?? [])].sort((a, b) => Number(b.id === focus) - Number(a.id === focus));
  return <Body>
    <Pad gap={12}>
      {notes.length ? notes.map((note) => <NoteCard key={note.id} note={note} focused={note.id === focus}
        onEdit={() => router.push({ pathname: "/add-note", params: { id: note.id } })} />)
        : <Panel pad><T kind="body" muted>Nothing written down in {current?.commune.name} yet.</T></Panel>}
      <Button variant="secondary" block label="Add a note" icon={<Plus size={16} color={c.ink} />} onPress={() => router.push("/add-note")} />
    </Pad>
  </Body>;
}

/**
 * One note: its kind and title with Edit on the right, then its details in a
 * label column. Passwords and codes stay hidden until asked for, phones can be
 * called, emails written to, and house rules read as a list.
 */
function NoteCard({ note, focused, onEdit }: { note: Note; focused: boolean; onEdit(): void }) {
  const { c } = useTheme();
  const toast = useToast();
  const [shown, setShown] = useState<number[]>([]);
  const kind = noteKind(note.pill);
  const facts = shownFacts(note);
  const text = note.body || note.lede || "";
  const rules = kind === "rules" ? ruleLines(text) : [];
  const mono = Platform.OS === "ios" ? "Menlo" : "monospace";
  async function copy(label: string, value: string) {
    await Clipboard.setStringAsync(value);
    tap();
    toast(`Copied ${label.toLowerCase()}.`);
  }
  return <Panel pad style={focused ? { backgroundColor: c.settled, borderColor: c.action } : null}>
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        {note.pill && note.pill !== note.title ? <T kind="label" muted>{note.pill}</T> : null}
        <T kind="strong">{note.title}</T>
      </View>
      <Button size="sm" variant="secondary" label="Edit" accessibilityLabel={`Edit ${note.title}`} icon={<Pencil size={13} color={c.ink} />} onPress={onEdit} />
    </View>
    {facts.length ? <View style={{ gap: 6 }}>{facts.map(([label, value], index) => {
      const secret = SECRET.test(label);
      const hidden = secret && !shown.includes(index);
      const phone = !secret && PHONE.test(value.trim());
      const email = !secret && EMAIL.test(value.trim());
      return <View key={index} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 24 }}>
        <T kind="label" muted style={{ width: 84 }}>{shownLabel(label)}</T>
        <Text selectable style={secret && !hidden ? { flex: 1, fontFamily: mono, fontSize: 13, color: c.ink } : { flex: 1, fontSize: 13, fontWeight: "500", color: c.ink, letterSpacing: hidden ? 1.1 : 0 }}>
          {hidden ? "••••••••" : value}
        </Text>
        {secret ? <View style={{ flexDirection: "row", gap: 14 }}>
          <TextLink label={hidden ? "Show" : "Hide"} accessibilityLabel={`${hidden ? "Show" : "Hide"} ${note.title} ${label.toLowerCase()}`}
            onPress={() => setShown(hidden ? [...shown, index] : shown.filter((item) => item !== index))} />
          <TextLink label="Copy" accessibilityLabel={`Copy ${note.title} ${label.toLowerCase()}`} onPress={() => void copy(label, value)} />
        </View> : phone ? <TextLink label="Call" accessibilityLabel={`Call ${note.title}`} onPress={() => void Linking.openURL(`tel:${value.replace(/[^\d+]/g, "")}`)} />
          : email ? <TextLink label="Email" accessibilityLabel={`Email ${note.title}`} onPress={() => void Linking.openURL(`mailto:${value.trim()}`)} /> : null}
      </View>;
    })}</View> : null}
    {rules.length ? <View style={{ gap: 6 }}>{rules.map((rule, index) => <View key={index} style={{ flexDirection: "row", gap: 10 }}>
      <T kind="label" muted style={{ width: 16, textAlign: "right" }}>{index + 1}</T>
      <T kind="body" style={{ flex: 1 }}>{rule}</T>
    </View>)}</View> : text ? <T kind="body" muted={!!facts.length}>{text}</T> : null}
  </Panel>;
}
