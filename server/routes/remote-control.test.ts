import { describe, expect, it } from "vitest";

import { HELPER_FRAME_JPEG, HELPER_FRAME_VIDEO } from "../../shared/remote-control.ts";
import type { ControlHandle } from "../remote-support/remote-control-session.ts";
import { createRemoteControlRoutes, type OpenControlRequest } from "./remote-control.ts";
import type { RouteContext } from "./table.ts";

/** A socket the test drives by hand: writes land in an array, "data" is
 * emitted synchronously, so the whole route runs without timers. */
function fakeSocket() {
  const listeners = new Map<string, Array<(arg: never) => void>>();
  return {
    destroyed: false,
    writableLength: 0,
    written: [] as Buffer[],
    write(chunk: Buffer | string) {
      this.written.push(Buffer.from(chunk));
      return true;
    },
    end() { this.destroyed = true; },
    destroy() { this.destroyed = true; },
    on(event: string, cb: (arg: never) => void) {
      const list = listeners.get(event) ?? [];
      list.push(cb);
      listeners.set(event, list);
      return this;
    },
    emit(event: string, ...args: unknown[]) {
      for (const cb of listeners.get(event) ?? []) (cb as (...a: unknown[]) => void)(...args);
    },
    /** The unmasked server frames the route sent after the 101 header. */
    frames() {
      // Small test payloads only: two header bytes, then the payload.
      return this.written.slice(1).map((chunk) => ({ opcode: chunk[0]! & 0x0f, payload: chunk.subarray(2) }));
    },
  };
}

/** One masked client frame (the server decoder only accepts masked input). */
function clientFrame(opcode: number, payload: Buffer): Buffer {
  const mask = Buffer.from([0x11, 0x22, 0x33, 0x44]);
  const masked = Buffer.from(payload);
  for (let i = 0; i < masked.length; i++) masked[i] = masked[i]! ^ mask[i & 3]!;
  return Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | payload.length]), mask, masked]);
}

const SESSION = "a".repeat(12);
const PATH = `/api/bots/bot-1/remote-sessions/${SESSION}/control`;

function serve() {
  const socket = fakeSocket();
  let opened: OpenControlRequest | null = null;
  const helloCalls: string[][] = [];
  const codecCalls: string[] = [];
  const screenCalls: string[] = [];
  const handle: ControlHandle = {
    setControl() {},
    hello(caps) { helloCalls.push([...caps]); },
    input() {},
    releaseAll() {},
    codecOk(codec) { codecCalls.push(codec); },
    selectScreen(id) { screenCalls.push(id); return true; },
    close() {},
    viewerLeft() {},
    granted: false,
  };
  const handler = createRemoteControlRoutes({
    principalId: () => "p1",
    live: () => true,
    upgrade: () => ({ socket: socket as never, head: Buffer.alloc(0), release() {} }),
    openControl(input) {
      opened = input;
      return handle;
    },
  });
  const ctx = {
    req: {
      headers: {
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": `${"0".repeat(22)}==`,
      },
    },
    res: { detachSocket() {} },
    path: PATH,
    method: "GET",
    auth: {},
    json: () => undefined,
  } as unknown as RouteContext;
  void handler(ctx);
  return { socket, frame: () => opened!, helloCalls, codecCalls, screenCalls };
}

