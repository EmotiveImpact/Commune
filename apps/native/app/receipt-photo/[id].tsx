import { useEffect, useState } from "react";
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
 * read the small print. A long receipt taken in parts shows every photo, top
 * to bottom, to scroll down. Whoever kept them can take them off the bill.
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
  const photos = receipts.photosOf(id ?? "");
  const photo = photos[0] ?? null;
  const many = photos.length > 1;
  // Each part as wide as the screen and as tall as its own shape, once the phone has said what that is.
  const [shapes, setShapes] = useState<Record<string, number>>({});
  const parts = photos.join("\n");
  useEffect(() => {
    if (!many) return;
    for (const uri of parts.split("\n")) Image.getSize(uri, (wide, high) => { if (wide && high) setShapes((known) => ({ ...known, [uri]: high / wide })); }, () => undefined);
  }, [many, parts]);
  const expense = snapshots.flatMap((snapshot) => snapshot.expenses).find((item) => item.id === id);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));

  async function remove() {
    if (!(await confirm(many
      ? { title: `Remove these ${photos.length} photos?`, message: "The bill stays as it is. The photos are deleted from this phone.", yes: "Remove", destructive: true }
      : { title: "Remove this photo?", message: "The bill stays as it is. The photo is deleted from this phone.", yes: "Remove", destructive: true }))) return;
    receipts.remove(id ?? "");
    toast(many ? "Receipt photos removed." : "Receipt photo removed.");
    leave();
  }

  return <View style={{ flex: 1, backgroundColor: "#000" }}>
    <StatusBar style="light" />
    {many ? <ScrollView maximumZoomScale={4} minimumZoomScale={1} bouncesZoom showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingTop: insets.top + 60, paddingBottom: Math.max(insets.bottom, 16) + 56 }}>
      {photos.map((uri, part) => <Image key={uri} source={{ uri }} resizeMode="contain"
        accessibilityLabel={`${expense ? `Receipt for ${expense.title}` : "Receipt"}, photo ${part + 1} of ${photos.length}`}
        style={{ width, height: width * (shapes[uri] ?? 4 / 3) }} />)}
    </ScrollView> : photo ? <ScrollView maximumZoomScale={4} minimumZoomScale={1} centerContent bouncesZoom showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false}
      contentContainerStyle={{ width, height, alignItems: "center", justifyContent: "center" }}>
      <Image source={{ uri: photo }} accessibilityLabel={expense ? `Receipt for ${expense.title}` : "Receipt"} resizeMode="contain"
        style={{ width, height: height - insets.top - insets.bottom - 132 }} />
    </ScrollView> : <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32 }}>
      <Text style={{ color: "rgba(255,255,255,0.72)", fontSize: 14, lineHeight: 20, textAlign: "center" }}>This photo is no longer on this phone.</Text>
    </View>}
    {/* The photos scroll under the name and the button, so those sit on a dark band. */}
    {many ? <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top + 52, backgroundColor: "rgba(0,0,0,0.78)" }} /> : null}
    {many ? <View pointerEvents="none" style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: Math.max(insets.bottom, 16) + 46, backgroundColor: "rgba(0,0,0,0.78)" }} /> : null}
    <View style={{ position: "absolute", top: insets.top + 8, left: 16, right: 16, flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text accessibilityRole="header" numberOfLines={1} style={{ color: "#fff", fontSize: 17, lineHeight: 22, fontWeight: "600" }}>{expense?.title ?? "Receipt"}</Text>
        <Text numberOfLines={1} style={{ color: "rgba(255,255,255,0.68)", fontSize: 13, lineHeight: 18 }}>{many ? `Receipt, ${photos.length} photos` : "Receipt photo"}</Text>
      </View>
      <PressScale scaleTo={0.9} accessibilityRole="button" accessibilityLabel="Close" onPress={leave} hitSlop={8}
        style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.16)", alignItems: "center", justifyContent: "center" }}>
        <X size={18} color="#fff" />
      </PressScale>
    </View>
    {photo ? <View style={{ position: "absolute", bottom: Math.max(insets.bottom, 16) + 4, left: 0, right: 0, alignItems: "center" }}>
      <PressScale accessibilityRole="button" accessibilityLabel={many ? "Remove these photos from the bill" : "Remove this photo from the bill"} onPress={() => void remove()} scaleTo={0.97} hitSlop={10}
        style={{ height: 34, paddingHorizontal: 14, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.14)", justifyContent: "center" }} pressedStyle={{ opacity: 0.6 }}>
        <Text style={{ color: "#fff", fontSize: 13, fontWeight: "500" }}>{many ? "Remove photos" : "Remove photo"}</Text>
      </PressScale>
    </View> : null}
  </View>;
}
