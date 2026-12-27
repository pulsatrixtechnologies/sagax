// Protocol for live control of a Tailcat remote session (stage 2): the
// technician's mouse and keyboard travel to a small user-mode helper over the
// existing tailcat tunnel, and the helper streams the screen back. Everything
// here is pure: the browser, the server route and the helper all agree on
// these shapes, and nothing the person types ever becomes a command. Only
// these fixed events, with bounded integer fields, reach the helper.

/** Normalized coordinate space: the pointer is sent as integers 0..10000 of
 * the remote virtual screen, so the wire never carries the host's real
 * resolution and a resized window needs no renegotiation. */
export const NORM_MAX = 10000;

export type ControlEvent =
  | { t: "m"; x: number; y: number }
  | { t: "d"; b: 0 | 1 | 2 }
  | { t: "u"; b: 0 | 1 | 2 }
  | { t: "w"; d: number }
  | { t: "k"; k: number; d: 0 | 1 }
  | { t: "x"; s: string };

const BUTTON = new Set([0, 1, 2]);
/** A short run of characters typed at once (KEYEVENTF_UNICODE on Windows). */
const TEXT_MAX = 256;
const WHEEL_MAX = 50;
// oxlint-disable-next-line no-control-regex -- typed text keeps no control characters
const CONTROL = /[\u0000-\u001f\u007f]/g;

function int(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) ? value : null;
}

function clampNorm(value: number): number {
  if (value < 0) return 0;
  if (value > NORM_MAX) return NORM_MAX;
  return value;
}

/** Validate one event as it arrives from the browser. Returns a canonical
 * event or null; the server forwards only what this accepts. */
