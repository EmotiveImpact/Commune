import { useEffect, useState } from "react";
import { openHomeFile } from "../live/operators";
import { useCommand } from "./useCommand";

/**
 * A file kept for a home. A photo opens in place, and at once when `photo`
 * says it is one; anything else is saved as a download called `name`.
 */
export function useHomeFile(id: string, name: string, photo = false) {
  const [picture, setPicture] = useState<string | null>(null);
  const { busy, problem, run } = useCommand();
  const open = () => run(async () => {
    const file = await openHomeFile(id);
    if (file.type.startsWith("image/")) {
      // The page's rules allow pictures as data only.
      setPicture(await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("That picture couldn’t be opened. Try again."));
        reader.readAsDataURL(file);
      }));
      return;
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name}.pdf`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });
  useEffect(() => { if (photo) void open(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return { picture, busy, problem, open };
}
