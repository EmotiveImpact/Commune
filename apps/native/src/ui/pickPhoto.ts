import * as ImagePicker from "expo-image-picker";

/**
 * Opens the phone's photo library for one picture, cropped square when asked.
 * Gives back its address on this phone, null if nothing was chosen, or
 * "denied" when Commune may not look at photos.
 */
export async function pickPhoto(square: boolean): Promise<string | null | "denied"> {
  const allowed = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!allowed.granted) return "denied";
  const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.7, allowsEditing: true, aspect: square ? [1, 1] : [3, 2] });
  if (picked.canceled || !picked.assets?.[0]) return null;
  return picked.assets[0].uri;
}
