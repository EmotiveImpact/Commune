import { Platform } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import type { KeptFile } from "../lib/homeFiles";
import { repairPhoto } from "./repairPhoto";

export type PickedFile = KeptFile & { name: string };

/** A PDF from Files, or a photo of the paper itself. Null if none was chosen, "denied" when Commune may not use the camera or the photos. */
export async function pickPaper(from: "file" | "camera" | "library"): Promise<PickedFile | null | "denied"> {
  if (from !== "file") {
    const photo = await repairPhoto(from);
    return photo && photo !== "denied" ? { base64: photo.base64, type: "image/jpeg", name: "Your photo" } : photo;
  }
  const picked = await DocumentPicker.getDocumentAsync({ type: "application/pdf", base64: true });
  const asset = picked.canceled ? undefined : picked.assets[0];
  if (!asset) return null;
  if (asset.mimeType && asset.mimeType !== "application/pdf") throw new Error("Choose a PDF, or take a photo of it.");
  const data = Platform.OS === "web" ? asset.base64 ?? "" : await new File(asset.uri).base64();
  return { base64: data.slice(data.indexOf(",") + 1), type: "application/pdf", name: asset.name };
}

/** The words in a spreadsheet saved as .csv, or null if none was chosen. */
export async function pickList(): Promise<string | null> {
  const picked = await DocumentPicker.getDocumentAsync({ type: ["text/csv", "text/comma-separated-values", "text/plain"], base64: false });
  const asset = picked.canceled ? undefined : picked.assets[0];
  if (!asset) return null;
  return Platform.OS === "web" ? await asset.file?.text() ?? "" : await new File(asset.uri).text();
}
