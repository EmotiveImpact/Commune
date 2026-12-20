import { Image, ScrollView, View, useWindowDimensions } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { X } from "lucide-react-native";
import { useReceipts } from "../../src/receipts";
import { useApp } from "../../src/state";
import { useConfirm } from "../../src/ui/confirm";
import { PressScale } from "../../src/ui/motion";
import { Text } from "../../src/ui/text";
import { useToast } from "../../src/ui/toast";

/**
 * A bill's receipt photo on its own, as large as the screen allows: pinch to
 * read the small print. Whoever kept it can take it off the bill.
 */
export default function ReceiptPhoto() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { snapshots } = useApp();
  const receipts = useReceipts();
  const confirm = useConfirm();
  const toast = useToast();
  const photo = receipts.photoOf(id ?? "");
  const expense = snapshots.flatMap((snapshot) => snapshot.expenses).find((item) => item.id === id);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));

  async function remove() {
    if (!(await confirm({ title: "Remove this photo?", message: "The bill stays as it is. The photo is deleted from this phone.", yes: "Remove", destructive: true }))) return;
    receipts.remove(id ?? "");
    toast("Receipt photo removed.");
    leave();
  }

  return <View style={{ flex: 1, backgroundColor: "#000" }}>
    <StatusBar style="light" />
    {photo ? <ScrollView maximumZoomScale={4} minimumZoomScale={1} centerContent bouncesZoom showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false}
      contentContainerStyle={{ width, height, alignItems: "center", justifyContent: "center" }}>
      <Image source={{ uri: photo }} accessibilityLabel={expense ? `Receipt for ${expense.title}` : "Receipt"} resizeMode="contain"
        style={{ width, height: height - insets.top - insets.bottom - 132 }} />
    </ScrollView> : <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32 }}>
      <Text style={{ color: "rgba(255,255,255,0.72)", fontSize: 14, lineHeight: 20, textAlign: "center" }}>This photo is no longer on this phone.</Text>
    </View>}
    <View style={{ position: "absolute", top: insets.top + 8, left: 16, right: 16, flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text accessibilityRole="header" numberOfLines={1} style={{ color: "#fff", fontSize: 17, lineHeight: 22, fontWeight: "600" }}>{expense?.title ?? "Receipt"}</Text>
        <Text numberOfLines={1} style={{ color: "rgba(255,255,255,0.68)", fontSize: 13, lineHeight: 18 }}>Receipt photo</Text>
      </View>
      <PressScale scaleTo={0.9} accessibilityRole="button" accessibilityLabel="Close" onPress={leave} hitSlop={8}
        style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.16)", alignItems: "center", justifyContent: "center" }}>
        <X size={18} color="#fff" />
      </PressScale>
    </View>
    {photo ? <View style={{ position: "absolute", bottom: Math.max(insets.bottom, 16) + 4, left: 0, right: 0, alignItems: "center" }}>
      <PressScale accessibilityRole="button" accessibilityLabel="Remove this photo from the bill" onPress={() => void remove()} scaleTo={0.97} hitSlop={10}
        style={{ height: 34, paddingHorizontal: 14, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.14)", justifyContent: "center" }} pressedStyle={{ opacity: 0.6 }}>
        <Text style={{ color: "#fff", fontSize: 13, fontWeight: "500" }}>Remove photo</Text>
      </PressScale>
    </View> : null}
  </View>;
}
