import { useState, type ReactNode } from "react";
import { Image, Platform, RefreshControl, View, type ScrollViewProps } from "react-native";
import { useRouter, type Router } from "expo-router";
import { Camera, FileText, ImagePlus } from "lucide-react-native";
import type { Tag } from "../lib/operatorLogic";
import type { CertificateKind, OperatorAccount } from "../lib/operators";
import { useOperator, type Desk } from "../operator";
import { failure } from "../state";
import { Body, TopBar } from "../ui/chrome";
import { useHomeFile } from "../ui/homeFile";
import { Button, ErrorText, Panel, State, T, tap } from "../ui/kit";
import { swapSheet } from "../ui/origin";
import { pickPaper, type PickedFile } from "../ui/pickFile";
import { useTheme } from "../ui/theme";
import { useToast } from "../ui/toast";

/*
 * The pieces the landlord's screens share. Their web account is at /operators
 * (apps/web/src/operators); the words and rules are the same in both.
 */

/** The app stores want nothing in the iPhone app that sends anyone elsewhere to pay (3.1.1 and 3.1.3, read 29 December 2026), so a card is added on the web. */
export const PAYS_HERE = Platform.OS !== "ios";

/** What a drawer is about. */
export type Opens = {
  what: "home" | "invite" | "bulk" | "move" | "stop" | "add" | "repair" | "pass" | "visit" | "visit-new" | "notice" | "notice-seen" | "certificate" | "certificate-new"
    | "pack" | "pack-seen" | "invite-seen" | "visit-seen" | "person" | "member";
  id?: string; kind?: CertificateKind; building?: string; why?: string; visitId?: string; on?: string; from?: string;
};
const drawer = ({ what, ...params }: Opens) => ({ pathname: "/landlord-do/[what]" as const, params: { what, ...params } });
export const openDrawer = (router: Router, opens: Opens) => router.push(drawer(opens));
/** From one drawer to the next, in the same place. */
export const nextDrawer = (router: Router, opens: Opens) => { swapSheet(); router.replace(drawer(opens)); };

export type OpenDesk = Omit<Desk, "account"> & { account: OperatorAccount };
/** The account, for screens that only show once there is one. */
export function useDesk(): OpenDesk | null {
  const { desk } = useOperator();
  return desk?.account ? desk as OpenDesk : null;
}

/** The app's top bar with the landlord's name on it, and what has happened behind the bell. */
export function LandlordBar({ title }: { title: string }) {
  const router = useRouter();
  const account = useDesk()?.account;
  return <TopBar title={title} side={{
    name: account?.operator.name ?? "", unread: !!account?.log.some((entry) => entry.new),
    onBell: () => router.push("/landlord-page/log"),
  }} />;
}

/** A page's body, pulled down to read the account again. */
export function LandlordBody({ children, ...rest }: Omit<ScrollViewProps, "refreshControl"> & { children: ReactNode; ground?: string }) {
  const { c } = useTheme();
  const { load } = useOperator();
  const [pulling, setPulling] = useState(false);
  return <Body {...rest} refreshControl={<RefreshControl refreshing={pulling} tintColor={rest.ground ? c.onFrame : c.ink2} colors={[c.action]}
    onRefresh={async () => { setPulling(true); await load(); setPulling(false); }} />}>{children}</Body>;
}

/** What a page is about, in a line or two, above its lists. */
export function Lead({ title, body }: { title: string; body?: string }) {
  return <View style={{ gap: 6, paddingHorizontal: 4 }}><T kind="title" accessibilityRole="header">{title}</T>{body ? <T kind="body" muted>{body}</T> : null}</View>;
}
export const Status = ({ tag: [tone, text] }: { tag: Tag }) => <State text={text} tone={tone} />;
export const Nothing = ({ children }: { children: string }) => <Panel pad><T kind="body" muted>{children}</T></Panel>;

/** Short points: what something does, or what is never seen. */
export function Points({ title, lines }: { title?: string; lines: string[] }) {
  const { c } = useTheme();
  return <View style={{ gap: 4 }}>
    {title ? <T kind="label" style={{ fontWeight: "600" }}>{title}</T> : null}
    {lines.map((line) => <View key={line} style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
      <View style={{ width: 4, height: 4, borderRadius: 2, marginTop: 8, backgroundColor: c.ink2 }} />
      <T kind="body" muted style={{ flex: 1 }}>{line}</T>
    </View>)}
  </View>;
}

