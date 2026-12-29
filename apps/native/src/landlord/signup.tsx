import { useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, View } from "react-native";
import { useRouter } from "expo-router";
import { requestId } from "../lib/format";
import { lower, ROLE_WORDS } from "../lib/operatorLogic";
import type { OperatorKind, TeamInvite } from "../lib/operators";
import { useIsLandlord } from "../homes";
import { useOperator } from "../operator";
import { useApp } from "../state";
import { Body, PushedBar } from "../ui/chrome";
import { Chips, Field } from "../ui/form";
import { Button, ErrorText, Panel, Row, T, TextLink } from "../ui/kit";
import type { PickedFile } from "../ui/pickFile";
import { Segmented } from "../ui/segmented";
import { Text } from "../ui/text";
import { useTheme } from "../ui/theme";
import { PaperField, useCommand } from "./parts";

/*
 * Before there is an account: becoming a landlord on Commune, joining one's
 * team, and the pages for an account that was turned down or closed.
 */

export function useLeaveLandlord() {
  const router = useRouter();
  return () => (router.canGoBack() ? router.back() : router.replace("/"));
}

/** A page with the app's dark top, for someone who has no landlord tabs yet. */
export function Outside({ title, headline, body, children }: { title: string; headline: string; body?: string; children: ReactNode }) {
  const { c } = useTheme();
  const leave = useLeaveLandlord();
  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: c.canvas }}>
    <PushedBar title={title} onBack={leave} />
    <Body ground={c.frame} keyboardShouldPersistTaps="handled">
      <View style={{ backgroundColor: c.frame, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 28, gap: 10 }}>
        <Text accessibilityRole="header" style={{ color: c.onFrame, fontSize: 31, lineHeight: 35, fontWeight: "500", letterSpacing: -0.7 }}>{headline}</Text>
        {body ? <Text style={{ color: c.onFrame2, fontSize: 14.5, lineHeight: 21 }}>{body}</Text> : null}
      </View>
      <View style={{ padding: 20, gap: 18 }}>{children}</View>
    </Body>
  </KeyboardAvoidingView>;
}

const KINDS: Array<{ value: OperatorKind; label: string }> = [{ value: "agent", label: "Letting agent" }, { value: "landlord", label: "Landlord" }, { value: "company", label: "Company" }];
type Scheme = "tpo" | "prs";

