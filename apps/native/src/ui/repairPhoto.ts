import * as ImagePicker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

/** The longest side kept. Enough to see what's broken, and quick to send. */
const LONGEST = 1600;

export type RepairPhoto = { uri: string; base64: string };

/**
 * One photo of a repair, from the camera or the library, drawn again as a
 * smaller JPEG, which also leaves behind where and when it was taken. Null if
 * none was chosen, or "denied" when Commune may not use that.
 */
export async function repairPhoto(from: "camera" | "library"): Promise<RepairPhoto | null | "denied"> {
  const allowed = from === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!allowed.granted) return "denied";
  const options = { mediaTypes: ["images" as const], quality: 1, exif: false };
  const picked = from === "camera" ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  const asset = picked.canceled ? undefined : picked.assets?.[0];
  if (!asset) return null;
  const drawing = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > LONGEST) drawing.resize(asset.width >= asset.height ? { width: LONGEST } : { height: LONGEST });
  const saved = await (await drawing.renderAsync()).saveAsync({ base64: true, compress: 0.8, format: SaveFormat.JPEG });
  if (!saved.base64) throw new Error("That photo couldn’t be read. Choose another one.");
  return { uri: saved.uri, base64: saved.base64.slice(saved.base64.indexOf(",") + 1) };
}