/** One command at a time: whether it is on its way, and what went wrong. */
export function useCommand() {
  const { save } = useOperator();
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  /** Runs the work under a name, for the button that asked. True once it is done. */
  async function run(key: string, work: () => Promise<unknown>): Promise<boolean> {
    setBusy(key); setError("");
    try { await work(); return true; } catch (cause) { setError(failure(cause, "Couldn’t save that. Try again.")); return false; } finally { setBusy(""); }
  }
  /** One of the database's commands, then a line to say it is done. */
  const send = (key: string, name: string, args: Record<string, unknown>, done: string) => run(key, async () => { await save(name, args); tap("success"); toast(done); });
  return { busy, error, setError, run, send, save, toast };
}

/** A certificate, or something with a landlord's name on it: a PDF, or a photo of it. */
export function PaperField({ label, note, file, onPick, onProblem, disabled }: { label: string; note?: string; file: PickedFile | null; onPick(file: PickedFile | null): void; onProblem(words: string): void; disabled?: boolean }) {
  const { c } = useTheme();
  const [adding, setAdding] = useState(false);
  async function choose(from: "file" | "camera" | "library") {
    onProblem(""); setAdding(true);
    try {
      const picked = await pickPaper(from);
      if (picked === "denied") onProblem(from === "camera" ? "Allow the camera for Commune in Settings to take a photo." : "Allow photos for Commune in Settings to choose one.");
      else if (picked) onPick(picked);
    } catch (cause) { onProblem(failure(cause, "That file couldn’t be read. Choose another one.")); } finally { setAdding(false); }
  }
  const way = (words: string, from: "file" | "camera" | "library", Icon: typeof Camera) =>
    <Button key={from} size="sm" variant="secondary" label={words} icon={<Icon size={16} color={c.ink} />} disabled={disabled || adding} onPress={() => void choose(from)} />;
  return <View style={{ gap: 8 }}>
    <T kind="label" style={{ fontWeight: "600" }}>{label}</T>
    {file ? <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      {file.type === "application/pdf" ? <FileText size={20} color={c.ink2} /> : <Image source={{ uri: `data:${file.type};base64,${file.base64}` }} accessibilityLabel="Your photo of it" style={{ width: 48, height: 64, borderRadius: 8, backgroundColor: c.recessed }} />}
      <T kind="body" lines={1} style={{ flex: 1 }}>{file.name}</T>
      <Button size="sm" variant="secondary" label="Remove" accessibilityLabel={`Remove ${file.name}`} disabled={disabled} onPress={() => onPick(null)} />
    </View> : <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {way("Choose a PDF", "file", FileText)}{way("Take a photo", "camera", Camera)}{way("Choose a photo", "library", ImagePlus)}
    </View>}
    {note ? <T kind="note" muted>{note}</T> : null}
  </View>;
}

/** Opens a kept file: a picture in place, a PDF in the phone's own viewer. `now` shows a repair's photo at once. */
export function KeptPaper({ id, name, now }: { id: string; name: string; now?: boolean }) {
  const { c } = useTheme();
  const { picture, busy, problem, open } = useHomeFile(id, name, now);
  if (problem) return <View style={{ gap: 8, alignItems: "flex-start" }}><ErrorText>{problem}</ErrorText><Button size="sm" variant="secondary" label="Try again" onPress={() => void open()} /></View>;
  if (!now && !picture) return <Button size="sm" variant="secondary" label="Open the copy" busy={busy} onPress={() => void open()} />;
  // Its place is kept while it opens, so the drawer doesn't jump.
  return <View style={{ height: now ? 260 : 420, borderRadius: 14, overflow: "hidden", backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}>
    {picture ? <Image source={{ uri: picture }} accessibilityLabel={name} resizeMode="contain" style={{ width: "100%", height: "100%" }} /> : <T kind="label" muted>Opening the photo…</T>}
  </View>;
}
