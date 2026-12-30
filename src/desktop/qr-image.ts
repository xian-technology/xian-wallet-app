import jsQR from "jsqr";

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_SIDE = 1600;

/** Decode only a local raster image. Bound the scratch canvas even for large screenshots. */
export async function readQrImage(file: File): Promise<string> {
  if (!["image/png", "image/jpeg"].includes(file.type) || !file.size || file.size > MAX_BYTES) {
    throw new Error("Choose a PNG or JPEG up to 10 MB.");
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => { throw new Error("Could not read the image."); });
    const ratio = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    const width = canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    const height = canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not read the image.");
    ctx.drawImage(image, 0, 0, width, height);
    const code = jsQR(ctx.getImageData(0, 0, width, height).data, width, height);
    if (!code) throw new Error("No QR code found. Try cropping the image to the code.");
    return code.data;
  } finally {
    URL.revokeObjectURL(url);
  }
}
