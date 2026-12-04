import { createHash } from "node:crypto";
import { LOCAL_CHAT_JSON_BYTES, LOCAL_MODEL_JSON_BYTES } from "../../electron/local-models.mjs";
import type { TurnImageInput } from "../contracts.ts";
import { CHAT_IMAGE_BUDGET } from "../drivers/chat-images.ts";
import { object } from "../drivers/openai-chat-protocol.ts";
import { fitImageForModel, ModelImageRefused } from "../models/model-image.ts";
import { personWord, type PersonLanguage } from "../people/person-words.ts";

/** Read the driver's encoded photo allowance plus the conversation, then fit
 * the photos before the operation enters the desktop's queue. */
export const DESKTOP_CHAT_INPUT_BYTES = CHAT_IMAGE_BUDGET + LOCAL_CHAT_JSON_BYTES;
const TOO_LARGE = "chat.error.localModelTooLarge";
/** The English line (the catalogs' source); a person reads it in their language. */
export const DESKTOP_MODEL_TOO_LARGE = personWord("en", TOO_LARGE);
// A fitted photo consumes at most 1 MB of base64 on the desktop link.
const PHOTO_BYTES = 750_000;
/** Every turn of a conversation sends its earlier photos again: each one is
 * fitted once, then read back by its fingerprint. Bounded by the base64 it
 * holds (about 48 fitted photos). */
const FITTED_CACHE_CHARS = 48_000_000;
const fitted = new Map<string, { mime: Mime; data: string }>();
let fittedChars = 0;

function fittedPhoto(key: string): { mime: Mime; data: string } | undefined {
  const hit = fitted.get(key);
  if (!hit) return undefined;
  // least recently used first out
  fitted.delete(key);
  fitted.set(key, hit);
  return hit;
}

function keepFitted(key: string, value: { mime: Mime; data: string }): void {
  if (value.data.length > FITTED_CACHE_CHARS) return;
  fitted.set(key, value);
  fittedChars += value.data.length;
  for (const [old, row] of fitted) {
    if (fittedChars <= FITTED_CACHE_CHARS) break;
    fitted.delete(old);
    fittedChars -= row.data.length;
  }
}

/** For tests: how many fitted photos the cache holds. */
export function fittedPhotoCount(): number {
  return fitted.size;
}
type Mime = TurnImageInput["mime"];
type InlinePhoto = { mime: Mime; data: string; replace: (mime: Mime, data: string) => void };
type ChatBody = { json: string } | { status: number; error: string };

function photoMime(value: unknown): value is Mime {
  return value === "image/png" || value === "image/jpeg" || value === "image/gif" || value === "image/webp";
}

function inlinePhoto(part: Record<string, unknown>): InlinePhoto | undefined {
  if (part.type === "image_url") {
    const image = object(part.image_url);
    const url = image?.url;
    if (!image || typeof url !== "string") return;
    const header = /^data:(image\/[a-z]+);base64,/i.exec(url);
    const mime = header?.[1]?.toLowerCase();
    if (!header || !photoMime(mime)) return;
    return { mime, data: url.slice(header[0].length), replace(type, data) { image.url = `data:${type};base64,${data}`; } };
  }
  if (part.type === "image") {
    const source = object(part.source);
    if (!source || source.type !== "base64" || !photoMime(source.media_type) || typeof source.data !== "string") return;
    return { mime: source.media_type, data: source.data, replace(type, data) { source.media_type = type; source.data = data; } };
  }
}

function* inlinePhotos(content: unknown, allowToolResults = true): Generator<InlinePhoto> {
  if (!Array.isArray(content)) return;
  for (const entry of content) {
    const part = object(entry);
    if (!part) continue;
    if (allowToolResults && part.type === "tool_result") yield* inlinePhotos(part.content, false);
    else {
      const photo = inlinePhoto(part);
      if (photo) yield photo;
    }
  }
}

/** Keep the person's current photo and the original provider envelope. An old
 * 1 MB conversation always fits. A published window gets eight UTF-8 bytes
 * per token for text and JSON overhead; an unknown window uses the wire cap. */
export async function fitDesktopChatBody(raw: Buffer, contextWindow: (model: string) => number | undefined, language: PersonLanguage = "en", parsed?: Record<string, unknown>): Promise<ChatBody> {
  const original = raw.toString("utf8");
  if (raw.length <= LOCAL_MODEL_JSON_BYTES) return { json: original };
  // `parsed`: the body the proxy already read, so a large one is parsed once.
  let request = parsed;
  if (!request) try { request = object(JSON.parse(original)); } catch { /* The client gets a malformed-JSON response below. */ }
  if (!request) return { status: 400, error: personWord(language, "localModels.proxy.notJson") };
  const photos = Array.isArray(request.messages)
    ? request.messages.flatMap((message: unknown) => [...inlinePhotos(object(message)?.content)]) : [];
  const encoded = photos.reduce((sum, photo) => sum + photo.data.length, 0);
  const window = typeof request.model === "string" ? contextWindow(request.model) : undefined;
  const textLimit = window ? Math.min(LOCAL_CHAT_JSON_BYTES, Math.max(LOCAL_MODEL_JSON_BYTES, window * 8)) : LOCAL_CHAT_JSON_BYTES;
  const tooLarge = { status: 413, error: personWord(language, TOO_LARGE) };
  if (encoded > CHAT_IMAGE_BUDGET || raw.length - encoded > textLimit) return tooLarge;
  let changed = false;
  for (const photo of photos) {
    if (photo.data.length <= LOCAL_MODEL_JSON_BYTES) continue;
    const key = createHash("sha256").update(photo.mime).update("\n").update(photo.data).digest("hex");
    const known = fittedPhoto(key);
    if (known) {
      photo.replace(known.mime, known.data);
      changed = true;
      continue;
    }
    try {
      const small = await fitImageForModel(Buffer.from(photo.data, "base64"), photo.mime, undefined, PHOTO_BYTES);
      if (!small || small.bytes.length > PHOTO_BYTES) return tooLarge;
      const data = small.bytes.toString("base64");
      keepFitted(key, { mime: small.mime, data });
      photo.replace(small.mime, data);
      changed = true;
    } catch (error) {
      if (error instanceof ModelImageRefused) return { status: 422, error: error.message };
      throw error;
    }
  }
  const json = changed ? JSON.stringify(request) : original;
  return Buffer.byteLength(json) <= LOCAL_CHAT_JSON_BYTES ? { json } : tooLarge;
}
