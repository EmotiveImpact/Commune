import { View } from "react-native";
import { Text } from "./text";
import { useRouter } from "expo-router";
import { hasLeft, payLinksOf } from "../lib/derive";
import { firstName, money } from "../lib/format";
import { payLinkHref, PAY_PROVIDER_NAME, type PayLink } from "../lib/payLinks";
import type { CurrencyCode } from "../lib/types";
import { useApp } from "../state";
import { Button, T, TextLink } from "./kit";
import { PayMark } from "./marks";
import { useTheme } from "./theme";

export type PayTarget = {
  shareId: string; communeId: string; payerId: string; payerName: string;
  amountMinor: number; currency: CurrencyCode; title: string;
};

/**
 * The main way to pay someone. With a favourite, the button opens it with the
 * amount filled in; with several and no favourite, it opens a sheet of all of
 * them; with none, it records a payment made however you usually pay them.
 * `quiet` (Home's next step card) keeps one button and puts the other ways
 * and "Already paid" under it as plain links, without the app chips.
 */
export function PayPrimary({ target, size = "lg", onStart, allow, quiet }: { target: PayTarget; size?: "lg" | "md"; onStart?(): void; allow?(): boolean; quiet?: boolean }) {
  const router = useRouter();
  const { snapshots, openPayLink } = useApp();
  const links = payLinksOf(snapshots.find((item) => item.commune.id === target.communeId), target.payerId);
  const amount = money(target.amountMinor, target.currency);
  const name = firstName(target.payerName);
  // allow() is false just after a swipe, so a drag that ends on a button never pays.
  const ok = () => !allow || allow();
  const tell = () => { if (!ok()) return; onStart?.(); router.push(`/record/${target.shareId}`); };
  const sheet = () => { if (!ok()) return; onStart?.(); router.push(`/pay/${target.shareId}`); };
  if (!links.length) {
    return <>
      <Button size={size} block label={`I’ve paid ${name} ${amount}`} onPress={tell} />
      <T kind="note" muted>{hasLeft(snapshots.find((item) => item.commune.id === target.communeId), target.payerId)
        ? "They’ve left. Once you’ve paid them, record it here."
        : `${name} hasn’t said how they like to be paid. Pay them however you usually do, then record it here.`}</T>
    </>;
  }
  const favourite = links.find((link) => link.preferred);
  if (favourite) {
    const provider = PAY_PROVIDER_NAME[favourite.provider];
    const href = payLinkHref(favourite, target.amountMinor, target.currency, target.title);
    const others = links.length - 1;
    const button = href
      ? <Button size={size} block label={`Pay ${amount} with ${provider}`} accessibilityLabel={`Pay ${amount} with ${provider}, opens ${provider}`}
        onPress={() => { if (!ok()) return; onStart?.(); openPayLink(target.shareId, provider, href.href); }} />
      : <Button size={size} block label={`Pay ${amount} by bank transfer`} onPress={sheet} />;
    if (quiet) return <>
      {button}
      <QuietLinks name={name} others={others > 0 ? sheet : undefined} tell={tell} />
    </>;
    return <>
      {button}
      <View style={{ flexDirection: "row", gap: 10 }}>
        {others > 0 ? <View style={{ flex: 1 }}><Button block variant="secondary" label={`Other ways (${others})`} onPress={sheet} /></View> : null}
        <View style={{ flex: 1 }}><Button block variant="secondary" label="Already paid" accessibilityLabel={`Already paid ${name}`} onPress={tell} /></View>
      </View>
      <PayWith name={name} links={links} />
      <T kind="note" muted>{href?.amountFilled ? `${name}’s favourite. It opens with ${amount} filled in.` : href ? `${name}’s favourite. Enter ${amount} when it opens.` : `${name}’s favourite. Their details are a tap away.`}</T>
    </>;
  }
  if (quiet) return <>
    <Button size={size} block label={`Pay ${name} ${amount}`} onPress={sheet} />
    <QuietLinks name={name} tell={tell} />
  </>;
  return <>
    <Button size={size} block label={`Pay ${name} ${amount}`} onPress={sheet} />
    <PayWith name={name} links={links} />
    <TextLink centred muted label={`Already paid? Tell ${name}`} onPress={tell} />
  </>;
}

/** "Other ways · Already paid" as two quiet links under the pay button. */
function QuietLinks({ name, others, tell }: { name: string; others?: () => void; tell: () => void }) {
  return <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 8 }}>
    {others ? <>
      <TextLink label="Other ways" accessibilityLabel={`Other ways to pay ${name}`} onPress={others} />
      <T kind="label" muted>·</T>
    </> : null}
    <TextLink label="Already paid" accessibilityLabel={`Already paid ${name}`} onPress={tell} />
  </View>;
}

/** "Sam takes" and a small pill for each way they take money. */
export function PayWith({ name, links }: { name: string; links: PayLink[] }) {
  const { c } = useTheme();
  return <View accessibilityLabel={`${name} takes ${links.map((link) => PAY_PROVIDER_NAME[link.provider]).join(", ")}`} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
    <Text style={{ fontSize: 12.5, color: c.ink2, marginRight: 2 }}>{name} takes</Text>
    {links.map((link) => <View key={link.provider} style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 28, paddingLeft: 4, paddingRight: 10, borderRadius: 14, borderWidth: 1, borderColor: c.outline }}>
      <PayMark provider={link.provider} size={20} />
      <Text style={{ fontSize: 12.5, fontWeight: "500", color: c.ink }}>{PAY_PROVIDER_NAME[link.provider]}</Text>
    </View>)}
  </View>;
}

/** True when the person you owe has said how they like to be paid. */
export function usePayable(communeId: string, payerId: string) {
  const { snapshots } = useApp();
  return payLinksOf(snapshots.find((item) => item.commune.id === communeId), payerId).length > 0;
}
