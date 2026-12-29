import { ApiError, type Call } from "./apiError";

/*
 * Photos and documents kept for a home (0058): a repair's photo, a safety
 * certificate, or the paper a landlord is checked by.
 */

/** The most one may weigh. */
export const MAX_FILE = 8 * 1024 * 1024;

export type KeptFile = { base64: string; type: string };

/** Sends one file: the database says it may be kept, then its bytes follow. */
export async function keepFile(call: Call, kind: "repair" | "certificate" | "document", { base64, type }: KeptFile): Promise<string> {
  const bytes = Uint8Array.from(globalThis.atob(base64), (char) => char.charCodeAt(0));
  if (bytes.length > MAX_FILE) throw new ApiError(`That ${kind === "repair" ? "photo" : "file"} is over 8 MB. Choose a smaller one.`, 400);
  const { value: id } = await call<{ value: string }>("/operators/call/new_home_file", { method: "POST", body: JSON.stringify({ p_kind: kind, p_content_type: type, p_size_bytes: bytes.length }) });
  await call(`/files/${id}`, { method: "PUT", body: bytes, headers: { "Content-Type": type } });
  return id;
}

/** A file as a data: address, which says what kind it is. */
export function dataAddress(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new ApiError("That file couldn’t be opened. Try again.", 0));
    reader.readAsDataURL(blob);
  });
}
