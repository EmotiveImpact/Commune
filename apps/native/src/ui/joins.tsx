import { useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { Plus, X } from "lucide-react-native";
import { firstName, joinAnd } from "../lib/format";
import type { DeclinedInvite, MyInvite } from "../lib/backend";
import { askedWords, daysLeft } from "../lib/joinCodes";
import { failure, useApp } from "../state";
import { Avatar, Button, ErrorText, Faces, Kicker, Panel, Row, T } from "./kit";
import { haptic, PressScale } from "./motion";
import { useToast } from "./toast";
import { useTheme } from "./theme";

/**
 * Someone scanned a QR code and is waiting for an admin. Shown on Hub
 * Overview (for that commune) and on Home (for all of yours), and only to
 * admins, who are the only ones the server tells. Their face, how and when
 * they asked, and Approve with a small ✕ to decline on the right (Edem,
 * 21 Dec). Two or more waiting: their faces and Review, which opens Members.
 */
export function JoinWaitingCard({ communeId }: { communeId?: string }) {
  const { c } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const { joinWaiting, setCurrent, decideJoinRequest } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const list = joinWaiting.filter((item) => !communeId || item.communeId === communeId);
  if (!list.length) return null;
  const first = list[0];
  const open = () => { setCurrent(first.communeId); router.push("/members"); };
  const one = list.length === 1;
  const names = list.map((item) => item.request.name);
  const title = one ? `${firstName(first.request.name)} wants to join` : `${list.length} people want to join`;
  const who = joinAnd(names.slice(0, 2).map(firstName).concat(list.length > 2 ? [`${list.length - 2} more`] : []));
  const places = [...new Set(list.map((item) => item.communeName))];
  const meta = one ? (communeId ? howAndWhen(first.request) : first.communeName) : communeId || places.length === 1 ? who : `${who}, in your communes`;
  async function decide(decision: "approve" | "decline") {
    setBusy(decision); setError("");
    try {
      await decideJoinRequest(first.communeId, first.request.id, decision);
      if (decision === "approve") haptic.success();
      toast(decision === "approve" ? `${firstName(first.request.name)} is in.` : `You declined ${firstName(first.request.name)}.`);
    } catch (cause) {
      setError(failure(cause, "Couldn’t save that. Try again."));
    } finally { setBusy(null); }
  }
  const right = one
    ? <DecideButtons name={first.request.name} busy={busy} onDecide={(decision) => void decide(decision)} />
    : <Button size="sm" label={one ? "Review" : `Review ${list.length}`} onPress={open} />;
  return <View accessibilityLabel="Wants to join" style={{ borderRadius: 18, backgroundColor: c.surface, borderWidth: 1, borderColor: c.outline2, overflow: "hidden" }}>
    <PressScale scaleTo={0.99} accessibilityRole="button" accessibilityLabel={`${title}. ${meta}.`} onPress={open} pressedStyle={{ backgroundColor: c.press }}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingLeft: 14, paddingRight: 12 }}>
      {one ? <View>
        <Avatar name={first.request.name} size={42} />
        <View style={{ position: "absolute", right: -3, bottom: -3, width: 20, height: 20, borderRadius: 10, backgroundColor: c.action, borderWidth: 2, borderColor: c.surface, alignItems: "center", justifyContent: "center" }}>
          <Plus size={11} color={c.onAction} strokeWidth={3} />
        </View>
      </View> : <Faces names={names.slice(0, 3)} size={30} ring={c.surface} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <T kind="body" lines={2} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>{title}</T>
        <T kind="label" muted lines={1}>{meta}</T>
      </View>
      {right}
    </PressScale>
    {error ? <View style={{ paddingHorizontal: 14, paddingBottom: 12 }}><ErrorText>{error}</ErrorText></View> : null}
  </View>;
}

/**
 * Someone who has your number invited you to their commune. Shown on Home,
 * one card for each, with Join and a small ✕ to say no. A no can be undone
 * from the toast, and waits in Notifications for 30 days (Edem, 22 Dec).
 */
export function MyInviteCards() {
  const { c } = useTheme();
  const toast = useToast();
  const { myInvites, acceptMyInvite, declineMyInvite, restoreMyInvite } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; words: string } | null>(null);
  if (!myInvites.length) return null;
  async function decide(invite: MyInvite, decision: "approve" | "decline") {
    setBusy(invite.id + decision); setError(null);
    try {
      if (decision === "approve") {
        await acceptMyInvite(invite); haptic.success();
        toast(`You’re in ${invite.communeName}.`);
      } else {
        await declineMyInvite(invite);
        toast("Kept in Notifications for 30 days.", { label: "Undo", onPress: () => void restoreMyInvite(invite)
          .catch((cause) => toast(failure(cause, "Couldn’t undo that. Try again."))) });
      }
    } catch (cause) {
      setError({ id: invite.id, words: failure(cause, "Couldn’t save that. Try again.") });
    } finally { setBusy(null); }
  }
  return <View style={{ gap: 10 }}>{myInvites.map((invite) => {
    const from = invite.invitedByName ? firstName(invite.invitedByName) : "Someone";
    return <View key={invite.id} accessibilityLabel={`${from} invited you to ${invite.communeName}`} style={{ borderRadius: 18, backgroundColor: c.surface, borderWidth: 1, borderColor: c.outline2, overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingLeft: 14, paddingRight: 12 }}>
        <Avatar name={invite.invitedByName ?? "?"} size={42} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T kind="body" lines={2} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>{from} invited you</T>
          <T kind="label" muted lines={1}>{invite.communeName}</T>
        </View>
        <DecideButtons name={`${from}’s invitation to ${invite.communeName}`} yes="Join" busy={busy?.startsWith(invite.id) ? busy.slice(invite.id.length) : busy ? "other" : null}
          onDecide={(decision) => void decide(invite, decision)} />
      </View>
      {error && error.id === invite.id ? <View style={{ paddingHorizontal: 14, paddingBottom: 12 }}><ErrorText>{error.words}</ErrorText></View> : null}
    </View>;
  })}</View>;
}

