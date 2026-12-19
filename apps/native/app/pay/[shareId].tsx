import { useState, type ReactNode } from "react";
import { Image, Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { BlurView } from "expo-blur";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { ArrowUpRight, Check, Copy, Star, X } from "lucide-react-native";
import { memberName, outstanding, payLinksOf } from "../../src/lib/derive";
import { firstName, money } from "../../src/lib/format";
import { bankDetailsText, formatSortCode, payLinkHref, PAY_PROVIDER_NAME, type PayLink } from "../../src/lib/payLinks";
import { useApp } from "../../src/state";
import { useCovers } from "../../src/ui/faces";
import { Avatar, Button, T, TextLink, tap, FITTED } from "../../src/ui/kit";
import { PayMark } from "../../src/ui/marks";
import { Rise } from "../../src/ui/motion";
import { Sheet } from "../../src/ui/sheet";
import { swapSheet } from "../../src/ui/origin";
import { Text } from "../../src/ui/text";
import { useTheme } from "../../src/ui/theme";

const PHOTO = 138;
/** How much of the commune's photo shows, and how soft it is: enough to feel like home, not so much that it competes. */
const PHOTO_OPACITY = 0.6;
const PHOTO_BLUR = 10;

/** v7's dark frosted glass with a soft light edge, for the label and close button over the photo. */
function Glass({ style, children }: { style: StyleProp<ViewStyle>; children: ReactNode }) {
  return <View style={[{ overflow: "hidden", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.2)" }, style]}>
    <BlurView intensity={20} tint="dark" style={StyleSheet.absoluteFill} />
    <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(14,16,24,0.38)" }]} />
    {/* Above the glass: on the web a positioned layer paints over plain content. */}
    <View style={{ zIndex: 1 }}>{children}</View>
  </View>;
}

/**
 * "Pay Jean Phil £42.00": the commune's photo across the top, who and how
 * much under it, every way they take money as tiles, and one button that
 * says exactly what happens. Their favourite is picked to start with, so
 * most people pay in one tap. Commune never moves money: the button opens
 * the payer's own app, with the amount filled in where it can, and coming
 * back asks whether it went. A bank transfer shows the details and copies
 * them instead.
 */
function PayBody({ close }: { close: () => void }) {
  const { c } = useTheme();
  const router = useRouter();
  const { shareId } = useLocalSearchParams<{ shareId: string }>();
  const { snapshots, openPayLink } = useApp();
  const coverOf = useCovers();
  const [picked, setPicked] = useState<PayLink["provider"] | null>(null);
  const [copied, setCopied] = useState(false);
  const found = snapshots.flatMap((snapshot) => snapshot.expenses.flatMap((expense) => expense.shares
    .filter((share) => share.id === shareId).map((share) => ({ snapshot, expense, share }))))[0];
  const left = found ? outstanding(found.share) : 0;
  if (!found || !left) {
    return <View style={[FITTED, { padding: 24, paddingTop: 30, gap: 14, backgroundColor: c.canvas }]}>
      <T kind="title">Nothing left to pay</T>
      <T kind="body" muted>This share is settled or no longer here.</T>
      <Button label="Close" variant="secondary" onPress={close} />
    </View>;
  }
  const { snapshot, expense } = found;
  const currency = snapshot.commune.currency;
  const fullName = memberName(snapshot, expense.paidByUserId);
  const name = firstName(fullName);
  const amount = money(left, currency);
  const links = payLinksOf(snapshot, expense.paidByUserId);
  const chosen = links.find((link) => link.provider === picked) ?? links.find((link) => link.preferred) ?? links[0];
  const tell = () => { swapSheet(); router.replace(`/record/${shareId}`); };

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
    const target = payLinkHref(chosen, left, currency, expense.title);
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
          trailing={<ArrowUpRight size={16} color={c.onAction} />}
          onPress={() => { close(); openPayLink(shareId, provider, target.href); }} />
        <T kind="label" muted style={{ textAlign: "center" }}>{target.amountFilled ? `Opens ${provider} with ${amount} filled in.` : `Opens ${name}’s ${provider}. Enter ${amount}.`}</T>
      </>;
    }
  }

  return <ScrollView style={[FITTED, { flexGrow: 0, backgroundColor: c.canvas }]} contentContainerStyle={{ paddingBottom: 12 }} bounces={false}>
    {/* The commune's own photo, softened so it sits behind the face and
        amount rather than competing with them, fading into the sheet. */}
    <View style={{ height: PHOTO, backgroundColor: c.canvas, overflow: "hidden" }}>
      <Image source={coverOf(snapshot.commune)} resizeMode="cover" accessibilityIgnoresInvertColors style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", opacity: PHOTO_OPACITY }} />
      {PHOTO_BLUR ? <BlurView intensity={PHOTO_BLUR} tint="default" style={StyleSheet.absoluteFill} /> : null}
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="none" pointerEvents="none">
        <Defs><LinearGradient id="payFade" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0.4" stopColor={c.canvas} stopOpacity={0} /><Stop offset="1" stopColor={c.canvas} stopOpacity={1} />
        </LinearGradient></Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#payFade)" />
      </Svg>
      <Glass style={{ position: "absolute", left: 14, top: 14, height: 28, maxWidth: "62%", paddingHorizontal: 11, borderRadius: 14 }}>
        <Text numberOfLines={1} style={{ color: "#fff", fontSize: 12.5, fontWeight: "600" }}>{snapshot.commune.name}</Text>
      </Glass>
      <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close} hitSlop={6} style={{ position: "absolute", right: 14, top: 12 }}>
        <Glass style={{ width: 32, height: 32, borderRadius: 16 }}><X size={15} color="#fff" strokeWidth={2.4} /></Glass>
      </Pressable>
    </View>

    {/* Who and how much: their face lifts onto the photo. */}
    <Rise index={0} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20, marginTop: -30 }}>
      <View style={{ padding: 3, borderRadius: 31, backgroundColor: c.canvas, shadowColor: "#0e1018", shadowOpacity: 0.16, shadowRadius: 7, shadowOffset: { width: 0, height: 4 } }}>
        <Avatar name={fullName} size={56} />
      </View>
      <View style={{ flex: 1, minWidth: 0, paddingTop: 22 }}>
        <T kind="label" muted style={{ fontWeight: "500" }}>Pay {name}</T>
        <T kind="section" accessibilityRole="header" lines={1} style={{ fontSize: 19, lineHeight: 24 }}>{expense.title}</T>
      </View>
      <Text style={{ paddingTop: 22, fontSize: 34, lineHeight: 40, fontWeight: "500", letterSpacing: -1.2, color: c.ink, fontVariant: ["tabular-nums"] }}>{amount}</Text>
    </Rise>

    {links.length ? <>
      {/* Every way they take money; the chosen one carries a tick. */}
      <Rise index={1} style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, paddingHorizontal: 16, paddingTop: 18 }}>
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
      <Rise index={2} style={{ paddingHorizontal: 16, paddingTop: 14, gap: 10 }}>{action}</Rise>
      <Rise index={3} style={{ paddingTop: 8 }}><TextLink centred label={`Already paid? Tell ${name}`} onPress={tell} /></Rise>
    </> : <Rise index={1} style={{ paddingHorizontal: 16, paddingTop: 18, gap: 10 }}>
      <T kind="body" muted style={{ textAlign: "center", paddingHorizontal: 8 }}>{name} hasn’t said how they like to be paid. Pay them however you usually do, then tell them here.</T>
      <Button size="lg" block label={`I’ve paid, tell ${name}`} onPress={tell} />
    </Rise>}
  </ScrollView>;
}

export default function Pay() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return <Sheet bleed closing={closing} onClosed={leave}><PayBody close={() => setClosing(true)} /></Sheet>;
}
