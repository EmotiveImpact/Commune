import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { Check, Copy, Star, X } from "lucide-react-native";
import { findShares, hasLeft, memberName, outstanding, payAllShares, payLinksOf } from "../../src/lib/derive";
import { firstName, joinAnd, money } from "../../src/lib/format";
import { bankDetailsText, formatSortCode, payLinkHref, PAY_PROVIDER_NAME, type PayLink } from "../../src/lib/payLinks";
import { useApp } from "../../src/state";
import { SheetGone } from "../../src/ui/form";
import { Avatar, Button, T, TextLink, tap, FITTED } from "../../src/ui/kit";
import { PayMark } from "../../src/ui/marks";
import { Rise } from "../../src/ui/motion";
import { Sheet } from "../../src/ui/sheet";
import { swapSheet } from "../../src/ui/origin";
import { Text } from "../../src/ui/text";
import { useTheme } from "../../src/ui/theme";

/**
 * "Pay Jean Phil £42.00": who and how much at the top, every way they take
 * money as tiles, and one button that says exactly what happens. Their favourite is picked to start with, so
 * most people pay in one tap. Commune never moves money: the button opens
 * the payer's own app, with the amount filled in where it can, and coming
 * back asks whether it went. A bank transfer shows the details and copies
 * them instead.
 *
 * Several share ids, joined by commas, pay one person every bill at once:
 * one transfer for the total, with the bills listed so it is clear what it
 * covers. Coming back then tells them about each bill on its own.
 */
