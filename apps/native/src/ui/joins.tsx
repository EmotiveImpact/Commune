import { useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { Plus, X } from "lucide-react-native";
import { firstName, joinAnd } from "../lib/format";
import { askedWords } from "../lib/joinCodes";
import { failure, useApp } from "../state";
import { Avatar, Button, ErrorText, Faces, Panel, Row, T } from "./kit";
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
  const how = first.request.codeKind === "sticker" ? "By sticker" : "By QR code";
  const meta = one ? (communeId ? `${how} · ${askedWords(first.request.createdAt).replace(/ minutes?/, " min")}` : first.communeName) : communeId || places.length === 1 ? who : `${who}, in your communes`;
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
    ? <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <PressScale accessibilityRole="button" accessibilityLabel={`Decline ${first.request.name}`} disabled={!!busy} onPress={() => void decide("decline")} scaleTo={0.92}
        hitSlop={5} style={{ width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: c.outline, alignItems: "center", justifyContent: "center", backgroundColor: c.surface }}>
        <X size={16} color={c.ink2} />
      </PressScale>
      <Button size="sm" label="Approve" busy={busy === "approve"} disabled={!!busy} accessibilityLabel={`Approve ${first.request.name}`} onPress={() => void decide("approve")} />
    </View>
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
    <Panel>{requests.map((request, index) => <Row top key={request.id} first={index === 0} left={<Avatar name={request.name} size={40} />}
      title={request.name}
      meta={<View style={{ gap: 8, marginTop: 2, maxWidth: "100%", flexShrink: 1 }}>
        <View>
          {request.email ? <T kind="label" muted>{request.email}</T> : null}
          <T kind="label" muted>Scanned the {request.codeKind === "sticker" ? "sticker" : "QR code"} {askedWords(request.createdAt)}</T>
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button size="sm" label="Approve" busy={busy === request.id + "approve"} disabled={!!busy} onPress={() => void decide(request.id, request.name, "approve")} />
          <Button size="sm" variant="secondary" label="Decline" busy={busy === request.id + "decline"} disabled={!!busy} onPress={() => void decide(request.id, request.name, "decline")} />
        </View>
      </View>} />)}</Panel>
    {error ? <ErrorText>{error}</ErrorText> : <T kind="label" muted style={{ paddingHorizontal: 4 }}>Approving adds them as a member. They see the group’s names, bills and balances from then on.</T>}
  </View>;
}
