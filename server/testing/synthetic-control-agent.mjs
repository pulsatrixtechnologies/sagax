// A stand-in for the remote computer at the far end of the tunnel, for the
// end-to-end control test (server/remote-support/remote-control-e2e.test.ts).
// It is a real process on real pipes, and it speaks exactly what the shipped
// assistant speaks (docs: shared/remote-control.ts and the agent's PROTOCOL):
// one event per line on stdin ("m x y", "d b", "u b", "w d", "k vk down",
// x "text"), and frames on stdout as a type byte, a 4-byte big-endian length
// and the payload ('M' screen size, 'F' one picture). The pictures are drawn
// here, not captured: a generated desktop whose marker follows the last
// pointer move, so the stream changes with the technician's input and no
// screen of any machine is ever read.
//
// It runs on macOS, Windows and Linux on the plain Node runtime: nothing here
// is operating-system specific.

import { deflateSync } from "node:zlib";

const WIDTH = Number(process.env.SYNTHETIC_AGENT_WIDTH ?? 640);
const HEIGHT = Number(process.env.SYNTHETIC_AGENT_HEIGHT ?? 400);
const FRAME_MS = Number(process.env.SYNTHETIC_AGENT_FRAME_MS ?? 100);

const out = process.stdout;
let sequence = 0;
const screens = [{ id: "left", name: "Left" }, { id: "right", name: "Right" }];
let screen = "left";
function announce() {
  frame(0x4d, Buffer.from(JSON.stringify({ w: WIDTH, h: HEIGHT, screens, screen })));
}
/** Where the marker sits, in pixels: the pointer's last move, normalized. */
let markerX = Math.round(WIDTH / 2);
let markerY = Math.round(HEIGHT / 2);

function frame(type, payload) {
  const header = Buffer.alloc(5);
  header[0] = type;
  header.writeUInt32BE(payload.length, 1);
  out.write(Buffer.concat([header, payload]));
}

// --- a generated picture: a flat desktop, a grid and one marker ----------
const CRC_TABLE = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(kind, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(kind, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}
/** One PNG of the generated desktop: the marker at (x, y) and a band that
 * moves with it, so no two frames of a moving pointer are alike. */
function picture(x, y) {
  const raw = Buffer.alloc(HEIGHT * (1 + WIDTH * 3));
  let at = 0;
  for (let row = 0; row < HEIGHT; row++) {
    raw[at++] = 0; // filter: none
    for (let col = 0; col < WIDTH; col++) {
      const near = Math.abs(col - x) <= 12 && Math.abs(row - y) <= 12;
      const band = ((row + col + sequence) % 64) < 32;
      const base = near ? [250, 211, 100] : band ? [38, 42, 48] : [54, 60, 68];
      raw[at++] = screen === "right" ? 120 : base[0];
      raw[at++] = base[1];
      raw[at++] = base[2];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // color type: truecolor
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("tEXt", Buffer.from("Screen\0" + screen)),
    chunk("IDAT", deflateSync(raw, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function sendPicture() {
  frame(0x46, picture(markerX, markerY)); // 'F'
}

function apply(line) {
  const space = line.indexOf(" ");
  const op = space < 0 ? line : line.slice(0, space);
  const rest = space < 0 ? "" : line.slice(space + 1);
  const parts = rest.split(" ");
  if (op === "d") console.error("click", screen, markerX, markerY);
  if (op === "m") {
    markerX = Math.round((Number(parts[0]) / 10000) * WIDTH);
    markerY = Math.round((Number(parts[1]) / 10000) * HEIGHT);
  }
  // d, u, w, k and x are applied by the real agent on the real desktop; here
  // they are acknowledged by the next picture, which keeps moving.
  return op;
}

// The first line is the program the server delivered (base64 for the shipped
// assistant); a stand-in has no program to run, so it is skipped like any
// other line it does not know.
let buffered = "";
let started = false;
process.stdin.on("data", (chunk) => {
  buffered += chunk.toString("utf8");
  let end;
  while ((end = buffered.indexOf("\n")) >= 0) {
    const line = buffered.slice(0, end).trim();
    buffered = buffered.slice(end + 1);
    if (!line) continue;
    if (!started) { started = true; continue; } // the delivered program
    if (line.startsWith("{")) {
      const message = JSON.parse(line);
      if (message.t === "hello" && message.caps.includes("screens")) announce();
      if (message.t === "screen" && (message.id === "all" || screens.some(s => s.id === message.id))) {
        screen = message.id;
        announce();
        sendPicture();
      }
    }
    if (/^[mduwkx] /.test(line)) apply(line);
  }
});
process.stdin.on("end", () => process.exit(0));

frame(0x4d, Buffer.from(JSON.stringify({ w: WIDTH, h: HEIGHT }), "utf8")); // 'M'
sendPicture();
const timer = setInterval(() => { sequence++; sendPicture(); }, FRAME_MS);
timer.unref?.();