describe("remote control route frames", () => {
  it("sends a typed frame as the JPEG tag followed by the same bytes", () => {
    const { socket, frame } = serve();
    socket.emit("data", clientFrame(0x1, Buffer.from(JSON.stringify({ t: "hello", caps: ["typed"] }))));
    const jpeg = Buffer.from([0xff, 0xd8, 0x00, 0x7f, 0xd9]);
    frame().onFrame(new Uint8Array(jpeg));
    const binary = socket.frames().filter((f) => f.opcode === 0x2);
    expect(binary).toHaveLength(1);
    expect(Buffer.from(binary[0]!.payload)).toEqual(Buffer.concat([Buffer.from([HELPER_FRAME_JPEG]), jpeg]));
  });

  it("leaves the frame raw before the handshake agrees on typed", () => {
    const { socket, frame } = serve();
    const jpeg = Buffer.from([0xff, 0xd8, 0x00, 0x7f, 0xd9]);
    frame().onFrame(new Uint8Array(jpeg));
    const binary = socket.frames().filter((f) => f.opcode === 0x2);
    expect(binary).toHaveLength(1);
    expect(Buffer.from(binary[0]!.payload)).toEqual(jpeg);
  });

  it("asks upstream for the codec cap only when the viewer names it", () => {
    const { socket, helloCalls } = serve();
    socket.emit("data", clientFrame(0x1, Buffer.from(JSON.stringify({ t: "hello", caps: ["typed"] }))));
    expect(helloCalls).toEqual([["typed"]]);
    socket.emit("data", clientFrame(0x1, Buffer.from(JSON.stringify({ t: "hello", caps: ["typed", "codec"] }))));
    expect(helloCalls).toEqual([["typed"], ["typed", "codec"]]);
  });

  it("tags a video frame with V and forwards the offers as text", () => {
    const { socket, frame } = serve();
    socket.emit("data", clientFrame(0x1, Buffer.from(JSON.stringify({ t: "hello", caps: ["typed", "codec"] }))));
    // a recorded access unit: flags byte then a start code and an IDR NAL
    const au = Buffer.from([0x01, 0x00, 0x00, 0x00, 0x01, 0x65]);
    frame().onVideo(new Uint8Array(au));
    frame().onCodecOffer("h264");
    const binary = socket.frames().filter((f) => f.opcode === 0x2);
    expect(binary).toHaveLength(1);
    expect(Buffer.from(binary[0]!.payload)).toEqual(Buffer.concat([Buffer.from([HELPER_FRAME_VIDEO]), au]));
    const texts = socket.frames().filter((f) => f.opcode === 0x1).map((f) => JSON.parse(f.payload.toString()));
    expect(texts).toContainEqual({ t: "codec", c: "h264" });
  });

  it("relays a screen selection only once the handshake named the screens cap", () => {
    const { socket, screenCalls } = serve();
    const send = (message: unknown) =>
      socket.emit("data", clientFrame(0x1, Buffer.from(JSON.stringify(message))));
    send({ t: "screen", id: "DISPLAY2" }); // no hello yet: nothing agreed
    expect(screenCalls).toEqual([]);
    send({ t: "hello", caps: ["typed"] });
    send({ t: "screen", id: "DISPLAY2" }); // the viewer did not name the cap
    expect(screenCalls).toEqual([]);
    send({ t: "hello", caps: ["typed", "screens"] });
    send({ t: "screen", id: "DISPLAY2" });
    expect(screenCalls).toEqual(["DISPLAY2"]);
  });

  it("forwards the viewer's codec_ok answer to the session", () => {
    const { socket, codecCalls } = serve();
    socket.emit("data", clientFrame(0x1, Buffer.from(JSON.stringify({ t: "codec_ok", c: "h264" }))));
    expect(codecCalls).toEqual(["h264"]);
  });
});
it("passes the monitor list only to a viewer that requested screens", () => {
  const { socket, frame } = serve();
  const meta = { w: 960, h: 600, screen: "all", screens: [{ id: "A", name: "Left" }, { id: "B", name: "Right" }] };
  frame().onMeta(meta);
  socket.emit("data", clientFrame(1, Buffer.from(JSON.stringify({ t: "hello", caps: ["typed", "screens"] }))));
  frame().onMeta(meta);
  expect(socket.frames().map(f => JSON.parse(f.payload.toString())).filter(m => m.t === "meta"))
    .toEqual([{ t: "meta", w: 960, h: 600 }, { t: "meta", ...meta }]);
});
