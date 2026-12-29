import { keepablePhoto } from "../receipts/photo";

/**
 * A file ready to send to a landlord or a home. A photo is drawn again as a
 * smaller JPEG, which also leaves behind where and when it was taken. A PDF
 * goes as it is.
 */
export async function keptFile(file: Blob): Promise<Blob> {
  if (file.type === "application/pdf") return file;
  const drawn = await keepablePhoto(file);
  const encoded = atob(drawn.slice(drawn.indexOf(",") + 1));
  return new Blob([Uint8Array.from(encoded, (char) => char.charCodeAt(0))], { type: "image/jpeg" });
}
