import { Linking, Pressable } from "react-native";
import { shareUrl } from "../lib/share";
import { tap } from "./kit";
import { useToast } from "./toast";
import { useTheme } from "./theme";
import { WhatsAppMark } from "./whatsappMark";

/** Opens a WhatsApp address, telling the person if the phone can't. */
export function useOpenWhatsApp() {
  const toast = useToast();
  return (url: string) => { tap(); void Linking.openURL(url).catch(() => toast("WhatsApp couldn’t be opened on this phone.")); };
}

/**
 * Opens WhatsApp with a message ready for the person to send to whichever
 * chat they choose, usually the house group. Commune sends nothing itself.
 * A small round icon button that sits beside other actions; the label is
 * what a screen reader says.
 */
export function WhatsAppButton({ text, accessibilityLabel, size = 36 }: { text: string; accessibilityLabel: string; size?: number }) {
  const { c } = useTheme();
  const open = useOpenWhatsApp();
  return <Pressable accessibilityRole="link" accessibilityLabel={`${accessibilityLabel}, opens WhatsApp`} hitSlop={6}
    onPress={() => open(shareUrl(text))}
    style={({ pressed }) => ({ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center",
      borderWidth: 1, borderColor: c.outline, backgroundColor: c.surface, opacity: pressed ? 0.7 : 1 })}>
    <WhatsAppMark size={Math.round(size * 0.47)} color={c.ink} />
  </Pressable>;
}
