import { IMAGE_MAX_BYTES } from "../attachments/attachments.ts";

export interface DecodedGeneratedImage {
  bytes: Buffer;
  mime: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
}

function sniffRaster(bytes: Buffer): DecodedGeneratedImage["mime"] | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  const head = bytes.subarray(0, 6).toString("ascii");
  if (head === "GIF87a" || head === "GIF89a") return "image/gif";
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

/** Decode an untrusted provider image without trusting its claimed MIME.
 * Codex normally sends raw base64, but accepting a raster data URL makes the
 * boundary resilient to app-server shape changes without widening formats.
 * maxBytes defaults to the shared image cap; a caller with a smaller stored
 * limit (the bot avatar) passes its own. */
export function decodeGeneratedImage(input: string, maxBytes = IMAGE_MAX_BYTES): DecodedGeneratedImage {
  const trimmed = input.trim();
  const comma = trimmed.startsWith("data:") ? trimmed.indexOf(",") : -1;
  const encoded = comma >= 0 ? trimmed.slice(comma + 1) : trimmed;
  if (!encoded || encoded.length > Math.ceil(maxBytes / 3) * 4 + 8 || !/^[A-Za-z0-9+/\s]*={0,2}$/.test(encoded)) {
    throw new Error("generated image payload is invalid or too large");
  }
  const compact = encoded.replace(/\s/g, "");
  const bytes = Buffer.from(compact, "base64");
  return checkedRaster(bytes, maxBytes);
}

function checkedRaster(bytes: Buffer, maxBytes: number): DecodedGeneratedImage {
  if (bytes.length === 0 || bytes.length > maxBytes) {
    throw new Error(`generated image exceeds ${maxBytes} bytes`);
  }
  const mime = sniffRaster(bytes);
  if (!mime) throw new Error("generated image is not a supported raster format");
  return { bytes, mime };
}

/** The image MIME comes from the raster bytes, even for binary HTTP responses. */
export function generatedRaster(bytes: Buffer, maxBytes: number) {
  const image = checkedRaster(bytes, maxBytes);
  if (image.mime === "image/gif") throw new Error("unsupported image format");
  return { bytes, mime: image.mime };
}

export function isBinaryImageResponse(response: Response): boolean {
  return /^(?:image\/|application\/octet-stream(?:$|[;\s]))/i.test(response.headers.get("content-type") ?? "");
}

/** Bound both JSON and binary image responses before materializing their contents. */
export async function readGeneratedImageBody(response: Response, cap: number, tooLarge: () => Error, unreadable: () => Error): Promise<Buffer> {
  if (Number(response.headers.get("content-length")) > cap) {
    await response.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read().catch(() => { throw unreadable(); });
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > cap) {
        await reader.cancel().catch(() => {});
        throw tooLarge();
      }
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks, size);
  } finally { reader.releaseLock(); }
}
