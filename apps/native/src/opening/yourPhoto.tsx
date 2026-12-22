import { useState } from "react";
import { Image, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { usePrefs } from "../prefs";
import { PressScale, haptic } from "../ui/motion";
import { pickPhoto } from "../ui/pickPhoto";
import { Text } from "../ui/text";
import { FILL, O, type } from "./ui";

/** Your face on the name screen: tap to choose a photo, kept on this phone as Edit profile keeps it. Until then, your initial. */
export function YourPhoto({ initial }: { initial: string }) {
  const { photoUri, setPhotoUri } = usePrefs();
  const [denied, setDenied] = useState(false);
  const choose = async () => {
    const chosen = await pickPhoto(true).catch(() => null);
    setDenied(chosen === "denied");
    if (chosen && chosen !== "denied") { setPhotoUri(chosen); haptic.success(); }
  };
  return <View style={{ alignItems: "center", marginTop: 26 }}>
    <PressScale accessibilityRole="button" accessibilityLabel={photoUri ? "Change your photo" : "Add a photo"} onPress={() => void choose()}>
      <View style={{ width: 104, height: 104, borderRadius: 52, backgroundColor: O.you, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
        {photoUri ? <Image source={{ uri: photoUri }} style={FILL} /> : <Text style={{ fontSize: 44, color: "#f5f1ea" }}>{initial}</Text>}
      </View>
      <View style={{ position: "absolute", right: 0, bottom: 2, width: 34, height: 34, borderRadius: 17, backgroundColor: O.action, borderWidth: 3, borderColor: O.canvas, alignItems: "center", justifyContent: "center" }}>
        <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={O.onAction} strokeWidth={2.2} strokeLinejoin="round"><Path d="M4 8h3l2-2.5h6L17 8h3v11H4z" /><Path d="M15.5 13a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0z" /></Svg>
      </View>
    </PressScale>
    {denied ? <Text accessibilityLiveRegion="polite" style={[type.small, { marginTop: 10, textAlign: "center" }]}>Allow photos for Commune in Settings to choose one.</Text> : null}
  </View>;
}
