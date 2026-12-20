import { Platform } from "react-native";
import { Directory, File, Paths } from "expo-file-system";

/**
 * Receipt photos as files in the app's own folder, which the phone backs up
 * and never clears. A photo from the camera or the scanner starts in a
 * temporary place; it is copied here when its bill is added.
 */
const folder = () => new Directory(Paths.document, "receipts");

/** Copies a photo in under that name. False if it couldn't be kept. */
export function keepPhotoFile(uri: string, name: string): boolean {
  if (Platform.OS === "web") return false;
  try {
    const home = folder();
    if (!home.exists) home.create({ intermediates: true, idempotent: true });
    const kept = new File(home, name);
    if (!kept.exists) new File(uri).copy(kept);
    return true;
  } catch { return false; }
}

/** Where a kept photo is now. The app's folder moves when the app updates, so this is worked out each time. */
export function photoFileUri(name: string): string {
  return new File(folder(), name).uri;
}

export function dropPhotoFile(name: string): void {
  if (Platform.OS === "web") return;
  try { const kept = new File(folder(), name); if (kept.exists) kept.delete(); } catch { /* already gone */ }
}
