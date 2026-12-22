import { useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Sheet } from "../../src/ui/sheet";
import { TellAllBody, TellBody } from "../../src/ui/tell";

/**
 * Asked on coming back from a pay link: did the money go? The same Tell slip,
 * with the app you opened already chosen; several bills paid at once are told
 * one report per bill. They still confirm it before anything changes.
 */
export default function Paid() {
  const router = useRouter();
  const { shareId = "", provider = "" } = useLocalSearchParams<{ shareId: string; provider?: string }>();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  const close = () => setClosing(true);
  return <Sheet closing={closing} onClosed={leave}>{shareId.includes(",")
    ? <TellAllBody shareIds={shareId.split(",").filter(Boolean)} provider={provider || undefined} close={close} />
    : <TellBody shareId={shareId} provider={provider || undefined} close={close} />}</Sheet>;
}
