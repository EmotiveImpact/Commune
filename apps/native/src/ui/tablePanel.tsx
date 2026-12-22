import { Share, View } from "react-native";
import { ChevronRight, Share2, Users } from "lucide-react-native";
import { tableWords, type TableState } from "../lib/table";
import { Button, ErrorText, Faces, Panel, Row, T } from "./kit";
import { QrCode } from "./qr";
import { useTheme } from "./theme";

/**
 * At the top of "Who had what", for whoever paid: open the table, so everyone
 * ticks what they had on their own phone. Once it's open, how far it has got,
 * and the code again.
 */
export function TableRow({ state, opening, error, onOpen, onShow }: {
  state: TableState | null; opening: boolean; error: string; onOpen(): void; onShow(): void;
}) {
  const { c } = useTheme();
  const icon = <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}><Users size={17} color={c.ink} /></View>;
  const chevron = <ChevronRight size={18} color={c.ink2} />;
  if (!state) return <View style={{ gap: 6 }}>
    <Panel>
      <Row first left={icon} onPress={opening ? undefined : onOpen} title={opening ? "Opening the table…" : "Let the table pick"}
        meta={<T kind="label" muted>Everyone ticks what they had on their own phone. No app needed.</T>} right={chevron} />
    </Panel>
    {error ? <ErrorText>{error}</ErrorText> : null}
  </View>;
  const words = tableWords(state);
  const friends = state.people.filter((person) => person.id !== state.hostId && !person.added).map((person) => person.name);
  return <Panel>
    <Row first left={friends.length ? <Faces names={friends} size={28} /> : icon} onPress={onShow} title={words.joined}
      meta={<T kind="label" muted>{words.togo} · Show the code</T>} right={chevron} />
  </Panel>;
}

/** The code friends scan, the link to send, and who has joined so far. */
export function TableCode({ url, state, title }: { url: string; state: TableState | null; title: string }) {
  const { c } = useTheme();
  const words = state ? tableWords(state) : null;
  const friends = state ? state.people.filter((person) => person.id !== state.hostId) : [];
  return <View style={{ gap: 16, alignItems: "center", paddingTop: 4 }}>
    <View style={{ alignItems: "center", gap: 4 }}>
      <T kind="title" accessibilityRole="header" style={{ textAlign: "center" }}>Scan to pick what you had</T>
      <T kind="body" muted style={{ textAlign: "center" }}>Friends tick their own on their phone. Housemates can open it in Commune.</T>
    </View>
    <View style={{ padding: 14, borderRadius: 20, backgroundColor: "#fff", borderWidth: 1, borderColor: c.outline2 }}>
      <QrCode value={url} size={228} label={`QR code for the table for ${title}`} />
    </View>
    <View style={{ alignSelf: "stretch" }}>
      <Button block size="md" variant="secondary" label="Send the link instead" icon={<Share2 size={16} color={c.ink} />}
        onPress={() => void Share.share({ message: `Tick what you had at ${title}: ${url}` }).catch(() => undefined)} />
    </View>
    {words ? <Panel style={{ alignSelf: "stretch" }}>
      <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 2 }}>
        <T kind="strong">{words.joined}</T>
        <T kind="label" muted>{words.togo}. Ticks show on your list as they come in.</T>
      </View>
      {friends.map((person) => {
        const picked = state!.lines.filter((_line, index) => (state!.claims[index] ?? []).includes(person.id)).length;
        return <Row key={person.id} left={<Faces names={[person.name]} size={28} />} title={person.name}
          meta={<T kind="label" muted>{person.added ? "Added by you" : person.member ? "On Commune" : "Not on Commune"}{person.paid ? " · Says they’ve paid" : ""}</T>}
          right={<T kind="label" muted>{picked ? `${picked} ${picked === 1 ? "item" : "items"}` : "Picking"}</T>} />;
      })}
    </Panel> : null}
  </View>;
}