/** Who they are, then something to check. Also where someone turned down tries again. */
export function LandlordSignUp({ note, name: given = "", kind: before = "landlord" }: { note?: string | null; name?: string; kind?: OperatorKind }) {
  const { backend } = useApp();
  const { load } = useOperator();
  const { again } = useIsLandlord();
  const { run, busy, error, setError } = useCommand();
  const [step, setStep] = useState(1);
  const [kind, setKind] = useState(before);
  const [name, setName] = useState(given);
  const [company, setCompany] = useState("");
  const [scheme, setScheme] = useState<Scheme>("tpo");
  const [member, setMember] = useState("");
  const [file, setFile] = useState<PickedFile | null>(null);
  const stored = useRef<{ file: PickedFile; id: string } | null>(null);
  const [ask] = useState(requestId);
  const typing = (change: (value: string) => void) => (value: string) => { change(value); setError(""); };
  function next() {
    if (name.trim().length < 2) { setError("Enter a name residents will know."); return; }
    setError(""); setStep(2);
  }
  async function send() {
    const number = company.replace(/\s/g, "");
    if (kind === "landlord" ? !file : !/^[a-z\d]{8}$/i.test(number)) { setError(kind === "landlord" ? "Add something with your name on it." : "A company number has 8 characters."); return; }
    if (kind === "agent" && member.trim().length < 3) { setError("Enter your membership number."); return; }
    await run("send", async () => {
      if (kind === "landlord" && file && stored.current?.file !== file) stored.current = { file, id: await backend.operators.keepFile("document", file) };
      await backend.operators.run("start_operator", {
        p_name: name.trim(), p_kind: kind, p_company_number: kind === "landlord" ? null : number, p_redress_scheme: kind === "agent" ? scheme : null,
        p_redress_number: kind === "agent" ? member.trim() : null, p_document_id: kind === "landlord" ? stored.current?.id ?? null : null, p_request_id: ask,
      });
      await again();
      // The account is there now, so the landlord's own Home takes this page's place.
      await load();
    });
  }
  if (step === 1) {
    return <Outside title="For landlords" headline="Sponsor a home. Residents run it." body="Pay for Commune in the homes you look after. Repairs, visits and certificates come to you in one place.">
      {note ? <Panel pad style={{ gap: 4 }}><T kind="strong">We couldn’t check you last time</T><T kind="body">{note}</T></Panel> : null}
      <View style={{ gap: 2 }}><T kind="label" muted>1 of 2</T><T kind="title" accessibilityRole="header">Tell us who you are</T></View>
      <Segmented label="What you are" options={KINDS} value={kind} onChange={(value) => { setKind(value); setError(""); }} />
      <Field label={kind === "landlord" ? "Name residents will know you by" : "Business name"} value={name} onChange={typing(setName)} max={60} placeholder="Maple Housing" />
      <ErrorText>{error}</ErrorText>
      <Button size="lg" block label="Continue" onPress={next} />
    </Outside>;
  }
  return <Outside title="For landlords" headline="Show us it’s really you." body="Residents trust an invitation with your name on it, so we check everyone first.">
    <T kind="label" muted>2 of 2</T>
    {kind === "landlord"
      ? <PaperField label="Something with your name and one of your properties on it" note="An insurance letter or council tax bill is fine. Only the person checking you can open it." file={file} onPick={(picked) => { setFile(picked); setError(""); }} onProblem={setError} disabled={!!busy} />
      : <Field label="Company number" value={company} onChange={typing(setCompany)} max={10} placeholder="01234567" plain />}
    {kind === "agent" ? <>
      <Chips<Scheme> label="Your redress scheme" chosen={[scheme]} onPick={setScheme} options={[["tpo", "The Property Ombudsman"], ["prs", "Property Redress"]]} />
      <Field label="Membership number" value={member} onChange={typing(setMember)} max={20} plain />
    </> : null}
    <ErrorText>{error}</ErrorText>
    <View style={{ gap: 12 }}>
      <Button size="lg" block label="Send for checking" busy={!!busy} onPress={() => void send()} />
      <TextLink centred muted label="Back" onPress={() => { if (!busy) { setError(""); setStep(1); } }} />
    </View>
  </Outside>;
}

/** An invitation to look after a landlord's homes with them. */
export function JoinTeam({ invite }: { invite: TeamInvite }) {
  const { backend } = useApp();
  const { load } = useOperator();
  const { again } = useIsLandlord();
  const { run, busy, error } = useCommand();
  const leave = useLeaveLandlord();
  const answer = async (accept: boolean) => {
    const done = await run(accept ? "yes" : "no", async () => {
      await backend.operators.run("answer_operator_staff_invite", { p_invite_id: invite.id, p_accept: accept });
      if (accept) await load();
    });
    if (!done) return;
    if (!accept) leave();
    await again();
  };
  return <Outside title="Join a team" headline={`Join ${invite.operator}’s team?`} body={`You’d look after: ${lower(ROLE_WORDS[invite.role])}.`}>
    <T kind="body" muted>While you’re on the team you can’t be a member of a commune that {invite.operator} pays for.</T>
    <ErrorText>{error}</ErrorText>
    <View style={{ gap: 12 }}>
      <Button size="lg" block label="Join the team" busy={busy === "yes"} disabled={!!busy} onPress={() => void answer(true)} />
      <Button size="lg" block variant="secondary" label="No thanks" busy={busy === "no"} disabled={!!busy} onPress={() => void answer(false)} />
    </View>
  </Outside>;
}

/** On Home, for someone a landlord has asked to join their team. */
export function TeamInviteNote() {
  const router = useRouter();
  const invite = useIsLandlord().teams[0];
  if (!invite) return null;
  return <Panel><Row first title={`Join ${invite.operator}’s team?`} meta={<T kind="label" muted>To look after their homes with them</T>}
    right={<Button size="sm" label="Look" accessibilityLabel={`Look at the invitation from ${invite.operator}`} onPress={() => router.push("/landlord")} />} /></Panel>;
}
