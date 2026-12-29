import { Linking, View } from "react-native";
import { useRouter } from "expo-router";
import { ChevronRight, Mail } from "lucide-react-native";
import { Body, Pad } from "../src/ui/chrome";
import { Button, Kicker, Panel, Row, T } from "../src/ui/kit";
import { useTheme } from "../src/ui/theme";
import { DEMO_ELM_STICKER } from "../src/lib/demo";
import { useApp } from "../src/state";

const SUPPORT = "support@ourcommune.io";

/** Help and feedback: what Commune does, and a way to write to us. */
export default function Help() {
  const { c } = useTheme();
  const router = useRouter();
  const { backend } = useApp();
  return <Body>
    <Pad>
      <Panel pad>
        <T kind="strong">What Commune does</T>
        <T kind="body" muted>Commune records what people in a household, workspace or trip spend and pay each other. It never moves money. You pay in your own app, then record it here, and the person you paid confirms it.</T>
      </Panel>
      <Panel>
        {[["1", "Add a bill", "Say what it was, who paid and who shares it. Commune works out each share."],
          ["2", "Pay in your own app", "Tap Pay and your bank or PayPal opens with the amount filled in."],
          ["3", "They confirm it", "The person you paid confirms it arrived, and you’re square."]].map(([n, title, body], index) => <Row key={n} first={index === 0}
          left={<View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: c.settled, alignItems: "center", justifyContent: "center" }}><T kind="label" color={c.onSettled} style={{ fontWeight: "700" }}>{n}</T></View>}
          title={title} meta={<T kind="label" muted>{body}</T>} />)}
      </Panel>
      <Panel pad>
        <T kind="strong">Questions or ideas</T>
        <T kind="body" muted>Write to us at {SUPPORT}.</T>
        <Button variant="secondary" label="Email us" icon={<Mail size={15} color={c.ink} />} onPress={() => void Linking.openURL(`mailto:${SUPPORT}?subject=Commune%20for%20iPhone`).catch(() => undefined)} />
      </Panel>
      <Panel>
        <Row first onPress={() => router.push("/opening")} title="Watch the opening stories again" right={<ChevronRight size={17} color={c.ink2} />} />
        <Row onPress={() => router.push("/landlord")} title="Landlords and letting agents" meta={<T kind="label" muted>Look after your homes on Commune</T>} right={<ChevronRight size={17} color={c.ink2} />} />
      </Panel>
      {/* The sample account only: ways to see what a newcomer sees. A real account never shows these. */}
      {backend.mode === "demo" ? <View style={{ gap: 8 }}>
        <Kicker>Try it as someone new · sample account</Kicker>
        <Panel>
          <Row first onPress={() => router.push("/opening?from=invite-trip")} title="Invited to a trip" right={<ChevronRight size={17} color={c.ink2} />} />
          <Row onPress={() => router.push("/opening?from=link-villa")} title="Arriving from an advert" right={<ChevronRight size={17} color={c.ink2} />} />
          <Row onPress={() => router.push("/join/demo")} title="Joining from an invitation" right={<ChevronRight size={17} color={c.ink2} />} />
          <Row onPress={() => router.push(`/join-code/${DEMO_ELM_STICKER}`)} title="Joining by QR code" right={<ChevronRight size={17} color={c.ink2} />} />
        </Panel>
      </View> : null}
    </Pad>
  </Body>;
}
