import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Building2, Clock, House, QrCode, X } from "lucide-react-native";
import { accountKey } from "../lib/account";
import { askedWords } from "../lib/joinCodes";
import { askedNow, useOpening } from "../opening/store";
import { useApp } from "../state";
import { Body, Pad, TopBar } from "./chrome";
import { Button, Panel, Row, T } from "./kit";
import { haptic, PressScale, Still } from "./motion";
import { useTheme } from "./theme";
import { useToast } from "./toast";

/** The request this account is waiting on, if it made one on this phone. */
export function useAsked() {
  const { asked, save } = useOpening();
  const { user } = useApp();
  return { asked: asked && asked.account === accountKey(user) ? asked : null, save };
}

/**
 * "Waiting for 22 Elm Road", for the person who asked with a code. It looks
 * again whenever the screen or the app comes back into view, opens the
 * commune's arrival with a toast, and says so if they were turned down.
 */
export function AskedCard() {
  const { c } = useTheme();
  const toast = useToast();
  const { asked, save } = useAsked();
  const { backend, snapshots, refresh } = useApp();
  const [busy, setBusy] = useState(false);
  const looking = useRef(false);

  const look = useCallback(async () => {
    if (!asked || asked.refused || looking.current) return;
    looking.current = true;
    try {
      const now = askedNow(asked, await backend.previewJoinCode(asked.token), snapshots.map((item) => item.commune.name));
      if (now === "refused") save({ asked: { ...asked, refused: true } });
      if (now !== "in") return;
      await refresh();
      save({ asked: null });
      haptic.success();
      toast(`You’re in ${asked.communeName}.`);
    } catch { /* Offline: they are still waiting as far as anyone knows. */ } finally { looking.current = false; }
  }, [asked, backend, snapshots, refresh, save, toast]);
  useFocusEffect(useCallback(() => { void look(); }, [look]));
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => { if (state === "active") void look(); });
    return () => sub.remove();
  }, [look]);

  if (!asked) return null;
  const { refused } = asked;
  return <Panel>
    <Row first left={<Tile><Clock size={19} color={c.ink} /></Tile>}
      title={refused ? `${asked.communeName} said no` : `Waiting for ${asked.communeName}`}
      meta={<T kind="label" muted>{refused ? "Ask them for a new code." : `You asked ${askedWords(asked.at)}`}</T>}
      right={refused
        ? <PressScale scaleTo={0.92} accessibilityRole="button" accessibilityLabel="Close" hitSlop={5} onPress={() => save({ asked: null })}
            style={{ width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: c.outline, alignItems: "center", justifyContent: "center" }}><X size={16} color={c.ink2} /></PressScale>
        : <Button size="sm" variant="secondary" label="Check" accessibilityLabel={`Check again with ${asked.communeName}`} busy={busy}
            onPress={() => { setBusy(true); void look().finally(() => setBusy(false)); }} />} />
  </Panel>;
}

/** What to do with no commune: see who you're waiting for, start one, or join one. */
export function NoCommune() {
  const { c } = useTheme();
  const router = useRouter();
  const { asked } = useAsked();
  const waiting = !!asked && !asked.refused;
  return <Still index={0} style={{ gap: 12 }}>
    <AskedCard />
    <Panel>
      <Row first left={<Tile><House size={19} color={c.ink} /></Tile>} title="Start a commune" meta={<T kind="label" muted>A home, a team or a trip</T>}
        right={<Button size="sm" variant={waiting ? "secondary" : "primary"} label="Start" accessibilityLabel="Start a commune" onPress={() => router.push("/new-commune")} />} />
      {waiting ? null : <Row left={<Tile><QrCode size={19} color={c.ink} /></Tile>} title="Join one" meta={<T kind="label" muted>With their code or link</T>}
        right={<Button size="sm" variant="secondary" label="Join" accessibilityLabel="Join a commune" onPress={() => router.push("/join-code")} />} />}
      {waiting ? null : <Row left={<Tile><Building2 size={19} color={c.ink} /></Tile>} title="Look after homes" meta={<T kind="label" muted>For landlords and letting agents</T>}
        right={<Button size="sm" variant="secondary" label="Open" accessibilityLabel="Look after homes, for landlords and letting agents" onPress={() => router.push("/landlord")} />} />}
    </Panel>
  </Still>;
}

/** Hub, Expenses and Settle before there is a commune to show. */
export function NoCommunePage({ tab, title, body }: { tab: string; title: string; body: string }) {
  const { c } = useTheme();
  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <TopBar title={tab} />
    <Body><Pad>
      <Still index={0} style={{ gap: 6, paddingHorizontal: 4 }}>
        <T kind="title" accessibilityRole="header">{title}</T>
        <T kind="body" muted>{body}</T>
      </Still>
      <NoCommune />
    </Pad></Body>
  </View>;
}

function Tile({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  return <View style={{ width: 42, height: 42, borderRadius: 12, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}>{children}</View>;
}
