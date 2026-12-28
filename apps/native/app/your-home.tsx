import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Image, Switch, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { CalendarClock, ChevronRight, FileText, House, Megaphone, ShieldCheck, Wrench } from "lucide-react-native";
import { activeMembers } from "../src/lib/derive";
import { feedTime, longDate } from "../src/lib/format";
import { CERTIFICATE_NAMES, certificateState, inOrder, onDay, paysLine, placeOf, repairState, slot, visitState, type HomeCertificate } from "../src/lib/homes";
import { useHome, useHomeInvites, useLandlord } from "../src/homes";
import { failure, useApp } from "../src/state";
import { Body, Pad } from "../src/ui/chrome";
import { useConfirm } from "../src/ui/confirm";
import { useHomeFile } from "../src/ui/homeFile";
import { HomeInviteCard } from "../src/ui/homeInvite";
import { Avatar, Button, Empty, ErrorText, Panel, Row, SectionHead, State, T, TextLink, tap } from "../src/ui/kit";
import { useTheme } from "../src/ui/theme";
import { useToast } from "../src/ui/toast";

/**
 * What passes between the people in a commune and the landlord or letting
 * agent who pays for it: repairs, visits, notices, the home pack and
 * certificates, and whose names the landlord sees. Only a commune with a
 * landlord has this page; an invitation from one is answered here too.
 */
export default function YourHome() {
  const { c } = useTheme();
  const router = useRouter();
  const { communes, current, setCurrent } = useApp();
  const { invites } = useHomeInvites();
  const landlord = useLandlord();
  // A notice doesn't say which commune, so it opens the one that has a landlord.
  const elsewhere = communes.find((commune) => commune.landlord)?.id;
  const move = !landlord && !invites?.length ? elsewhere : undefined;
  useEffect(() => { if (move) setCurrent(move); }, [move, setCurrent]);

  return <Body>
    <Pad gap={28}>
      {invites?.map((invite) => <HomeInviteCard key={invite.id} invite={invite} />)}
      {landlord && current ? <TheHome key={current.commune.id} communeId={current.commune.id} />
        : invites === null || invites.length || move ? null
          : <Panel><Empty icon={<House size={18} color={c.onSettled} />} title="No landlord pays for this commune" body="If yours would like to, they invite you by email, and you say yes or no here." />
            <View style={{ flexDirection: "row", justifyContent: "flex-end", padding: 16, paddingTop: 0 }}><Button variant="secondary" label="Go to Home" onPress={() => router.navigate("/")} /></View></Panel>}
    </Pad>
  </Body>;
}

