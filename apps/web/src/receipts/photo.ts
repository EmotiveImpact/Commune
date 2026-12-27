/** The longest side a kept photo has: small print can still be read, at about half a megabyte. */
const KEPT_SIDE = 2400;

/** The photo the right way up, as a JPEG small enough to keep with its bill. Throws, in words to show, when it can't be opened. */
export async function keepablePhoto(file: Blob): Promise<string> {
  if (file.type === "application/pdf") throw new Error("That’s a PDF. Choose a photo or a screenshot of the receipt.");
  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("Couldn’t open that photo. Try a JPEG or PNG.");
  }
  try {
    const scale = Math.min(1, KEPT_SIDE / Math.max(picture.width, picture.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Couldn’t open that photo. Try again.");
    // A screenshot can be see-through, which a JPEG would turn black.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8);
  } finally {
    picture.close();
  }
}