/** Invitations you said no to, in Notifications: Join after all, for 30 days. */
export function DeclinedInvites() {
  const toast = useToast();
  const { declinedInvites, acceptMyInvite } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  if (!declinedInvites.length) return null;
  async function join(invite: DeclinedInvite) {
    setBusy(invite.id); setError("");
    try {
      await acceptMyInvite(invite);
      haptic.success();
      toast(`You’re in ${invite.communeName}.`);
    } catch (cause) {
      setError(failure(cause, "Couldn’t join. Try again."));
    } finally { setBusy(null); }
  }
  return <View style={{ gap: 8 }}>
    <Kicker>You said no</Kicker>
    <Panel>{declinedInvites.map((invite, index) => {
      const from = invite.invitedByName ? firstName(invite.invitedByName) : "Someone";
      const left = daysLeft(invite.keepUntil);
      return <Row key={invite.id} first={index === 0}
        accessibilityLabel={`You said no to ${from}’s invitation to ${invite.communeName}. ${left} to change your mind.`}
        left={<Avatar name={invite.invitedByName ?? "?"} size={40} />}
        title={<T kind="body" lines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: "500" }}>{invite.communeName}</T>}
        meta={<T kind="label" muted lines={1} style={{ fontSize: 12.5, lineHeight: 17 }}>From {from} · {left}</T>}
        right={<Button size="sm" variant="secondary" label="Join" accessibilityLabel={`Join ${invite.communeName} after all`} busy={busy === invite.id} disabled={!!busy} onPress={() => void join(invite)} />} />;
    })}</Panel>
    {error ? <ErrorText>{error}</ErrorText> : null}
  </View>;
}

/** A small round ✕ to decline and Approve beside it, on the right of a request (Edem, 21 Dec). */
function DecideButtons({ name, busy, onDecide, quiet, yes = "Approve" }: { yes?: string; name: string; busy: string | null; onDecide(decision: "approve" | "decline"): void; quiet?: boolean }) {
  const { c } = useTheme();
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
    <PressScale accessibilityRole="button" accessibilityLabel={`Decline ${name}`} disabled={!!busy} onPress={() => onDecide("decline")} scaleTo={0.92}
      hitSlop={5} style={{ width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: c.outline, alignItems: "center", justifyContent: "center", backgroundColor: c.surface }}>
      <X size={16} color={c.ink2} />
    </PressScale>
    <Button size="sm" variant={quiet ? "secondary" : "primary"} label={yes} busy={busy === "approve"} disabled={!!busy} accessibilityLabel={`${yes} ${name}`} onPress={() => onDecide("approve")} />
  </View>;
}

/** Members' "Wants to join": each person with Approve and Decline. Admins only. */
export function JoinRequests({ communeId }: { communeId: string }) {
  const toast = useToast();
  const { joinOf, decideJoinRequest } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const requests = joinOf(communeId).requests;
  if (!requests.length) return null;
  async function decide(id: string, name: string, decision: "approve" | "decline") {
    setBusy(id + decision); setError("");
    try {
      await decideJoinRequest(communeId, id, decision);
      if (decision === "approve") haptic.success();
      toast(decision === "approve" ? `${firstName(name)} is in.` : `You declined ${firstName(name)}.`);
    } catch (cause) {
      setError(failure(cause, "Couldn’t save that. Try again."));
    } finally { setBusy(null); }
  }
  return <View style={{ gap: 8 }}>
    <T kind="label" style={{ fontWeight: "600", paddingHorizontal: 4 }}>Wants to join</T>
    <Panel>{requests.map((request, index) => <Row key={request.id} first={index === 0}
      left={<Avatar name={request.name} size={40} />}
      title={<T kind="body" lines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>{request.name}</T>}
      // One short line of how and when, like the Hub's card; the email is in
      // the screen reader label, where its length does no harm.
      accessibilityLabel={`${request.name}${request.email ? `, ${request.email}` : ""}, asked ${askedWords(request.createdAt)}`}
      meta={<T kind="label" muted lines={1}>{howAndWhen(request)}</T>}
      right={<DecideButtons quiet={index > 0} name={request.name} busy={busy?.startsWith(request.id) ? busy.slice(request.id.length) : null}
        onDecide={(decision) => void decide(request.id, request.name, decision)} />} />)}</Panel>
    {error ? <ErrorText>{error}</ErrorText> : <T kind="label" muted style={{ paddingHorizontal: 4 }}>Approving adds them as a member. They see the group’s names, bills and balances from then on.</T>}
  </View>;
}

/** "Sticker · 40 min ago": how they asked and when, short enough for one line beside ✕ and Approve. */
function howAndWhen(request: { codeKind?: string | null; createdAt: string }): string {
  const how = request.codeKind === "sticker" ? "Sticker" : "QR code";
  return `${how} · ${askedWords(request.createdAt).replace(/ minutes?/, " min").replace(/ hours?/, " hr")}`;
}