function PayBody({ close }: { close: () => void }) {
  const { c } = useTheme();
  const router = useRouter();
  const { shareId } = useLocalSearchParams<{ shareId: string }>();
  const { snapshots, openPayLink } = useApp();
  const [picked, setPicked] = useState<PayLink["provider"] | null>(null);
  const [copied, setCopied] = useState(false);
  const ids = (shareId ?? "").split(",").filter(Boolean);
  const found = ids.length > 1 ? payAllShares(snapshots, ids) : findShares(snapshots, ids);
  const left = found.reduce((sum, item) => sum + outstanding(item.share), 0);
  if (!found.length || !left) {
    return <SheetGone title="Nothing left to pay" body={ids.length > 1 ? "These bills are settled or already recorded." : "This share is settled or no longer here."} onClose={close} />;
  }
  const { snapshot, expense } = found[0];
  const several = found.length > 1;
  const currency = snapshot.commune.currency;
  const fullName = memberName(snapshot, expense.paidByUserId);
  const name = firstName(fullName);
  const gone = hasLeft(snapshot, expense.paidByUserId);
  const amount = money(left, currency);
  const key = found.map((item) => item.share.id).join(",");
  const what = several ? joinAnd(found.map((item) => item.expense.title)) : expense.title;
  const links = payLinksOf(snapshot, expense.paidByUserId);
  const chosen = links.find((link) => link.provider === picked) ?? links.find((link) => link.preferred) ?? links[0];
  // One bill can be recorded with its own amount and date; several are told together.
  const tell = () => { swapSheet(); router.replace(several ? `/paid/${key}` : `/record/${key}`); };
  const lift = several ? 1 : 0;

  // Under each tile: their favourite, whether the amount goes in for you, or what a bank transfer needs.
  const subOf = (link: PayLink) => {
    if (link.preferred) return "Favourite";
    if (link.provider === "bank") return "Account details";
    return payLinkHref(link, left, currency)?.amountFilled ? `${amount} filled in` : "Opens profile";
  };

  // The one button, and the line under it that says what it will do.
  let action = null;
  if (chosen) {
    const provider = PAY_PROVIDER_NAME[chosen.provider];
    const target = payLinkHref(chosen, left, currency, what);
    if (!target) {
      action = <>
        <View style={{ flexDirection: "row", backgroundColor: c.surface, borderRadius: 16, borderWidth: 1, borderColor: c.outline2 }}>
          {[["Name", chosen.accountName ?? name], ["Sort code", formatSortCode(chosen.sortCode)], ["Account", chosen.accountNumber ?? ""]].map(([label, value], index) =>
            <View key={label} style={{ flex: index === 0 ? 1.1 : 1, paddingVertical: 11, paddingHorizontal: 13, borderLeftWidth: index ? 1 : 0, borderLeftColor: c.outline2 }}>
              <T kind="note" muted>{label}</T>
              <T kind="strong" lines={1} style={{ fontVariant: ["tabular-nums"], marginTop: 2 }}>{value}</T>
            </View>)}
        </View>
        <Button size="lg" block label={copied ? "Copied" : "Copy details"} accessibilityLabel={`Copy ${name}’s bank details`}
          icon={copied ? <Check size={16} color={c.onAction} /> : <Copy size={16} color={c.onAction} />}
          onPress={() => { Clipboard.setStringAsync(bankDetailsText(chosen)).then(() => { setCopied(true); tap("success"); }).catch(() => undefined); }} />
        <T kind="label" muted style={{ textAlign: "center" }}>Paste them into your bank and send {amount}.</T>
      </>;
    } else {
      action = <>
        <Button size="lg" block label={`Pay ${amount} with ${provider}`} accessibilityLabel={`Pay ${amount} with ${provider}, opens ${provider}`}
          onPress={() => { close(); openPayLink(key, provider, target.href); }} />
        <T kind="label" muted style={{ textAlign: "center" }}>{target.amountFilled ? `Opens ${provider} with ${amount} filled in.` : `Opens ${name}’s ${provider}. Enter ${amount}.`}</T>
      </>;
    }
  }

  return <ScrollView style={[FITTED, { flexGrow: 0, backgroundColor: c.canvas }]} contentContainerStyle={{ paddingBottom: 12 }} bounces={false}>
    {/* Where it is from, and a way out. */}
    <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 20, paddingRight: 14, paddingTop: 4, minHeight: 36 }}>
      <T kind="label" muted lines={1} style={{ flex: 1, fontWeight: "500" }}>{joinAnd([...new Set(found.map((item) => item.snapshot.commune.name))])}</T>
      <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close} hitSlop={6}
        style={({ pressed }) => ({ width: 32, height: 32, borderRadius: 16, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.7 : 1 })}>
        <X size={15} color={c.ink} strokeWidth={2.4} />
      </Pressable>
    </View>

    {/* Who and how much. */}
    <Rise index={0} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20, paddingTop: 6 }}>
      <Avatar name={fullName} size={52} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <T kind="label" muted style={{ fontWeight: "500" }}>Pay {name}</T>
        <T kind="section" accessibilityRole="header" lines={1} style={{ fontSize: 19, lineHeight: 24 }}>{several ? (found.length === 2 ? "Both bills" : `All ${found.length} bills`) : expense.title}</T>
      </View>
      <Text style={{ fontSize: 34, lineHeight: 40, fontWeight: "500", letterSpacing: -1.2, color: c.ink, fontVariant: ["tabular-nums"] }}>{amount}</Text>
    </Rise>

    {/* What the one payment covers. */}
    {several ? <Rise index={1} style={{ paddingHorizontal: 16, paddingTop: 16 }}>
      <View style={{ backgroundColor: c.surface, borderRadius: 16, borderWidth: 1, borderColor: c.outline2 }}>
        {found.map((item, index) => <View key={item.share.id} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, paddingHorizontal: 14, borderTopWidth: index ? 1 : 0, borderTopColor: c.outline2 }}>
          <T kind="body" lines={1} style={{ flex: 1 }}>{item.expense.title}</T>
          <T kind="body" muted style={{ fontVariant: ["tabular-nums"] }}>{money(outstanding(item.share), currency)}</T>
        </View>)}
      </View>
    </Rise> : null}

    {links.length ? <>
      {/* Every way they take money; the chosen one carries a tick. */}
      <Rise index={1 + lift} style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, paddingHorizontal: 16, paddingTop: 18 }}>
        {links.map((link) => {
          const on = link.provider === chosen?.provider;
          return <Pressable key={link.provider} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={`${PAY_PROVIDER_NAME[link.provider]}, ${subOf(link)}`}
            onPress={() => { tap("select"); setPicked(link.provider); setCopied(false); }}
            style={({ pressed }) => ({
              flexGrow: 1, flexBasis: "40%", height: 62, borderRadius: 16, backgroundColor: c.surface, flexDirection: "row", alignItems: "center", gap: 10,
              paddingHorizontal: on ? 11 : 12, borderWidth: on ? 2 : 1, borderColor: on ? c.action : c.outline, opacity: pressed ? 0.85 : 1,
            })}>
            <PayMark provider={link.provider} size={32} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <T kind="body" lines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: "500" }}>{PAY_PROVIDER_NAME[link.provider]}</T>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                {link.preferred ? <Star size={11} color="#c99a2e" fill="#e9b949" /> : null}
                <T kind="note" muted lines={1}>{subOf(link)}</T>
              </View>
            </View>
            {on ? <View style={{ position: "absolute", right: -7, top: -7, width: 21, height: 21, borderRadius: 11, backgroundColor: c.action, borderWidth: 2, borderColor: c.canvas, alignItems: "center", justifyContent: "center" }}>
              <Check size={11} color={c.onAction} strokeWidth={3.4} />
            </View> : null}
          </Pressable>;
        })}
      </Rise>
      <Rise index={2 + lift} style={{ paddingHorizontal: 16, paddingTop: 14, gap: 10 }}>{action}</Rise>
      <Rise index={3 + lift} style={{ paddingTop: 8 }}><TextLink centred label={`Already paid? Tell ${name}`} onPress={tell} /></Rise>
    </> : <Rise index={1 + lift} style={{ paddingHorizontal: 16, paddingTop: 18, gap: 10 }}>
      <T kind="body" muted style={{ textAlign: "center", paddingHorizontal: 8 }}>{gone ? "They’ve left. Once you’ve paid them, record it here." : `${name} hasn’t said how they like to be paid. Pay them however you usually do, then tell them here.`}</T>
      <Button size="lg" block label={gone ? "I’ve paid" : `I’ve paid, tell ${name}`} onPress={tell} />
    </Rise>}
  </ScrollView>;
}

export default function Pay() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return <Sheet closing={closing} onClosed={leave}><PayBody close={() => setClosing(true)} /></Sheet>;
}
