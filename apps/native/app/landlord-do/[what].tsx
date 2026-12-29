import { useState } from "react";
import { useRouter } from "expo-router";
import { LandlordDrawer } from "../../src/landlord/windows";
import { Sheet } from "../../src/ui/sheet";

/** Any drawer on the landlord's side: a home, a repair to answer, a notice to write. */
export default function LandlordDo() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/landlord"));
  return <Sheet closing={closing} onClosed={leave}><LandlordDrawer close={() => setClosing(true)} /></Sheet>;
}
