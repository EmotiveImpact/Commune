import { useEffect, useState } from "react";
import { Switch, View } from "react-native";
import { useRouter } from "expo-router";
import { requestId, longDate, shortDate } from "../lib/format";
import { placeOf, type HomeInvite } from "../lib/homes";
import { activeMembers } from "../lib/derive";
import { useHomeInvites, useLandlord } from "../homes";
import { failure, useApp } from "../state";
import { useConfirm } from "./confirm";
import { Chips, Field } from "./form";
import { Avatar, Button, ErrorText, Panel, Row, T, tap } from "./kit";
import { useTheme } from "./theme";
import { useToast } from "./toast";

/*
 * A landlord or letting agent asking to pay for a home (0057). The person who
 * was invited sees what the landlord will and won't be shown before they say
 * yes, and a no is final.
 */

/** Home's card for someone who is invited: one line, and the way to the whole of it. */
export function HomeInviteNote() {
  const router = useRouter();
  const invite = useHomeInvites().invites?.[0];
  if (!invite) return null;
  return <Panel>
    <Row first title={`${invite.operator} would like to pay for your commune`}
      meta={<T kind="label" muted>For {invite.reference}. Answer by {shortDate(invite.expiresAt.slice(0, 10))}.</T>}
      right={<Button size="sm" label="Look" accessibilityLabel={`Look at the invitation from ${invite.operator}`} onPress={() => router.push("/your-home")} />} />
  </Panel>;
}

/** What anyone joining a commune a landlord pays for is told before they join, or null when none does. */
export function useLandlordLine(token: string | undefined): string | null {
  const { backend, status } = useApp();
  const [landlord, setLandlord] = useState<string | null>(null);
  useEffect(() => {
    if (!token || status !== "ready") return undefined;
    let live = true;
    backend.homes.landlordOf(token).then((name) => { if (live) setLandlord(name); }).catch(() => undefined);
    return () => { live = false; };
  }, [backend, token, status]);
  return landlord && `${landlord} pays for this commune and sees the names of the people who live there. Your bills, chores and notes stay private from them.`;
}

/** The whole invitation, on Your home. */
export function HomeInviteCard({ invite }: { invite: HomeInvite }) {
  const { c } = useTheme();
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const { backend, communes, snapshotOf, user, refresh, setCurrent } = useApp();
  const { again } = useHomeInvites();
  const other = useLandlord();
  const mine = communes.filter((commune) => commune.role === "admin" && commune.kind !== "trip" && !commune.landlord);
  // Someone moving in starts afresh, so what's in their old commune stays there.
  const [chosen, setChosen] = useState(() => (invite.startsOn ? "" : mine[0]?.id ?? ""));
  const [name, setName] = useState("");
  const [elsewhere, setElsewhere] = useState<string[]>([]);
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const [error, setError] = useState("");
  // One id for this card, so a retry after a dropped connection cannot answer twice.
  const [ask] = useState(requestId);
  const place = mine.find((commune) => commune.id === chosen);
  const snapshot = place ? snapshotOf(place.id) : undefined;
  const people = snapshot ? activeMembers(snapshot) : [];

  async function yes() {
    const called = place?.name ?? name.trim();
    if (!called) { setError("Give your commune a name."); return; }
    setBusy("yes"); setError("");
    try {
      const { communeId } = await backend.homes.answer({ inviteId: invite.id, accept: true, communeId: place?.id ?? null, name: place ? null : called, elsewhere: place ? elsewhere : [], requestId: ask });
      await refresh();
      if (communeId) setCurrent(communeId);
      await again();
      tap("success");
      toast(`${invite.operator} pays for ${called} now.`);
    } catch (cause) { setError(failure(cause, "Couldn’t save that. Try again.")); setBusy(null); }
  }
  async function no() {
    if (!(await confirm({ title: `Say no to ${invite.operator}?`, message: "They only see that it wasn’t accepted. Nothing changes in your communes.", yes: "Say no", no: "Go back" }))) return;
    setBusy("no"); setError("");
    try {
      await backend.homes.answer({ inviteId: invite.id, accept: false, communeId: null, name: null, elsewhere: [], requestId: ask });
      toast("Turned down.");
      if (!other) { if (router.canGoBack()) router.back(); else router.replace("/"); }
      await again();
    } catch (cause) { setError(failure(cause, "Couldn’t save that. Try again.")); setBusy(null); }
  }

  return <Panel pad style={{ gap: 18 }}>
    <View style={{ gap: 6 }}>
      <T kind="title" accessibilityRole="header">{invite.operator} would like to pay for your commune</T>
      <T kind="body" muted>For {placeOf(invite)}{invite.startsOn ? `, from ${longDate(invite.startsOn)}` : ""}. It’s free for everyone who lives there, and you still run it.</T>
    </View>
    <View style={{ gap: 14 }}>
      <Sees title="They see" lines={["The names of the people who live there", "Repairs you send, and your answers about visits"]} />
      <Sees title="They never see" lines={["Your bills, balances or payments", "Your chores, notes or messages"]} />
    </View>
    {mine.length ? <Chips label="Which commune is it for?" chosen={[chosen]} onPick={(value) => { setChosen(value); setElsewhere([]); setError(""); }}
      options={[...mine.map((commune): [string, string] => [commune.id, commune.name]), ["", "Start a new one"]]} /> : null}
    {place ? null : <Field label="Name your commune" value={name} onChange={(value) => { setName(value); setError(""); }} placeholder="Park Road" />}
    {place && people.length > 1 ? <View style={{ gap: 8 }}>
      <T kind="label" style={{ fontWeight: "600" }}>Who lives there?</T>
      <View style={{ borderWidth: 1, borderColor: c.outline2, borderRadius: 14, overflow: "hidden" }}>{people.map((member, index) => {
        const me = member.userId === user?.id;
        return <Row key={member.userId} first={index === 0} left={<Avatar name={member.name} size={36} />} title={me ? "You" : member.name}
          right={me ? undefined : <Switch accessibilityLabel={`${member.name} lives there`} value={!elsewhere.includes(member.userId)} disabled={!!busy}
            onValueChange={(on) => { tap("select"); setElsewhere(on ? elsewhere.filter((item) => item !== member.userId) : [...elsewhere, member.userId]); }}
            trackColor={{ true: c.action, false: c.recessed }} ios_backgroundColor={c.recessed} />} />;
      })}</View>
      <T kind="note" muted>{invite.operator} only sees the names switched on. Everyone in {place.name} is told, and can change their own.</T>
    </View> : null}
    <ErrorText>{error}</ErrorText>
    <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
      <Button variant="secondary" label="No thanks" busy={busy === "no"} disabled={!!busy} onPress={() => void no()} />
      <Button label="Yes, let them pay" busy={busy === "yes"} disabled={!!busy} onPress={() => void yes()} />
    </View>
  </Panel>;
}

function Sees({ title, lines }: { title: string; lines: string[] }) {
  const { c } = useTheme();
  return <View style={{ gap: 4 }}>
    <T kind="label" style={{ fontWeight: "600" }}>{title}</T>
    {lines.map((line) => <View key={line} style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
      <View style={{ width: 4, height: 4, borderRadius: 2, marginTop: 8, backgroundColor: c.ink2 }} />
      <T kind="body" muted style={{ flex: 1 }}>{line}</T>
    </View>)}
  </View>;
}
