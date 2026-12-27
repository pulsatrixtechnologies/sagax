import { describe, expect, it } from "vitest";

import {
  coalesceEvents,
  createHelperFrameDecoder,
  encodeControlEvent,
  HELPER_FRAME_AUDIO,
  HELPER_FRAME_CLIP,
  HELPER_FRAME_JPEG,
  HELPER_FRAME_META,
  HELPER_FRAME_VIDEO,
  NORM_MAX,
  parseControlEvent,
  parseViewerBinary,
  type ControlEvent,
} from "./remote-control.ts";

describe("parseControlEvent", () => {
  it("accepts a move and clamps it into the normalized range", () => {
    expect(parseControlEvent({ t: "m", x: 42, y: 99 })).toEqual({ t: "m", x: 42, y: 99 });
    expect(parseControlEvent({ t: "m", x: -5, y: NORM_MAX + 50 })).toEqual({ t: "m", x: 0, y: NORM_MAX });
  });

  it("accepts buttons 0..2 and refuses others", () => {
    expect(parseControlEvent({ t: "d", b: 0 })).toEqual({ t: "d", b: 0 });
    expect(parseControlEvent({ t: "u", b: 2 })).toEqual({ t: "u", b: 2 });
    expect(parseControlEvent({ t: "d", b: 3 })).toBeNull();
    expect(parseControlEvent({ t: "d", b: 1.5 })).toBeNull();
  });

  it("bounds the wheel and the key code", () => {
    expect(parseControlEvent({ t: "w", d: 999 })).toEqual({ t: "w", d: 50 });
    expect(parseControlEvent({ t: "k", k: 65, d: 1 })).toEqual({ t: "k", k: 65, d: 1 });
    expect(parseControlEvent({ t: "k", k: 0, d: 1 })).toBeNull();
    expect(parseControlEvent({ t: "k", k: 300, d: 1 })).toBeNull();
    expect(parseControlEvent({ t: "k", k: 65, d: 2 })).toBeNull();
  });

  it("strips control characters from typed text and refuses empty text", () => {
    expect(parseControlEvent({ t: "x", s: "allo\u0000" })).toEqual({ t: "x", s: "allo" });
    expect(parseControlEvent({ t: "x", s: "\u0007" })).toBeNull();
    expect(parseControlEvent({ t: "x", s: 5 })).toBeNull();
  });

  it("refuses unknown shapes and bad JSON", () => {
    expect(parseControlEvent({ t: "nope" })).toBeNull();
    expect(parseControlEvent("not json")).toBeNull();
    expect(parseControlEvent("{\"t\":\"m\",\"x\":1,\"y\":2}")).toEqual({ t: "m", x: 1, y: 2 });
  });
});

describe("encodeControlEvent", () => {
  it("writes one fixed line per event", () => {
    expect(encodeControlEvent({ t: "m", x: 1, y: 2 })).toBe("m 1 2");
    expect(encodeControlEvent({ t: "d", b: 0 })).toBe("d 0");
    expect(encodeControlEvent({ t: "w", d: -3 })).toBe("w -3");
    expect(encodeControlEvent({ t: "k", k: 65, d: 1 })).toBe("k 65 1");
    expect(encodeControlEvent({ t: "x", s: "a b\"c" })).toBe("x \"a b\\\"c\"");
  });
});

describe("coalesceEvents", () => {
  it("keeps only the last move but never drops a click or key", () => {
    const events: ControlEvent[] = [
      { t: "m", x: 1, y: 1 },
      { t: "m", x: 2, y: 2 },
      { t: "d", b: 0 },
      { t: "m", x: 3, y: 3 },
      { t: "m", x: 4, y: 4 },
      { t: "u", b: 0 },
      { t: "m", x: 5, y: 5 },
    ];
    expect(coalesceEvents(events)).toEqual([
      { t: "m", x: 2, y: 2 },
      { t: "d", b: 0 },
      { t: "m", x: 4, y: 4 },
      { t: "u", b: 0 },
      { t: "m", x: 5, y: 5 },
    ]);
  });
});

