import { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { JoinEntry } from "../../src/opening/screensJoin";
import { paintOpening } from "../../src/opening/ui";
import { useApp } from "../../src/state";
import { useTheme } from "../../src/ui/theme";

/**
 * Joining another commune once you are signed in: the opening's own "type,
 * paste or scan" screen. What it finds opens on the page a scanned code opens
 * on, which asks to join and keeps the request for Home.
 */
export default function JoinWithCode() {
  const { dark } = useTheme();
  paintOpening(dark);
  const router = useRouter();
  const { status } = useApp();
  const [entry, setEntry] = useState("");
  if (status === "signed-out") return <Redirect href="/opening" />;
  return <JoinEntry entry={entry} setEntry={setEntry} onBack={() => { if (router.canGoBack()) router.back(); else router.replace("/"); }}
    onFound={(token) => router.replace({ pathname: "/join-code/[token]", params: { token } })} />;
}
