/** Photos for the mesh. A radio packet is limited to about 32 KB, so photos are shrunk until they fit. */
import { b64d, b64e } from "./bytes";

export const MAX_IMAGE_BYTES = 12000;
const PREFIX = "data:image/jpeg;base64,";

export const isJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

export function dataUrlToBytes(dataUrl: string): Uint8Array {
  if (!dataUrl.startsWith(PREFIX)) throw new Error("Only JPEG photos are supported");
  return b64d(dataUrl.slice(PREFIX.length));
}

/** Only ever builds the URL itself, after checking the bytes really start like a JPEG. */
export function jpegToDataUrl(bytes: Uint8Array): string | null {
  return isJpeg(bytes) ? PREFIX + b64e(bytes) : null;
}

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file could not be read as a photo")); };
    img.src = url;
  });
}

/** Shrinks a photo to a small JPEG under MAX_IMAGE_BYTES. Detail is traded for reach: this is for emergencies. */
export async function compressPhoto(file: Blob): Promise<string> {
  const img = await loadImage(file);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  for (const longEdge of [480, 400, 340, 300, 260, 220, 180]) {
    const scale = Math.min(1, longEdge / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const q of [0.6, 0.5, 0.4, 0.32, 0.25]) {
      const url = canvas.toDataURL("image/jpeg", q);
      if (url.startsWith(PREFIX) && dataUrlToBytes(url).length <= MAX_IMAGE_BYTES) return url;
    }
  }
  throw new Error("This photo is too detailed to send over the mesh. Try a simpler one.");
}