function frame(type: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + payload.length);
  out[0] = type;
  out[1] = (payload.length >>> 24) & 0xff;
  out[2] = (payload.length >>> 16) & 0xff;
  out[3] = (payload.length >>> 8) & 0xff;
  out[4] = payload.length & 0xff;
  out.set(payload, 5);
  return out;
}

describe("createHelperFrameDecoder", () => {
  it("decodes a meta frame and a jpeg frame, even split across chunks", () => {
    const decode = createHelperFrameDecoder();
    const meta = frame(HELPER_FRAME_META, new TextEncoder().encode(JSON.stringify({ w: 1920, h: 1080 })));
    const jpeg = frame(HELPER_FRAME_JPEG, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    const whole = new Uint8Array(meta.length + jpeg.length);
    whole.set(meta, 0);
    whole.set(jpeg, meta.length);
    // feed byte by byte
    const got: unknown[] = [];
    for (const byte of whole) {
      const result = decode(new Uint8Array([byte]));
      if (Array.isArray(result)) got.push(...result);
      else throw new Error("unexpected error");
    }
    expect(got).toEqual([
      { kind: "meta", meta: { w: 1920, h: 1080 } },
      { kind: "frame", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) },
    ]);
  });

  it("errors on an oversize length and on an unknown type byte", () => {
    expect(createHelperFrameDecoder(10)(frame(HELPER_FRAME_JPEG, new Uint8Array(20)))).toEqual({ error: "oversize" });
    expect(createHelperFrameDecoder()(new Uint8Array([0x5a, 0, 0, 0, 1, 0]))).toEqual({ error: "protocol" });
  });

  it("rejects a meta frame whose JSON is not a positive size", () => {
    const bad = frame(HELPER_FRAME_META, new TextEncoder().encode(JSON.stringify({ w: 0, h: 10 })));
    expect(createHelperFrameDecoder()(bad)).toEqual({ error: "protocol" });
  });
});

describe("createHelperFrameDecoder handshake", () => {
  it("refuses clip and audio frames before the hello and takes them after", () => {
    const text = new TextEncoder().encode("hi");
    // an error tears the session down, so the "after" half uses a fresh one
    expect(createHelperFrameDecoder()(frame(HELPER_FRAME_CLIP, text))).toEqual({ error: "protocol" });
    const decode = createHelperFrameDecoder();
    decode.hello(["typed"]);
    expect(decode(frame(HELPER_FRAME_CLIP, text))).toEqual([{ kind: "clip", bytes: text.slice() }]);
    expect(decode(frame(HELPER_FRAME_AUDIO, text))).toEqual([{ kind: "audio", bytes: text.slice() }]);
  });

  it("closes on a frame too big for its own type, even under the global cap", () => {
    const decode = createHelperFrameDecoder();
    decode.hello(["typed"]);
    // 70 KiB: under the 8 MiB global cap, over the 64 KiB cap of the clip type
    expect(decode(frame(HELPER_FRAME_CLIP, new Uint8Array(70 * 1024)))).toEqual({ error: "oversize" });
  });

  it("still refuses a byte no version knows", () => {
    const decode = createHelperFrameDecoder();
    decode.hello(["typed"]);
    expect(decode(new Uint8Array([0x5a, 0, 0, 0, 1, 0]))).toEqual({ error: "protocol" });
  });
});

// Recorded from the assistant's encoder contract: its golden access unit (a
// start code plus one IDR NAL), framed exactly as EncodeFrame('V', ...) and
// EncodeVideo(flags, ...) write it, with the offers' real byte order.
const IDR = [0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x00];
const videoFrame = (flags: number) => frame(HELPER_FRAME_VIDEO, new Uint8Array([flags, ...IDR]));
const offerLine = (codec: string) => new TextEncoder().encode(`{"c":"${codec}","t":"codec"}\n`);