export function parseControlEvent(raw: unknown): ControlEvent | null {
  const obj = typeof raw === "string" ? safeJson(raw) : raw;
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const record = obj as Record<string, unknown>;
  switch (record.t) {
    case "m": {
      const x = int(record.x);
      const y = int(record.y);
      if (x === null || y === null) return null;
      return { t: "m", x: clampNorm(x), y: clampNorm(y) };
    }
    case "d":
    case "u": {
      const b = int(record.b);
      if (b === null || !BUTTON.has(b)) return null;
      return { t: record.t, b: b as 0 | 1 | 2 };
    }
    case "w": {
      const d = int(record.d);
      if (d === null) return null;
      return { t: "w", d: Math.max(-WHEEL_MAX, Math.min(WHEEL_MAX, d)) };
    }
    case "k": {
      const k = int(record.k);
      const d = int(record.d);
      if (k === null || k < 1 || k > 254 || (d !== 0 && d !== 1)) return null;
      return { t: "k", k, d: d as 0 | 1 };
    }
    case "x": {
      if (typeof record.s !== "string") return null;
      const s = record.s.replace(CONTROL, "").slice(0, TEXT_MAX);
      if (!s) return null;
      return { t: "x", s };
    }
    default:
      return null;
  }
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** The single line the helper reads from stdin for one event. Fixed shape,
 * only digits, a sign, and (for typed text) an escaped JSON string: the helper
 * parses fields, it never evals. */
export function encodeControlEvent(ev: ControlEvent): string {
  switch (ev.t) {
    case "m": return `m ${ev.x} ${ev.y}`;
    case "d": return `d ${ev.b}`;
    case "u": return `u ${ev.b}`;
    case "w": return `w ${ev.d}`;
    case "k": return `k ${ev.k} ${ev.d}`;
    case "x": return `x ${JSON.stringify(ev.s)}`;
  }
}

/** Collapse a burst of events before a flush: only the last pointer move
 * matters, and the order of clicks and keys is kept. Keeps latency down
 * without dropping a button or a keystroke. */
export function coalesceEvents(events: readonly ControlEvent[]): ControlEvent[] {
  const out: ControlEvent[] = [];
  let pendingMove: ControlEvent | null = null;
  for (const ev of events) {
    if (ev.t === "m") {
      pendingMove = ev;
      continue;
    }
    if (pendingMove) {
      out.push(pendingMove);
      pendingMove = null;
    }
    out.push(ev);
  }
  if (pendingMove) out.push(pendingMove);
  return out;
}

/** Frames the helper writes to stdout: a type byte, a 4-byte big-endian
 * length, then the payload. 'M' is a small JSON metadata object (the remote
 * screen size), 'F' is a JPEG frame, 'V' one video access unit. 'C' and 'A'
 * (clip chunk, audio chunk) exist only after the v4 hello was written
 * upstream, and 'V' and the codec offer lines only after that hello named
 * the "codec" cap: an older peer never sends them, so one seen early is a
 * protocol error. */
export const HELPER_FRAME_STOP = 0x53; // 'S', the person stopped assistance
export const HELPER_FRAME_META = 0x4d; // 'M'
export const HELPER_FRAME_JPEG = 0x46; // 'F'
export const HELPER_FRAME_VIDEO = 0x56; // 'V'
export const HELPER_FRAME_CLIP = 0x43; // 'C'
export const HELPER_FRAME_AUDIO = 0x41; // 'A'
export const HELPER_FRAME_MAX = 8 * 1024 * 1024;
/** Per-type caps: each new kind is small by design, and the clip chunk fits
 * the assistant's line limit. An oversize frame is refused for its own type
 * even when it is under the global cap. A video unit stays under 1 MiB: an
 * encoder that produces more is broken, and the reader never buffers it. */
export const CLIP_FRAME_MAX = 64 * 1024;
export const AUDIO_FRAME_MAX = 64 * 1024;
export const VIDEO_FRAME_MAX = 1024 * 1024;
/** A codec offer is a short JSON line in the frame stream ({@link HELPER_FRAME_VIDEO}
 * peers write it as {"c":"h264","t":"codec"} then a newline). The cap bounds
 * the buffer while its newline is still missing, the way the per-type caps
 * bound an incomplete frame. */
export const CODEC_LINE_MAX = 256;

export const SCREEN_ID_MAX = 128;
export const SCREEN_ID = new RegExp("^[!-~]{1," + SCREEN_ID_MAX + "}$");

export interface HelperMeta {
  screens?: { id: string; name: string }[];
  screen?: string;
  /** Remote virtual screen size in pixels, for the viewer's aspect ratio. */
  w: number;
  h: number;
}

export type HelperMessage =
  | { kind: "stop" }
  | { kind: "meta"; meta: HelperMeta }
  | { kind: "frame"; bytes: Uint8Array }
  /** A video frame, relayed unchanged: a flags byte (bit 0 key unit, bit 1
   * parameter-set band) then one Annex-B access unit. */
  | { kind: "video"; bytes: Uint8Array }
  /** One codec offer line the assistant wrote: it can encode this codec. */
  | { kind: "codec"; codec: string }
  | { kind: "clip"; bytes: Uint8Array }
  | { kind: "audio"; bytes: Uint8Array };

export interface HelperFrameDecoder {
  (chunk: Uint8Array): HelperMessage[] | { error: "oversize" | "protocol" };
  /** The upstream hello was written with these caps: 'C' and 'A' may now be
   * accepted, and a hello naming "codec" also unlocks the offer lines and
   * 'V' frames. */
  hello(caps: readonly string[]): void;
}

/** Incremental decoder of the helper's stdout byte stream. Returns the
 * messages complete so far, or an error code to tear the session down with
 * (the helper must never make the server buffer without bound). */
export function createHelperFrameDecoder(maxBytes = HELPER_FRAME_MAX): HelperFrameDecoder {
  let helloSeen = false;
  let codecSeen = false;
  let pending: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
  const decode = ((chunk: Uint8Array) => {
    pending = concat(pending, chunk);
    const out: HelperMessage[] = [];
    let offset = 0;
    while (offset < pending.length) {
      const type = pending[offset]!;
      if (type === CODEC_LINE_OPEN) {
        // A JSON offer line, not a frame: the whole line, braces included,
        // ends at its newline.
        if (!codecSeen) return { error: "protocol" };
        const nl = pending.indexOf(0x0a, offset + 1);
        if (nl < 0) {
          if (pending.length - offset > CODEC_LINE_MAX) return { error: "oversize" };
          break;
        }
        const offer = parseOffer(pending.subarray(offset, nl));
        if (!offer) return { error: "protocol" };
        out.push({ kind: "codec", codec: offer });
        offset = nl + 1;
        continue;
      }
      if (pending.length - offset < 5) break;
      if (type === HELPER_FRAME_STOP) {
        if (readUint32(pending, offset + 1) !== 0) return { error: "protocol" };
        out.push({ kind: "stop" });
        offset += 5;
        continue;
      }
      const gated = type === HELPER_FRAME_CLIP || type === HELPER_FRAME_AUDIO;
      const video = type === HELPER_FRAME_VIDEO;
      if ((gated && !helloSeen) || (video && !codecSeen)) return { error: "protocol" };
      if (type !== HELPER_FRAME_META && type !== HELPER_FRAME_JPEG && !gated && !video) return { error: "protocol" };
      const cap = type === HELPER_FRAME_CLIP ? Math.min(maxBytes, CLIP_FRAME_MAX)
        : type === HELPER_FRAME_AUDIO ? Math.min(maxBytes, AUDIO_FRAME_MAX)
        : type === HELPER_FRAME_VIDEO ? Math.min(maxBytes, VIDEO_FRAME_MAX) : maxBytes;
      const length = readUint32(pending, offset + 1);
      if (length > cap) return { error: "oversize" };
      if (pending.length - offset - 5 < length) break;
      const payload = pending.subarray(offset + 5, offset + 5 + length);
      offset += 5 + length;
      if (type === HELPER_FRAME_META) {
        const meta = parseMeta(payload);
        if (!meta) return { error: "protocol" };
        out.push({ kind: "meta", meta });
      } else if (type === HELPER_FRAME_CLIP) {
        out.push({ kind: "clip", bytes: payload.slice() });
      } else if (type === HELPER_FRAME_AUDIO) {
        out.push({ kind: "audio", bytes: payload.slice() });
      } else if (video) {
        // The flags byte plus a non-empty Annex-B unit; an empty unit would
        // poison every frame after it, so it is a protocol error.
        if (length < 2) return { error: "protocol" };
        out.push({ kind: "video", bytes: payload.slice() });
      } else {
        out.push({ kind: "frame", bytes: payload.slice() });
      }
    }
    pending = offset > 0 ? pending.subarray(offset).slice() : pending;
    return out;
  }) as HelperFrameDecoder;
  decode.hello = (caps) => { helloSeen = true; codecSeen = caps.includes("codec"); };
  return decode;
}

/** The first byte of a JSON line in the frame stream. */
const CODEC_LINE_OPEN = 0x7b; // '{'

/** One offer line, {"t":"codec","c":...} in any key order: only the codec
 * name is kept, and only this shape. */
function parseOffer(line: Uint8Array): string | null {
  try {
    const obj = JSON.parse(new TextDecoder().decode(line)) as unknown;
    if (!obj || typeof obj !== "object") return null;
    const record = obj as Record<string, unknown>;
    if (record.t !== "codec" || typeof record.c !== "string" || !record.c) return null;
    return record.c;
  } catch {
    return null;
  }
}

/** One binary message on the viewer's socket. */
export interface ViewerFrame {
  kind: "frame" | "clip" | "audio";
  bytes: Uint8Array;
}

/** The server's binary to the viewer is raw JPEG until the handshake, then a
 * leading type byte ('F' jpeg, 'C' clip, 'A' audio) so the one socket carries
 * the new kinds. An untyped socket never inspects the bytes; an unknown type
 * byte on a typed socket is dropped, never guessed. */
export function parseViewerBinary(bytes: Uint8Array, typed: boolean): ViewerFrame | null {
  if (!typed) return bytes.length ? { kind: "frame", bytes } : null;
  if (bytes.length < 1) return null;
  const rest = bytes.subarray(1);
  switch (bytes[0]) {
    case HELPER_FRAME_JPEG: return { kind: "frame", bytes: rest };
    case HELPER_FRAME_CLIP: return { kind: "clip", bytes: rest };
    case HELPER_FRAME_AUDIO: return { kind: "audio", bytes: rest };
    default: return null;
  }
}

function parseMeta(payload: Uint8Array): HelperMeta | null {
  try {
    const obj = JSON.parse(new TextDecoder().decode(payload)) as unknown;
    if (!obj || typeof obj !== "object") return null;
    const record = obj as Record<string, unknown>;
    const w = record.w;
    const h = record.h;
    if (typeof w !== "number" || typeof h !== "number" || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0 || w > 1_000_000 || h > 1_000_000) {
      return null;
    }
    const meta: HelperMeta = { w: Math.round(w), h: Math.round(h) };
    if (Array.isArray(record.screens)) {
      const seen = new Set(["all"]);
      meta.screens = [];
      for (const item of record.screens) {
        if (typeof item?.id !== "string" || !SCREEN_ID.test(item.id) || seen.has(item.id)) continue;
        seen.add(item.id);
        const name = typeof item.name === "string" ? item.name.trim().slice(0, SCREEN_ID_MAX) : "";
        meta.screens.push({ id: item.id, name: name || item.id });
      }
      meta.screen = typeof record.screen === "string" && seen.has(record.screen) ? record.screen : "all";
    }
    return meta;
  } catch {
    return null;
  }
}

function concat(a: Uint8Array<ArrayBufferLike>, b: Uint8Array<ArrayBufferLike>): Uint8Array<ArrayBufferLike> {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function readUint32(buf: Uint8Array, at: number): number {
  return (buf[at]! * 0x1000000) + (buf[at + 1]! << 16) + (buf[at + 2]! << 8) + buf[at + 3]!;
}
