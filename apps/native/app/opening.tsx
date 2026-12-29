import { useCallback } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { usePrefs } from "../src/prefs";
import { useApp } from "../src/state";
import { todayIso } from "../src/lib/format";
import { addsEmail, arrivalFrom } from "../src/opening/engine";
import { OpeningFlow, type FlowData, type ScreenId } from "../src/opening/flow";
import { joinLinkFrom, joinLinkParams, joinLinkRoute } from "../src/opening/joinLink";
import { useOpening } from "../src/opening/store";
import { Intro, Invited, Launch, Pick } from "../src/opening/screensStart";
import { DemoMaths, DemoSettle, DemoSplit } from "../src/opening/screensDemo";
import { Code, Email, Name, Phone, Signin, Signup } from "../src/opening/screensAccount";
import { Join, Start } from "../src/opening/screensJoin";
import { ConfirmNumber, WhatsApp } from "../src/opening/screensNumber";
import { InviteScreen, KindScreen, Loading, NameCommune, Plans, Reminders, Shares, Trial, Welcome } from "../src/opening/screensSetup";
import { TimeBackScreen } from "../src/opening/screensTime";
import { COMMUNE_KINDS } from "../src/opening/stories";
import { SHARES, picked, startChores } from "../src/opening/shares";
import { useToast } from "../src/ui/toast";
import { coverKey } from "../src/opening/screensSetup";

const SCREENS: Record<ScreenId, React.ComponentType> = {
  launch: Launch, pick: Pick, invited: Invited, intro: Intro,
  "demo-split": DemoSplit, "demo-maths": DemoMaths, "demo-settle": DemoSettle,
  signup: Signup, email: Email, phone: Phone, code: Code, whatsapp: WhatsApp, "confirm-number": ConfirmNumber, name: Name, signin: Signin, start: Start, join: Join,
  kind: KindScreen, "name-commune": NameCommune, shares: Shares, invite: InviteScreen, reminders: Reminders,
  time: TimeBackScreen, plans: Plans, trial: Trial, welcome: Welcome, loading: Loading,
};

/**
 * The opening flow, shown the first time Commune opens and from Help.
 * ?from= says how someone arrived: invite-home|trip|work for an invitation,
 * link-<story> for an ad or website link. Anything else is the App Store.
 * ?code= and ?invite= carry the join link a signed-out person opened, and
 * ?at=signin opens on "Welcome back".
 */
export default function Opening() {
  const router = useRouter();
  const { from, at, code, invite } = useLocalSearchParams<{ from?: string; at?: string; code?: string; invite?: string }>();
  const { backend, status, refresh, setCurrent, signIn } = useApp();
  const { setDisplayName, setCover } = usePrefs();
  const opening = useOpening();
  const toast = useToast();

  const makeCommune = useCallback((d: FlowData) => backend.createCommune({ name: d.communeName.trim() || "Our commune", kind: COMMUNE_KINDS[d.kind], currency: d.currency }), [backend]);

  const onFinish = useCallback(async (d: FlowData) => {
    // "Use a password instead": the account already exists, made on the web.
    if (d.usePassword) {
      opening.save({ done: true, signedOut: false });
      router.replace({ pathname: "/sign-in", params: joinLinkParams(d.link) });
      return;
    }
    // A live server signs in during the flow, with the emailed code. Anyone
    // who reaches the end without doing so gets the sign-in screen.
    if (backend.mode === "server" && status === "signed-out" && !(await backend.me().catch(() => null))) {
      opening.save({ done: true, signedOut: false });
      router.replace({ pathname: "/sign-in", params: joinLinkParams(d.link) });
      return;
    }
    // The demo: a new person, on a first run or after signing out, gets an
    // empty account of their own; "I already have an account" opens the
    // sample one. Replayed from Help, it leaves the account in use alone.
    if (backend.mode === "demo" && (status === "signed-out" || opening.signedOut || !opening.done)) {
      if (d.mode === "new" && !d.returning) backend.startFresh?.(d.name, addsEmail(d) ? d.email : undefined);
      try { await signIn("", ""); } catch { /* the tabs show sign-in */ }
    }
    // A real account already has the name it was given.
    if (backend.mode === "demo" && d.name.trim() && !d.returning) setDisplayName(d.name.trim());
    // Joined a commune that already exists: nothing new is made. Until an
    // admin approves, the waiting screen says so.
    if (d.joining && !d.returning) {
      opening.save({ done: true, signedOut: false });
      await refresh();
      if (d.joining.status === "pending") { router.replace(`/join-code/${d.joining.token}`); return; }
      if (d.joining.communeId) setCurrent(d.joining.communeId);
      router.replace("/(tabs)");
      return;
    }
    // Signed in to follow a link: on to that commune's own screen, where they join it.
    if (d.link && (d.returning || d.link.kind === "invite")) {
      opening.save({ done: true, signedOut: false });
      await refresh();
      router.replace(joinLinkRoute(d.link));
      return;
    }
    if (d.mode === "new" && !d.returning) {
      // Each step stands on its own, so one that fails never hides the commune.
      let communeId: string | null = d.communeId;
      let missed = false;
      try {
        // Made already if its join code was shown; then only what changed since is saved.
        if (communeId) await backend.updateCommune(communeId, { name: d.communeName.trim() || "Our commune", kind: COMMUNE_KINDS[d.kind], currency: d.currency, address: null, destination: null, stayName: null, stayAddress: null });
        else communeId = await makeCommune(d);
      } catch { missed = true; }
      if (communeId) {
        // Everything picked on the way is kept: the cover, the chores, and (below) the bills that need an amount.
        setCover(communeId, coverKey(d));
        await startChores(backend, communeId, picked(SHARES[d.kind].chores, d.chores), todayIso());
      }
      await refresh();
      if (communeId) setCurrent(communeId);
      if (missed) toast(communeId ? "The last changes to your commune didn’t save. You can make them in its settings." : `Commune couldn’t set up ${d.communeName.trim() || "your commune"}. Start it again from here.`);
      opening.save({ done: true, signedOut: false, storyId: d.story.id, communeId, trialStart: todayIso(), plan: d.plan.n, storyCardClosed: false, bills: picked(SHARES[d.kind].money, d.money) });
    } else {
      opening.save({ done: true, signedOut: false });
      if (backend.mode === "server") await refresh();
    }
    router.replace("/(tabs)");
  }, [backend, status, refresh, setCurrent, setDisplayName, setCover, opening, router, signIn, makeCommune, toast]);

  if (!opening.loaded) return null;
  return <OpeningFlow arrived={arrivalFrom(typeof from === "string" ? from : null)} link={joinLinkFrom({ code, invite })} signingIn={at === "signin"} screens={SCREENS} onFinish={onFinish} backendMode={backend.mode} ways={backend.ways} makeCommune={makeCommune} />;
}
