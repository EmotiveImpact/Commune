import { useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Sheet } from "../../src/ui/sheet";
import { TellBody } from "../../src/ui/tell";

/**
 * "I’ve paid": tell the person who paid the bill, on one slip (see
 * src/ui/tell). It is a claim until they confirm it; Commune never moves money.
 */
export default function Record() {
  const router = useRouter();
  const { shareId = "" } = useLocalSearchParams<{ shareId: string }>();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return <Sheet closing={closing} onClosed={leave}><TellBody shareId={shareId} close={() => setClosing(true)} /></Sheet>;
}
