import { useRef, useState, type ReactNode } from "react";
import { Linking, Platform, ScrollView, View, type TextInput as RNTextInput } from "react-native";
import * as Contacts from "expo-contacts";
import * as Clipboard from "expo-clipboard";
import { Link2, MessageSquare } from "lucide-react-native";
import {
  defaultCallingCode, inviteFirstName, inviteMessage, textLink, whatsAppLink, whatsAppNumber, withInviteLink,
  type InviteChannel,
} from "../lib/contactInvite";
import { failure } from "../state";
import { Avatar, Button, ErrorText, FITTED, T, TextLink } from "./kit";
import { haptic } from "./motion";
import { TextInput } from "./text";
import { radius, useTheme } from "./theme";
import { WhatsAppMark } from "./whatsappMark";

/** The one person picked from contacts (or typed). Only the number they send to is checked with Commune, once, and not kept. */
export type Person = { name: string; phones: string[]; picked: boolean };

/**
 * Opens the phone's own contact list for one person. On an iPhone this needs
 * no permission; Android asks once. Where there is no picker, or they say no
 * (`refused`), the answer is an empty person whose name they type. Null when
 * they closed the list without choosing. The address book is never uploaded.
 */
export async function pickPerson(): Promise<{ person: Person; refused: boolean } | null> {
  const typed = (refused = false) => ({ person: { name: "", phones: [], picked: false }, refused });
  try {
    if (Platform.OS === "web") {
      const picker = (globalThis.navigator as { contacts?: { select: (props: string[], options: object) => Promise<Array<{ name?: string[]; tel?: string[] }>> } } | undefined)?.contacts;
      if (!picker) return typed();
      const [chosen] = await picker.select(["name", "tel"], { multiple: false });
      if (!chosen) return null;
      return { person: { name: (chosen.name?.[0] ?? "").trim(), phones: chosen.tel ?? [], picked: true }, refused: false };
    }
    if (Platform.OS === "android") {
      const { granted } = await Contacts.requestPermissionsAsync();
      if (!granted) return typed(true);
    }
    const contact = await Contacts.presentContactPickerAsync();
    if (!contact) return null;
    const name = (contact.name || [contact.firstName, contact.lastName].filter(Boolean).join(" ")).trim();
    // Mobiles first: that is where WhatsApp and texts go.
    const phones = (contact.phoneNumbers ?? [])
      .slice().sort((a, b) => Number(/mobile|cell|iphone/i.test(b.label ?? "")) - Number(/mobile|cell|iphone/i.test(a.label ?? "")))
      .map((entry) => entry.number ?? "").filter(Boolean);
    haptic.light();
    return { person: { name, phones, picked: true }, refused: false };
  } catch {
    return typed();
  }
}

/**
 * The one person picked from contacts, as in the mock: who they are, the
 * message in a bubble they can change, and two small buttons side by side.
 * The link is made on the first send and reused for the other buttons, so
 * one person gets one link. Their number opens the right chat, and goes
 * with the invitation once so it can show inside their app (migration 0051).
 */