function TheHome({ communeId }: { communeId: string }) {
  const { c } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const { backend, communes, user, snapshotOf, refresh } = useApp();
  const { loaded, problem, load } = useHome(communeId);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [allNotices, setAllNotices] = useState(false);
  // Looked at again on the way back to the page, and whenever the app has refreshed.
  useFocusEffect(useCallback(() => { void load(); }, [load, communes])); // eslint-disable-line react-hooks/exhaustive-deps
  // They stopped paying since the list of communes was read.
  useEffect(() => { if (loaded === null) void refresh(); }, [loaded, refresh]);

  if (!loaded) {
    return problem ? <Panel pad><ErrorText>{problem}</ErrorText><View style={{ flexDirection: "row", justifyContent: "flex-end" }}><Button size="sm" variant="secondary" label="Try again" onPress={() => void load()} /></View></Panel>
      : <T kind="body" muted>Opening your home…</T>;
  }
  const { home, work } = loaded;
  const { today } = work;
  const people = activeMembers(snapshotOf(communeId) ?? { members: [] } as never);
  const repairs = inOrder(work.repairs);
  const notices = allNotices ? work.notices : work.notices.slice(0, 3);
  const firstAsked = work.visits.find((visit) => visit.status === "asked")?.id;
  /** Runs a command, brings the page up to date and says what happened. */
  async function act(key: string, command: () => Promise<unknown>, said?: string): Promise<boolean> {
    setBusy(key); setError("");
    try {
      await command();
      await load();
      if (said) { tap("success"); toast(said); }
      return true;
    } catch (cause) { setError(failure(cause, "Couldn’t save that. Try again.")); return false; } finally { setBusy(null); }
  }
  async function stop() {
    const name = communes.find((commune) => commune.id === communeId)?.name ?? "This commune";
    if (!(await confirm({ title: `Stop ${home.operator} paying?`, yes: "Stop it", no: "Keep it", destructive: true,
      message: `It stops today, and they no longer see who lives here. ${name} and everything in it stays yours, and will need a plan of its own.` }))) return;
    setBusy("stop"); setError("");
    try {
      await backend.homes.leave(communeId);
      await refresh();
      toast(`${home.operator} no longer pays for ${name}.`);
      router.navigate("/hub");
    } catch (cause) { setError(failure(cause, "Couldn’t save that. Try again.")); setBusy(null); }
  }
  const chevron = <ChevronRight size={17} color={c.ink2} />;

  return <>
    <Panel pad style={{ gap: 6 }}>
      <T kind="title" accessibilityRole="header">{paysLine(home)}</T>
      <T kind="body" muted>{placeOf(home)}. They see who lives here and what you send them. Your bills, chores and notes stay between you.</T>
    </Panel>
    {error || problem ? <ErrorText>{error || problem}</ErrorText> : null}

    {work.visits.length ? <Section title="Visits"><Panel>{work.visits.map((visit, index) => {
      const answer = visitState(visit, today);
      return <View key={visit.id} style={{ borderTopWidth: index ? 1 : 0, borderTopColor: c.outline2 }}>
        <Row first top left={<Mark icon={CalendarClock} />} title={visit.why}
          meta={<View><T kind="label" muted>{longDate(visit.on)}, {slot(visit.from)}</T>{answer ? <State text={answer} /> : null}</View>} />
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingHorizontal: 16, paddingBottom: 14 }}>
          <Button size="sm" variant="secondary" label="Another time" accessibilityLabel={`Suggest another time for ${visit.why}`} disabled={!!busy} onPress={() => router.push(`/home-visit/${visit.id}`)} />
          {visit.status === "asked" ? <Button size="sm" variant={visit.id === firstAsked ? "primary" : "secondary"} label="Yes" accessibilityLabel={`Say yes to ${visit.why}`} busy={busy === visit.id} disabled={!!busy}
            onPress={() => void act(visit.id, () => backend.homes.answerVisit(visit, null), `${home.operator} knows ${longDate(visit.on)} is fine.`)} /> : null}
        </View>
      </View>;
    })}</Panel></Section> : null}

    <Section title="Repairs">
      <Panel>
        {repairs.length ? repairs.map((repair, index) => <Row key={repair.id} first={index === 0} left={<Mark icon={Wrench} />} title={repair.title}
          meta={<State {...repairState(repair, today)} />} accessibilityLabel={`${repair.title}. ${repairState(repair, today).text}. Open`} onPress={() => router.push(`/home-repair/${repair.id}`)} right={chevron} />)
          : <View style={{ padding: 16 }}><T kind="body" muted>Something broken? Tell {home.operator} here, with a photo if it helps.</T></View>}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", padding: 14, borderTopWidth: repairs.length ? 1 : 0, borderTopColor: c.outline2 }}>
          <Button label="Report a repair" onPress={() => router.push("/home-report")} />
        </View>
      </Panel>
    </Section>

    {work.notices.length ? <Section title={`From ${home.operator}`} right={work.notices.length > 3 ? <TextLink label={allNotices ? "Show fewer" : `See all ${work.notices.length}`} onPress={() => setAllNotices(!allNotices)} /> : null}>
      <Panel>{notices.map((notice, index) => <Row key={notice.id} first={index === 0} left={<Mark icon={Megaphone} />} title={notice.title}
        meta={<T kind="label" muted>{feedTime(notice.sentAt, today)}</T>} onPress={() => router.push(`/home-words/${notice.id}`)} right={chevron} />)}</Panel>
    </Section> : null}

    {work.pack?.length ? <Section title="Home pack">
      <Panel>{work.pack.map((section, index) => <Row key={index} first={index === 0} left={<Mark icon={FileText} />} title={section.title}
        onPress={() => router.push(`/home-words/pack-${index}`)} right={chevron} />)}</Panel>
    </Section> : null}

    {work.certificates.length ? <Section title="Safety certificates">
      <Panel>{work.certificates.map((item, index) => <Certificate key={item.fileId} item={item} today={today} first={index === 0} />)}</Panel>
    </Section> : null}

    <Section title="Who lives here">
      <Panel>{people.map((member, index) => {
        const me = member.userId === user?.id;
        const lives = !home.elsewhere.includes(member.userId);
        return <Row key={member.userId} first={index === 0} left={<Avatar name={member.name} size={40} />} title={me ? "You" : member.name}
          meta={lives ? undefined : <T kind="label" muted>{home.operator} doesn’t see {me ? "your" : "this"} name</T>}
          right={<Switch accessibilityLabel={me ? "You live here" : `${member.name} lives here`} value={lives} disabled={!!busy || !(me || home.canChange)}
            onValueChange={(on) => { tap("select"); void act(member.userId, () => backend.homes.setLivesHere(communeId, member.userId, on)); }}
            trackColor={{ true: c.action, false: c.recessed }} ios_backgroundColor={c.recessed} />} />;
      })}</Panel>
      <T kind="note" muted style={{ paddingHorizontal: 4 }}>{home.operator} sees the names switched on, because a landlord has to know who lives in their homes.</T>
    </Section>

    {home.canChange ? <Button block variant="danger" label={`Stop ${home.operator} paying`} busy={busy === "stop"} disabled={!!busy} onPress={() => void stop()} /> : null}
  </>;
}

function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return <View style={{ gap: 12 }}><SectionHead title={title} right={right} />{children}</View>;
}

function Mark({ icon: Icon }: { icon: ComponentType<{ size?: number; color?: string }> }) {
  const { c } = useTheme();
  return <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.settled, alignItems: "center", justifyContent: "center" }}><Icon size={18} color={c.onSettled} /></View>;
}

function Certificate({ item, today, first }: { item: HomeCertificate; today: string; first: boolean }) {
  const name = CERTIFICATE_NAMES[item.kind];
  const { picture, busy, problem, open } = useHomeFile(item.fileId, `${name} certificate`);
  return <View>
    <Row first={first} left={<Mark icon={ShieldCheck} />} title={name}
      meta={<View><T kind="label" muted>Checked {onDay(item.checkedOn, today)}</T><State {...certificateState(item, today)} /></View>}
      right={picture ? null : <Button size="sm" variant="secondary" label="Open" accessibilityLabel={`Open the ${name.toLowerCase()} certificate`} busy={busy} onPress={() => void open()} />} />
    {picture ? <Image source={{ uri: picture }} accessibilityLabel={`${name} certificate`} resizeMode="contain" style={{ width: "100%", height: 420, marginBottom: 12 }} /> : null}
    {problem ? <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}><ErrorText>{problem}</ErrorText></View> : null}
  </View>;
}