describe("createHelperFrameDecoder video and offers", () => {
  it("takes the offer lines and V frames after a hello that named the codec cap", () => {
    const decode = createHelperFrameDecoder();
    decode.hello(["typed", "codec"]);
    expect(decode(offerLine("h264"))).toEqual([{ kind: "codec", codec: "h264" }]);
    expect(decode(offerLine("hevc"))).toEqual([{ kind: "codec", codec: "hevc" }]);
    // the key unit with its parameter sets, then a delta unit, unchanged
    expect(decode(videoFrame(0x03))).toEqual([{ kind: "video", bytes: new Uint8Array([0x03, ...IDR]) }]);
    expect(decode(videoFrame(0x01))).toEqual([{ kind: "video", bytes: new Uint8Array([0x01, ...IDR]) }]);
  });

  it("reassembles a split offer line and a split video frame", () => {
    const decode = createHelperFrameDecoder();
    decode.hello(["typed", "codec"]);
    const whole = new Uint8Array([...offerLine("h264"), ...videoFrame(0x03)]);
    const got: unknown[] = [];
    for (const byte of whole) {
      const result = decode(new Uint8Array([byte]));
      if (!Array.isArray(result)) throw new Error("unexpected error");
      got.push(...result);
    }
    expect(got).toEqual([
      { kind: "codec", codec: "h264" },
      { kind: "video", bytes: new Uint8Array([0x03, ...IDR]) },
    ]);
  });

  it("refuses offers and V frames when the hello did not name the codec cap", () => {
    expect(createHelperFrameDecoder()(offerLine("h264"))).toEqual({ error: "protocol" });
    const decode = createHelperFrameDecoder();
    decode.hello(["typed"]);
    expect(decode(videoFrame(0x01))).toEqual({ error: "protocol" });
  });

  it("closes on an oversize unit and on an empty one", () => {
    // an error tears the session down, so each case gets a fresh decoder
    const oversize = createHelperFrameDecoder();
    oversize.hello(["typed", "codec"]);
    // 1 MiB + 1: over the video cap even under the global cap
    expect(oversize(frame(HELPER_FRAME_VIDEO, new Uint8Array(1024 * 1024 + 1)))).toEqual({ error: "oversize" });
    const empty = createHelperFrameDecoder();
    empty.hello(["typed", "codec"]);
    // the flags byte with no access unit behind it
    expect(empty(frame(HELPER_FRAME_VIDEO, new Uint8Array([0x03])))).toEqual({ error: "protocol" });
  });

  it("bounds an offer line whose newline never comes", () => {
    const decode = createHelperFrameDecoder();
    decode.hello(["typed", "codec"]);
    expect(decode(new TextEncoder().encode(`{"c":"${"x".repeat(300)}","t":"codec"`))).toEqual({ error: "oversize" });
    // a short partial line is simply kept for the next chunk
    const fresh = createHelperFrameDecoder();
    fresh.hello(["typed", "codec"]);
    expect(fresh(new TextEncoder().encode('{"c":"h'))).toEqual([]);
    expect(fresh(new TextEncoder().encode('264","t":"codec"}\n'))).toEqual([{ kind: "codec", codec: "h264" }]);
  });
});

describe("parseViewerBinary", () => {
  it("reads raw JPEG until the handshake, whatever the first byte", () => {
    const jpeg = new Uint8Array([0x43, 0xd8, 0xff]);
    expect(parseViewerBinary(jpeg, false)).toEqual({ kind: "frame", bytes: jpeg });
  });

  it("dispatches on the type byte once the socket is typed", () => {
    const payload = new Uint8Array([1, 2, 3]);
    expect(parseViewerBinary(new Uint8Array([0x46, ...payload]), true)).toEqual({ kind: "frame", bytes: payload });
    expect(parseViewerBinary(new Uint8Array([0x43, ...payload]), true)).toEqual({ kind: "clip", bytes: payload });
    expect(parseViewerBinary(new Uint8Array([0x41, ...payload]), true)).toEqual({ kind: "audio", bytes: payload });
    expect(parseViewerBinary(new Uint8Array([0x5a, ...payload]), true)).toBeNull();
    expect(parseViewerBinary(new Uint8Array(0), true)).toBeNull();
  });
});

it("keeps the active display and the host list while rejecting unsafe and duplicate ids", () => {
  const screens = [{ id: "A", name: "Left" }, { id: "B", name: "Right" }];
  const meta = { w: 800, h: 600, screen: "B", screens };
  const bytes = new TextEncoder().encode(JSON.stringify({ ...meta, screens: [...screens, screens[1], { id: " " }] }));
  expect(createHelperFrameDecoder()(frame(HELPER_FRAME_META, bytes))).toEqual([{ kind: "meta", meta }]);
});