export function PersonStep({ person, communeName, kind, currency, back, send, done }: {
  person: Person; communeName: string; kind: "household" | "workspace" | "trip"; currency: string | null; back: ReactNode;
  /** Makes the link. The number goes with it once, to reach them if they are already on Commune. */
  send: (name: string, channel: InviteChannel, phone: string | null) => Promise<string>;
  done: (name: string, channel: InviteChannel) => void;
}) {
  const { c } = useTheme();
  const [name, setName] = useState(person.name);
  const [phoneAt, setPhoneAt] = useState(0);
  const [message, setMessage] = useState(() => inviteMessage({ name: person.name, communeName, kind }));
  const [edited, setEdited] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<InviteChannel | null>(null);
  const [error, setError] = useState("");
  const nameInput = useRef<RNTextInput>(null);
  const phone = person.phones[phoneAt] ?? null;
  const number = whatsAppNumber(phone, defaultCallingCode(currency));
  const first = inviteFirstName(name);
  const ready = name.trim().length > 0;
  const canText = Platform.OS !== "web";

  function rename(next: string) {
    setName(next); setError("");
    // Until they change the message themselves, it greets whoever is named.
    if (!edited) setMessage(inviteMessage({ name: next, communeName, kind }));
  }
  async function go(channel: InviteChannel) {
    if (busy) return;
    if (!ready) { setError("Type their name first."); nameInput.current?.focus(); return; }
    setBusy(channel); setError("");
    try {
      const link = url ?? await send(name.trim(), channel, number ? `+${number}` : null);
      setUrl(link);
      const text = withInviteLink(message, link);
      if (channel === "link") await Clipboard.setStringAsync(link);
      else if (channel === "whatsapp") await Linking.openURL(whatsAppLink(number, text));
      else await Linking.openURL(textLink(phone, text, Platform.OS === "ios"));
      haptic.success();
      done(name.trim(), channel);
    } catch (cause) {
      setError(failure(cause, url ? "Couldn’t open that app. Try the other button or copy the link." : "Couldn’t make the invite. Try again."));
    } finally { setBusy(null); }
  }

  return <ScrollView keyboardShouldPersistTaps="handled" style={FITTED} contentContainerStyle={{ padding: 20, paddingTop: 8, gap: 14 }}>
    {back}
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Avatar name={name.trim() || "?"} size={46} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        {person.picked && person.name ? <T kind="title" accessibilityRole="header" lines={1}>{name}</T>
          : <TextInput ref={nameInput} autoFocus accessibilityLabel="Their name" value={name} onChangeText={rename}
            placeholder="Their name" placeholderTextColor={c.ink2} maxLength={80} autoCapitalize="words" autoComplete="name" textContentType="name"
            returnKeyType="done" selectionColor={c.action}
            style={[{ height: 44, borderRadius: radius.control, borderWidth: 1, borderColor: error && !ready ? c.late : c.outline, backgroundColor: c.surface, paddingHorizontal: 12, fontSize: 16.5, color: c.ink },
              Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null]} />}
        {phone ? <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <T kind="label" muted>{phone}</T>
          {person.phones.length > 1 ? <TextLink label="Other number" onPress={() => setPhoneAt((at) => (at + 1) % person.phones.length)} /> : null}
        </View> : person.picked ? <T kind="label" muted>No number saved. WhatsApp will ask who to send it to.</T> : null}
      </View>
    </View>

    <View style={{ gap: 6 }}>
      <View style={{ backgroundColor: c.surface, borderWidth: 1, borderColor: c.outline2, borderRadius: 16, borderBottomLeftRadius: 6, paddingHorizontal: 13, paddingTop: 10, paddingBottom: 11, gap: 6 }}>
        <TextInput multiline accessibilityLabel="Message" value={message} maxLength={400}
          onChangeText={(text) => { setMessage(text); setEdited(true); }} selectionColor={c.action}
          style={[{ fontSize: 15, lineHeight: 21, color: c.ink, padding: 0, minHeight: 42, textAlignVertical: "top" },
            Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null]} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Link2 size={13} color={c.action} />
          <T kind="label" style={{ color: c.action, fontWeight: "500" }}>{url ? url.replace(/^https:\/\//, "") : `${first ? `${first}’s` : "Their"} invite link goes here`}</T>
        </View>
      </View>
      <T kind="label" muted style={{ paddingHorizontal: 4 }}>Tap the message to change it.</T>
    </View>

    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <TextLink label="Copy link" onPress={() => void go("link")} />
      <View style={{ flex: 1 }} />
      {canText ? <Button size="sm" variant="secondary" label="Text" busy={busy === "text"} disabled={busy !== null && busy !== "text"}
        accessibilityLabel={`Send ${first || "their"} invite by text`}
        icon={<MessageSquare size={15} color={c.ink} />} onPress={() => void go("text")} /> : null}
      <Button size="sm" label="WhatsApp" busy={busy === "whatsapp"} disabled={busy !== null && busy !== "whatsapp"}
        accessibilityLabel={`Send ${first || "their"} invite on WhatsApp`}
        icon={<WhatsAppMark size={15} color={c.onAction} />} onPress={() => void go("whatsapp")} />
    </View>
    <ErrorText>{error}</ErrorText>
    <T kind="label" muted style={{ paddingHorizontal: 4 }}>
      The link works once, for 7 days.{phone ? ` If ${first || "they"}’${first ? "s" : "re"} already on Commune, the invite shows in their app too. We don’t keep the number.` : ""}
    </T>
  </ScrollView>;
}
