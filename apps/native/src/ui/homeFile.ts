import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { failure, useApp } from "../state";

/**
 * A photo or certificate kept for a home. A picture comes back as `picture`,
 * to show in place, and at once when `now` is set. A PDF opens the phone's own
 * sheet, where it can be read, printed or saved.
 */
export function useHomeFile(id: string, name: string, now = false) {
  const { backend } = useApp();
  const [picture, setPicture] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function open() {
    setBusy(true); setProblem("");
    try {
      const file = await backend.homes.file(id);
      if (file.startsWith("data:image/")) setPicture(file);
      else await openPdf(file, `${name}.pdf`);
    } catch (cause) { setProblem(failure(cause, "That file couldn’t be opened. Try again.")); } finally { setBusy(false); }
  }
  useEffect(() => { if (now) void open(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return { picture, busy, problem, open };
}

async function openPdf(address: string, name: string): Promise<void> {
  if (Platform.OS === "web") {
    const link = document.createElement("a");
    link.href = address; link.download = name; link.click();
    return;
  }
  const kept = new File(Paths.cache, name);
  if (kept.exists) kept.delete();
  kept.create();
  kept.write(Uint8Array.from(globalThis.atob(address.slice(address.indexOf(",") + 1)), (char) => char.charCodeAt(0)));
  await Sharing.shareAsync(kept.uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf", dialogTitle: name });
}
