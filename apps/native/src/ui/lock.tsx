import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Fingerprint, LockKeyhole, ScanFace } from "lucide-react-native";
import { unlock, unlockWith, useUnlockWith } from "../lib/faceId";
import { shouldRelock } from "../lib/prefsStore";
import { usePrefs } from "../prefs";
import { Button } from "./kit";
import { Text } from "./text";
import { useTheme } from "./theme";
import { useConfirm } from "./confirm";
import { useToast } from "./toast";

/**
 * Settings > Unlock with Face ID (or Touch ID, or the passcode on a phone
 * without either). When it is on, Commune opens behind this cover and asks, and asks again once it has been away for the
 * time chosen in Settings (straight away, a minute or five). The moment the
 * app leaves the screen the cover goes up, so the app switcher's snapshot
 * shows the wordmark, never your bills. What is put inside waits until Commune
 * is open, so that nothing is said behind the cover.
 */
export function LockGate({ children }: { children?: ReactNode }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { faceId, lockAfter, loaded } = usePrefs();
  const lockWith = useUnlockWith();
  const [locked, setLocked] = useState(true);
  const [covered, setCovered] = useState(false);
  const [asking, setAsking] = useState(false);
  const askingNow = useRef(false);
  const awaySince = useRef<number | null>(null);
  const started = useRef(false);

  const ask = useCallback(async () => {
    if (askingNow.current) return;
    askingNow.current = true;
    setAsking(true);
    try { if (await unlock()) setLocked(false); } finally { askingNow.current = false; setAsking(false); }
  }, []);

  // On a cold start: locked only if Face ID is on, and ask straight away.
  useEffect(() => {
    if (!loaded || started.current) return;
    started.current = true;
    if (faceId) void ask(); else setLocked(false);
  }, [loaded, faceId, ask]);

  // Turning it off in Settings unlocks.
  useEffect(() => { if (loaded && !faceId) { setLocked(false); setCovered(false); } }, [loaded, faceId]);

  // Leaving: cover at once (the Face ID sheet itself only makes the app
  // "inactive", so the clock starts only in the background). Coming back:
  // ask again if it was away long enough, otherwise just uncover.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (!faceId || askingNow.current) return;
      if (state === "background") { if (awaySince.current == null) awaySince.current = Date.now(); setCovered(true); return; }
      if (state === "inactive") { setCovered(true); return; }
      const away = awaySince.current;
      awaySince.current = null;
      setCovered(false);
      if (shouldRelock(away, Date.now(), lockAfter)) { setLocked(true); void ask(); }
    });
    return () => sub.remove();
  }, [faceId, lockAfter, ask]);

  if (loaded && !locked && !covered) return <>{children}</>;
  return <View accessibilityViewIsModal style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.frame, alignItems: "center", justifyContent: "center", paddingBottom: insets.bottom, zIndex: 1000 }}>
    {loaded && faceId ? <View style={{ alignItems: "center", gap: 28 }}>
      <Text accessibilityRole="header" style={{ color: c.onFrame, fontSize: 40, fontFamily: "CommuneWordmark36", letterSpacing: -2 }}>commune.</Text>
      {lockWith === "your passcode" ? <LockKeyhole size={40} color={c.onFrame2} strokeWidth={1.5} /> : lockWith === "Touch ID" || lockWith === "your fingerprint" ? <Fingerprint size={40} color={c.onFrame2} strokeWidth={1.5} /> : <ScanFace size={40} color={c.onFrame2} strokeWidth={1.5} />}
      <View style={{ opacity: locked ? 1 : 0 }} pointerEvents={locked ? "auto" : "none"}>
        <Button onFrame label="Unlock" busy={asking} onPress={() => void ask()} />
      </View>
    </View> : null}
  </View>;
}

/**
 * Asks once, a moment after Home first opens, whether to lock Commune with
 * Face ID (or Touch ID, or the passcode). Only on a phone with a lock, only while it is off,
 * and never again whatever the answer (Settings can change it later).
 */
export function useLockOffer() {
  const { faceId, setFaceId, lockOffered, setLockOffered, loaded } = usePrefs();
  const confirm = useConfirm();
  const toast = useToast();
  const asked = useRef(false);
  useEffect(() => {
    if (!loaded || faceId || lockOffered || asked.current) return;
    asked.current = true;
    let live = true;
    const timer = setTimeout(() => {
      void (async () => {
        const found = await unlockWith();
        if (!found || !live) return;
        setLockOffered();
        const yes = await confirm({ title: `Lock Commune with ${found}?`, message: "Then nobody who picks up your phone can see your bills. You can change this in Settings.", yes: "Turn on", no: "Not now" });
        if (!yes || !(await unlock("Turn on the lock for Commune"))) return;
        setFaceId(true);
        toast(`Commune will ask for ${found} when it opens.`);
      })();
    }, 1500);
    return () => { live = false; clearTimeout(timer); };
  }, [loaded, faceId, lockOffered, setLockOffered, setFaceId, confirm, toast]);
}
