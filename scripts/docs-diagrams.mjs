#!/usr/bin/env node
// The animated drawings of the docs (docs/media/*.svg). Each drawing is one
// self-contained SVG, animated with CSS only (no script, no SMIL) on one 12 s
// loop, so GitHub renders it inside an <img>. Every drawing is written twice,
// <name>.svg (dark) and <name>-light.svg, in the colors of the app's own
// skins (src/styles.css, "pulsatrix" and "pulsatrix-light"), and a page shows
// the pair through <picture>, like the README captures.
//
// A moving element starts hidden, so the drawing reads the same when the
// animation does not play (prefers-reduced-motion, a static renderer).
//
//   node scripts/docs-diagrams.mjs           # rewrite docs/media
//   node scripts/docs-diagrams.mjs --check   # exit 1 if a file is stale
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = "docs/media";
const LOOP = "12s";
const SANS = "-apple-system, 'SF Pro Text', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

/** Skin tokens of src/styles.css: app, panel, raised, hairline, ink, and the identity colors. */
const THEMES = {
  dark: {
    bg: "#0e0e0e", panel: "#161616", card: "#1f1f1f", group: "#1a1a1a", line: "#353535", arrow: "#6b6b6b",
    ink: "#f5f5f5", muted: "#a8a8a8", dot: "#f5f5f5",
    blue: "#377fe6", green: "#009957", orange: "#e78531", purple: "#8d69ce", red: "#d94b52", teal: "#01a492", grey: "#6b6b6b",
  },
  light: {
    bg: "#eef2f8", panel: "#f6f8fb", card: "#ffffff", group: "#eef2f8", line: "#b8c3d9", arrow: "#7d8aa3",
    ink: "#1c1c1c", muted: "#5d6067", dot: "#1c1c1c",
    blue: "#1b6adc", green: "#007f48", orange: "#aa5914", purple: "#8057c8", red: "#d22c35", teal: "#017c6f", grey: "#7d8aa3",
  },
};

const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const num = (value) => String(Math.round(value * 100) / 100);

class Drawing {
  constructor(width, height, colors, title) {
    Object.assign(this, { width, height, c: colors, title, css: [], under: [], shapes: [], over: [], serial: 0 });
  }

  /** A dashed or plain container with its name in the top left corner. */
  group(x, y, w, h, title, caption) {
    const { c } = this;
    this.under.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="20" fill="${c.group}" stroke="${c.line}" stroke-width="2"/>`);
    this.under.push(`<text x="${x + 20}" y="${y + 28}" font-size="15" font-weight="700" fill="${c.ink}">${esc(title)}</text>`);
    if (caption) this.under.push(`<text x="${x + 20}" y="${y + 45}" font-size="11" fill="${c.muted}">${esc(caption)}</text>`);
  }

  /** A node: a rounded card, a color bar, a title and grey caption lines. */
  box(x, y, w, h, title, { cap = [], bar, mono = false, center = false, size = 15, weight = 600 } = {}) {
    const { c } = this;
    const lines = [cap].flat();
    const block = size + 1 + lines.length * 15;
    const top = y + (h - block) / 2;
    const tx = center ? x + w / 2 : x + (bar ? 24 : 18);
    const anchor = center ? ` text-anchor="middle"` : "";
    const out = [`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${c.card}" stroke="${c.line}" stroke-width="1"/>`];
    if (bar) out.push(`<rect x="${x}" y="${y}" width="8" height="${h}" rx="4" fill="${c[bar]}"/>`);
    out.push(`<text x="${num(tx)}" y="${num(top + size - 2)}" font-size="${size}" font-weight="${weight}"${mono ? ` font-family="${MONO}"` : ""}${anchor} fill="${c.ink}">${esc(title)}</text>`);
    lines.forEach((line, index) => {
      out.push(`<text x="${num(tx)}" y="${num(top + size + 13 + index * 15)}" font-size="11"${anchor} fill="${c.muted}">${esc(line)}</text>`);
    });
    this.shapes.push(out.join(""));
  }

  /** A line through points, with an arrow head at its end (and its start with `both`). */
  edge(points, { dash = false, head = true } = {}) {
    const { c } = this;
    const d = points.map(([x, y], index) => `${index ? "L" : "M"}${num(x)} ${num(y)}`).join(" ");
    this.under.push(`<path d="${d}" stroke="${c.arrow}" stroke-width="2" fill="none" stroke-linejoin="round"${dash ? ` stroke-dasharray="5 5"` : ""}/>`);
    if (head) {
      const [x1, y1] = points[points.length - 2];
      const [x2, y2] = points[points.length - 1];
      const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
      this.under.push(`<path d="M0 0 L-10 -5 L-10 5 Z" fill="${c.arrow}" transform="translate(${num(x2)} ${num(y2)}) rotate(${num(angle)})"/>`);
    }
  }

  /** A grey label; `bg` paints the panel behind it where it crosses a line. */
  label(x, y, text, { anchor = "start", mono = false, bg = false, ink = false, size = 11 } = {}) {
    const { c } = this;
    const target = bg ? this.shapes : this.under;
    if (bg) {
      const w = text.length * size * (mono ? 0.62 : 0.56) + 12;
      const left = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w + 6 : x - 6;
      target.push(`<rect x="${num(left)}" y="${num(y - size)}" width="${num(w)}" height="${size + 5}" rx="4" fill="${c.panel}"/>`);
    }
    target.push(`<text x="${x}" y="${y}" font-size="${size}"${mono ? ` font-family="${MONO}"` : ""}${anchor === "start" ? "" : ` text-anchor="${anchor}"`} fill="${ink ? c.ink : c.muted}">${esc(text)}</text>`);
  }

  /** A dot that follows the points between t0 and t1 (percent of the loop), hidden the rest of the time. */
  dot(points, t0, t1, color = "dot", radius = 6) {
    const name = `d${this.serial++}`;
    const lengths = points.slice(1).map(([x, y], index) => Math.hypot(x - points[index][0], y - points[index][1]));
    const total = lengths.reduce((sum, length) => sum + length, 0);
    const [x0, y0] = points[0];
    const at = (index) => `translate(${num(points[index][0] - x0)}px,${num(points[index][1] - y0)}px)`;
    const frames = [];
    if (t0 > 0) frames.push(`0%,${num(t0 - 0.01)}%{opacity:0;transform:${at(0)}}`);
    frames.push(`${num(t0)}%{opacity:1;transform:${at(0)}}`);
    let walked = 0;
    lengths.forEach((length, index) => {
      walked += length;
      frames.push(`${num(t0 + ((t1 - t0) * walked) / total)}%{opacity:1;transform:${at(index + 1)}}`);
    });
    const last = points.length - 1;
    frames.push(`${num(Math.min(t1 + 0.8, 100))}%${t1 + 0.8 < 100 ? ",100%" : ""}{opacity:0;transform:${at(last)}}`);
    this.css.push(`@keyframes ${name}{${frames.join("")}}`, `.${name}{animation:${name} ${LOOP} infinite linear}`);
    this.over.push(`<circle class="${name}" cx="${num(x0)}" cy="${num(y0)}" r="${radius}" fill="${this.c[color]}" opacity="0"/>`);
  }

  /** Dots that follow one path after another; returns the time the last one arrives. */
  run(steps, start, each = 6, gap = 1) {
    let t = start;
    for (const [points, color, span = each] of steps) {
      this.dot(points, t, t + span, color);
      t += span + gap;
    }
    return t;
  }

  /** A colored outline that lights up around a node between t0 and t1. */
  glow(x, y, w, h, t0, t1, color = "blue", rx = 14) {
    const name = `g${this.serial++}`;
    const end = Math.min(t1 + 3, 100);
    this.css.push(
      `@keyframes ${name}{0%,${num(t0)}%{opacity:0}${num(t0 + 2)}%,${num(t1)}%{opacity:1}${num(end)}%${end < 100 ? ",100%" : ""}{opacity:0}}`,
      `.${name}{animation:${name} ${LOOP} infinite}`,
    );
    this.over.push(`<rect class="${name}" x="${x - 2}" y="${y - 2}" width="${w + 4}" height="${h + 4}" rx="${rx + 2}" fill="none" stroke="${this.c[color]}" stroke-width="3" opacity="0"/>`);
  }

  render() {
    const { width, height, c } = this;
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(this.title).replace(/"/g, "&quot;")}" font-family="${SANS}">`,
      `<!-- Generated by scripts/docs-diagrams.mjs. Edit that file, then run it. -->`,
      `<style>`,
      ...this.css,
      `@media (prefers-reduced-motion: reduce){*{animation:none!important}}`,
      `</style>`,
      `<rect width="${width}" height="${height}" rx="28" fill="${c.bg}"/>`,
      `<rect x="20" y="20" width="${width - 40}" height="${height - 40}" rx="26" fill="${c.panel}" stroke="${c.line}" stroke-width="2"/>`,
      ...this.under,
      ...this.shapes,
      ...this.over,
      `</svg>`,
      ``,
    ].join("\n");
  }
}

/** docs/overview.md, "How it works". */
function howItWorks(c) {
  const d = new Drawing(960, 440, c, "How a message becomes a turn in Sagax");
  const message = [[230, 208], [400, 208]];
  const reply = [[400, 236], [230, 236]];
  const routine = [[230, 86], [400, 168]];
  const turn = [[580, 200], [670, 200]];
  const tools = [[792, 168], [792, 114]];
  const ask = [[792, 232], [792, 360], [580, 360]];
  const answer = [[400, 360], [140, 360], [140, 250]];
  d.edge(message); d.edge(reply); d.edge(routine); d.edge(turn); d.edge(tools);
  d.edge(ask, { dash: true }); d.edge(answer, { dash: true });
  d.label(315, 200, "message", { anchor: "middle" });
  d.label(315, 256, "working line and reply", { anchor: "middle" });
  d.label(330, 112, "start a turn");
  d.label(625, 192, "turn", { anchor: "middle" });
  d.label(804, 146, "tools");
  d.label(686, 380, "action above the approval level", { anchor: "middle" });
  d.label(270, 380, "Deny · Always allow · Allow once", { anchor: "middle" });
  d.box(50, 56, 180, 60, "Routines", { cap: "schedule · event", bar: "teal" });
  d.box(50, 190, 180, 60, "You", { bar: "green" });
  d.box(400, 150, 180, 100, "Sagax server", { center: true, size: 18, weight: 700 });
  d.box(670, 168, 245, 64, "Agent engine", { cap: "vendor agent or model", bar: "blue" });
  d.box(670, 50, 245, 64, "Bot's computer", { cap: "commands · files · web · connectors", bar: "purple" });
  d.box(400, 330, 180, 60, "Approval card", { bar: "orange" });
  // you write, the engine works, an action waits on its card, you answer, the reply comes back
  d.run([[message], [turn, "blue", 4], [tools, "purple", 4]], 1, 6, 1);
  d.dot(ask, 19, 30, "orange");
  d.glow(400, 330, 180, 60, 30, 43, "orange");
  d.dot(answer, 43, 55, "orange");
  d.dot(tools, 57, 61, "purple");
  d.dot(reply, 63, 70);
  // a routine starts a turn the same way
  d.run([[routine, "teal", 7], [turn, "blue", 4], [tools, "purple", 4], [reply, "dot", 6]], 75, 6, 1);
  return d;
}

/** docs/computer-use-integration.md, "TL;DR architecture". */
function computerUse(c) {
  const d = new Drawing(960, 500, c, "Computer use and browser use inside the Electron main process");
  const spawns = [[360, 122], [680, 122]];
  const socket = [[560, 343], [800, 343], [800, 160]];
  const remote = [[560, 405], [680, 405]];
  d.group(40, 40, 560, 420, "Electron main process");
  d.under.push(`<rect x="60" y="260" width="520" height="184" rx="16" fill="${c.panel}" stroke="${c.line}" stroke-width="1"/>`);
  d.label(78, 286, "server/ harness", { ink: true, mono: true, size: 13 });
  d.label(78, 303, "drivers spawn agent CLIs with --mcp-config");
  d.edge(spawns); d.edge(socket); d.edge(remote);
  d.label(640, 114, "spawns", { anchor: "middle", bg: true });
  d.label(812, 250, "unix socket (private)");
  d.label(612, 362, "forwards MCP tool calls to driver socket");
  d.box(60, 92, 300, 60, "CUA host", { cap: "platform permission boundary", bar: "blue" });
  d.box(60, 168, 520, 76, "WebContentsView pool", {
    cap: ["embedded browser, persist: partitions per bot", "driven via webContents.debugger (CDP), zero-install browser use"], bar: "teal",
  });
  d.box(80, 318, 480, 50, "local-computer-proxy.ts", { mono: true, size: 13, bar: "purple" });
  d.box(80, 380, 480, 50, "computer-proxy.ts", { mono: true, size: 13, cap: "existing", bar: "orange" });
  d.box(680, 84, 240, 76, "cua-driver", { mono: true, cap: ["bundled on macOS", "and packaged Ubuntu x64"], bar: "blue" });
  d.box(680, 380, 240, 50, "Boat computer", { cap: "remote/cloud", bar: "orange" });
  d.dot(spawns, 2, 11, "blue");
  d.glow(680, 84, 240, 76, 11, 60, "blue");
  d.dot(socket, 18, 30, "purple");
  d.dot(socket, 36, 48, "purple");
  d.glow(60, 168, 520, 76, 60, 74, "teal");
  d.dot(remote, 80, 88, "orange");
  d.glow(680, 380, 240, 50, 88, 95, "orange");
  return d;
}

/** docs/ios-companion.md, "Runtime architecture". */
function iosCompanion(c) {
  const d = new Drawing(960, 520, c, "From the iPhone to the Sagax harness through the companion sidecar");
  const lan = [[140, 128], [140, 392]];
  const hosted = [[400, 128], [400, 176]];
  const tunnel = [[400, 232], [400, 274]];
  const pipe = [[400, 330], [400, 392]];
  const loopback = [[500, 434], [620, 434]];
  const channel = [[765, 392], [765, 300]];
  const store = [[765, 236], [765, 160]];
  for (const path of [lan, hosted, tunnel, pipe, loopback, channel, store]) d.edge(path);
  d.label(152, 252, "trusted LAN/Tailscale");
  d.label(152, 268, "sidecar :8810");
  d.label(412, 157, "optional hosted HTTPS");
  d.label(412, 366, "exact per-launch socket/pipe");
  d.label(560, 426, "loopback only", { anchor: "middle" });
  d.label(777, 342, "private Electron");
  d.label(777, 357, "utility-process channel");
  d.box(60, 50, 440, 78, "iPhone", { cap: ["pairing trust in Keychain", "credential plaintext only while editing"], bar: "green" });
  d.box(300, 176, 200, 56, "Cloudflare Tunnel", { cap: "outbound connector", bar: "orange" });
  d.box(300, 274, 200, 56, "Guardian gateway", { cap: "127.0.0.1:8812", bar: "orange" });
  d.box(60, 392, 440, 84, "Companion sidecar", {
    cap: ["pairing auth, default-deny allowlist, response/SSE scrubbing,", "authenticated endpoint refresh; credential ciphertext only"], bar: "blue",
  });
  d.box(620, 392, 290, 84, "Sagax harness :8799", { cap: ["HTTP API + event stream", "agent processes and approvals"], bar: "purple" });
  d.box(620, 236, 290, 64, "Desktop credential store", { cap: "OS-encrypted", bar: "teal" });
  d.box(620, 96, 290, 64, "SQLite message store", { cap: "+ local configuration", bar: "teal" });
  // the trusted network path, then the hosted path; both end at the same sidecar
  d.dot(lan, 1, 13, "green");
  d.glow(60, 392, 440, 84, 13, 19, "blue");
  let t = d.run([[loopback, "blue", 5], [channel, "purple", 5], [store, "teal", 5]], 19, 5, 1);
  t = d.run([[hosted, "green", 4], [tunnel, "orange", 4], [pipe, "orange", 5]], t + 8, 4, 1);
  d.glow(60, 392, 440, 84, t - 1, t + 5, "blue");
  d.run([[loopback, "blue", 5], [channel, "purple", 5], [store, "teal", 5]], t + 5, 5, 1);
  return d;
}

/** docs/desktop-companion.md, "Runtime shape". */
function desktopCompanion(c) {
  const d = new Drawing(960, 290, c, "A desktop client reaches the host harness through the relay and the host companion");
  const xs = [50, 280, 510, 740];
  const hops = xs.slice(1).map((x, index) => [[xs[index] + 180, 110], [x, 110]]);
  hops.forEach((hop) => d.edge(hop));
  const notes = [
    ["same-origin HTTP/SSE,", "no bearer"],
    ["bearer injection over verified", "managed HTTPS or Tailscale/WireGuard"],
    ["authentication + route allowlist", "+ response scrubbing"],
  ];
  notes.forEach((lines, index) => {
    const x = xs[index] + 205;
    d.under.push(`<path d="M${x} 118 V196" stroke="${c.line}" stroke-width="1.5" stroke-dasharray="3 4" fill="none"/>`);
    lines.forEach((line, row) => d.label(x, 216 + row * 15, line, { anchor: "middle" }));
  });
  d.box(xs[0], 70, 180, 80, "desktop renderer", { bar: "green" });
  d.box(xs[1], 70, 180, 80, "Electron relay", { cap: ["127.0.0.1:8798", "fallbacks: 18798, 28798"], bar: "blue" });
  d.box(xs[2], 70, 180, 80, "host companion", { cap: ":8810", bar: "orange" });
  d.box(xs[3], 70, 180, 80, "host harness", { cap: "127.0.0.1:8799", bar: "purple" });
  // a request leaves without a bearer, the relay adds it, the companion checks it
  for (const start of [2, 52]) {
    d.dot(hops[0], start, start + 8, "dot");
    d.glow(xs[1], 70, 180, 80, start + 8, start + 13, "blue");
    d.dot(hops[1], start + 13, start + 21, "blue");
    d.glow(xs[2], 70, 180, 80, start + 21, start + 28, "orange");
    d.dot(hops[2], start + 28, start + 36, "blue");
    d.glow(xs[3], 70, 180, 80, start + 36, start + 42, "purple");
  }
  return d;
}

/** docs/runtime-contract.md, "Lifecycle". */
function runtimeLifecycle(c) {
  const d = new Drawing(960, 440, c, "The states of an assignment, from queued to settled");
  const admit = [[190, 230], [290, 230]];
  const out = [[340, 205], [225, 125]];
  const settled = [[300, 100], [470, 100]];
  const back = [[545, 125], [420, 205]];
  const ask = [[340, 255], [340, 340]];
  const answer = [[420, 340], [420, 255]];
  const ends = [[470, 230], [650, 230]];
  const expires = [[470, 365], [825, 365], [825, 328]];
  const states = [["completed", "green", 152], ["failed", "red", 198], ["cancelled", "grey", 244], ["expired", "orange", 290]];
  for (const path of [admit, out, settled, back, ask, answer, expires]) d.edge(path);
  d.edge(ends, { head: false });
  states.forEach(([, , y]) => d.edge([[650, 230], [740, y + 19]]));
  d.label(240, 222, "admit", { anchor: "middle" });
  d.label(268, 172, "handed out work", { anchor: "end" });
  d.label(385, 74, "all children settled,", { anchor: "middle" });
  d.label(385, 89, "or a child's new question", { anchor: "middle" });
  d.label(330, 302, "question for the person", { anchor: "end" });
  d.label(432, 302, "answer");
  d.label(560, 222, "turn ends", { anchor: "middle" });
  d.label(640, 357, "wait expires", { anchor: "middle" });
  d.label(815, 350, "expired(expired)", { anchor: "end", mono: true });
  const state = (x, y, w, name, bar) => d.box(x, y, w, 50, name, { mono: true, size: 14, bar });
  state(50, 205, 140, "queued", "grey");
  state(290, 205, 180, "running", "blue");
  state(150, 75, 150, "waiting", "purple");
  state(470, 75, 150, "resume", "purple");
  state(290, 340, 180, "needs_input", "teal");
  states.forEach(([name, bar, y]) => d.box(740, y, 170, 38, name, { mono: true, size: 14, bar }));
  d.dot(admit, 1, 6);
  d.glow(290, 205, 180, 50, 6, 10, "blue");
  d.run([[out, "purple"], [settled, "purple"], [back, "purple"]], 10, 6, 1);
  d.glow(290, 205, 180, 50, 31, 35, "blue");
  d.dot(ask, 35, 41, "teal");
  d.glow(290, 340, 180, 50, 41, 49, "teal");
  d.dot(answer, 49, 55, "teal");
  d.glow(290, 205, 180, 50, 55, 60, "blue");
  d.dot([...ends, [740, 171]], 60, 70, "green");
  d.glow(740, 152, 170, 38, 70, 92, "green");
  return d;
}

/** docs/voice-mode.md, "Shape". */
function voiceMode(c) {
  const d = new Drawing(960, 410, c, "Voice: the renderer speaker asks the harness for utterances, then for audio");
  const prepare = [[350, 140], [610, 140]];
  const speak = [[350, 236], [610, 236]];
  d.group(40, 40, 330, 330, "Renderer", "src/");
  d.group(590, 40, 330, 330, "Harness", "server/");
  d.edge(prepare); d.edge(speak);
  d.label(480, 131, "POST /api/tts/prepare", { anchor: "middle", mono: true, bg: true });
  d.label(480, 160, "→ utterances", { anchor: "middle", bg: true });
  d.label(480, 227, "POST /api/tts/speak", { anchor: "middle", mono: true, bg: true });
  d.label(480, 256, "→ mp3 bytes", { anchor: "middle", bg: true });
  d.box(60, 102, 290, 164, "lib/tts/index.ts", { mono: true, size: 13, cap: ["the speaker", "queue · prefetch · interrupt"], bar: "blue" });
  d.box(60, 286, 290, 60, "components/CallView.tsx", { mono: true, size: 13, cap: "Apple STT endpointing", bar: "green" });
  d.box(610, 110, 290, 60, "tts/speech-text.ts", { mono: true, size: 13, cap: "markdown → speakable", bar: "purple" });
  d.box(610, 206, 290, 60, "tts/elevenlabs.ts", { mono: true, size: 13, cap: "verify · voices · synthesize", bar: "orange" });
  const rev = (path) => [...path].reverse();
  for (const start of [2, 52]) {
    d.dot(prepare, start, start + 8, "blue");
    d.glow(610, 110, 290, 60, start + 8, start + 12, "purple");
    d.dot(rev(prepare), start + 12, start + 20, "purple");
    d.dot(speak, start + 22, start + 30, "blue");
    d.glow(610, 206, 290, 60, start + 30, start + 34, "orange");
    d.dot(rev(speak), start + 34, start + 42, "orange");
  }
  return d;
}

/** companion/README.md. */
function companionSidecar(c) {
  const d = new Drawing(960, 240, c, "The phone reaches the harness only through the companion sidecar");
  const first = [[230, 120], [390, 120]];
  const second = [[590, 120], [730, 120]];
  d.edge(first); d.edge(second);
  d.label(310, 110, "HTTPS/LAN/tailnet", { anchor: "middle" });
  d.label(660, 110, "loopback", { anchor: "middle" });
  d.box(50, 80, 180, 80, "phone", { bar: "green" });
  d.box(390, 80, 200, 80, "companion :8810", { cap: ["token, allowlist,", "Origin refused"], bar: "blue" });
  d.box(730, 80, 180, 80, "harness :8799", { cap: ["unmodified,", "loopback-only"], bar: "purple" });
  // an accepted request goes through; a refused one stops at the companion
  d.dot(first, 2, 12, "green");
  d.glow(390, 80, 200, 80, 12, 18, "blue");
  d.dot(second, 18, 27, "blue");
  d.glow(730, 80, 180, 80, 27, 36, "purple");
  d.dot(first, 48, 58, "red");
  d.glow(390, 80, 200, 80, 58, 70, "red");
  d.dot(first, 78, 86, "green");
  d.glow(390, 80, 200, 80, 86, 90, "blue");
  d.dot(second, 90, 97, "blue");
  return d;
}

/** docs/superpowers/specs/2026-09-25-live-call-bar-design.md, "Architecture". */
function liveCall(c) {
  const d = new Drawing(960, 560, c, "A live call: the client talks to the session, the harness owns the call");
  const media = [[220, 114], [720, 114]];
  const captions = [[720, 156], [220, 156]];
  const sse = [[140, 324], [140, 214]];
  const sideband = [[760, 208], [760, 366], [430, 366]];
  const create = [[280, 440], [860, 440], [860, 208]];
  d.group(40, 40, 280, 196, "client", "desktop renderer | iOS app | Android app");
  d.group(40, 270, 640, 250, "harness", "computer");
  for (const path of [media, captions, sse, sideband, create]) d.edge(path);
  d.label(520, 106, "WebRTC media", { anchor: "middle" });
  d.label(520, 148, "data channel (transcript deltas, read-only)", { anchor: "middle" });
  d.label(152, 257, "SSE `live.call` state");
  d.label(748, 240, "sideband", { anchor: "end" });
  d.label(748, 255, "wss .../attach", { anchor: "end", mono: true });
  d.label(292, 432, "creates session (key stays here)");
  const row = (y, name) => d.box(60, y, 160, 32, name, { size: 13 });
  row(98, "mic + speaker"); row(140, "captions"); row(182, "call bar");
  d.box(720, 84, 200, 124, "OpenAI GPT-Live", { cap: "session", center: true, size: 16, weight: 700 });
  d.box(60, 324, 370, 84, "LiveCallController", {
    mono: true, size: 13, bar: "blue",
    cap: ["owns the call: delegation → bot turn,", "bot activity/answer → thinking/commentary,", "approvals → spoken yes/no, idle hang-up"],
  });
  d.box(60, 422, 220, 36, "POST /api/live/session", { mono: true, size: 12 });
  d.box(60, 468, 370, 40, "companion (phones)", { size: 13, cap: "allowlists the four /api/live routes" });
  d.dot(create, 1, 12, "orange");
  d.glow(720, 84, 200, 124, 12, 92, "green");
  for (const start of [16, 40, 64]) {
    d.dot(media, start, start + 9, "green");
    d.dot(captions, start + 10, start + 19, "dot");
  }
  d.dot(sideband, 30, 40, "blue");
  d.glow(60, 324, 370, 84, 40, 56, "blue");
  d.dot(sse, 44, 49, "blue");
  d.dot(sideband.toReversed(), 56, 66, "blue");
  d.dot(sse, 70, 75, "blue");
  return d;
}

/** docs/superpowers/specs/2026-09-29-perspicax-multiuser-design.md, the sign-in flow (a French page). */
function oidcLogin(c) {
  const d = new Drawing(960, 580, c, "Le flux de connexion OIDC entre le navigateur, Pulsa Bot et Perspicax");
  const [nav, bot, idp] = [150, 480, 810];
  for (const x of [nav, bot, idp]) {
    d.under.push(`<path d="M${x} 92 V548" stroke="${c.line}" stroke-width="2" stroke-dasharray="4 6" fill="none"/>`);
  }
  d.box(nav - 100, 44, 200, 48, "navigateur", { center: true, bar: "green" });
  d.box(bot - 100, 44, 200, 48, "Pulsa Bot", { center: true, bar: "blue" });
  d.box(idp - 100, 44, 200, 48, "Perspicax", { center: true, bar: "purple" });
  const messages = [
    [nav, bot, 140, ["GET /auth/oidc/start"], "green"],
    [bot, nav, 204, ["302 authorize"], "blue"],
    [nav, idp, 266, ["/oauth/authorize?client_id=pulsa-bot&resource=https://bot.x", "&scope=openid profile email offline_access"], "green"],
    [idp, nav, 330, ["302 https://bot.x/auth/oidc/callback?code&state&iss"], "purple"],
    [nav, bot, 374, ["/auth/oidc/callback"], "green"],
    [bot, idp, 418, ["POST /oauth/token (code, verifier)"], "blue"],
    [idp, bot, 472, ["access (aud https://bot.x), refresh pxlr1.,", "id_token ES256"], "purple"],
    [bot, nav, 536, ["302 / + Set-Cookie session Pulsa Bot"], "blue"],
  ];
  let t = 1;
  for (const [from, to, y, lines, color] of messages) {
    const path = [[from, y], [to, y]];
    d.edge(path);
    lines.forEach((line, index) => {
      d.label((from + to) / 2, y - 9 - (lines.length - 1 - index) * 15, line, { anchor: "middle", mono: true, bg: true, ink: true, size: 10.5 });
    });
    const span = Math.abs(to - from) > 400 ? 10 : 7;
    d.dot(path, t, t + span, color);
    t += span + 4;
  }
  d.label(bot, 162, "state, nonce, PKCE S256 (en mémoire, 10 min, usage unique)", { anchor: "middle", bg: true });
  d.label(900, 286, "mot de passe + TOTP, ou passkey (page existante, page.rs)", { anchor: "end", bg: true });
  d.label(bot, 494, "vérifie id_token, trouve ou crée le principal, scelle le refresh", { anchor: "middle", bg: true });
  return d;
}

/** name -> drawing, the files of docs/media. */
export const DIAGRAMS = {
  "how-it-works": howItWorks,
  "computer-use-architecture": computerUse,
  "ios-companion-runtime": iosCompanion,
  "desktop-companion-runtime": desktopCompanion,
  "runtime-lifecycle": runtimeLifecycle,
  "voice-mode-shape": voiceMode,
  "companion-sidecar": companionSidecar,
  "live-call-architecture": liveCall,
  "oidc-login-flow": oidcLogin,
};

/** path (from the repository root) -> SVG text, for every drawing in both themes. */
export function renderAll() {
  const files = {};
  for (const [name, draw] of Object.entries(DIAGRAMS)) {
    files[`${OUT}/${name}.svg`] = draw(THEMES.dark).render();
    files[`${OUT}/${name}-light.svg`] = draw(THEMES.light).render();
  }
  return files;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const check = process.argv.includes("--check");
  const stale = [];
  mkdirSync(join(ROOT, OUT), { recursive: true });
  for (const [path, svg] of Object.entries(renderAll())) {
    let current = null;
    try { current = readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n"); } catch { /* not written yet */ }
    if (current === svg) continue;
    if (check) stale.push(path);
    else writeFileSync(join(ROOT, path), svg);
  }
  if (stale.length) {
    console.error(`Docs drawings out of date (${stale.length}); run node scripts/docs-diagrams.mjs:\n${stale.map((path) => `  ${path}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`Docs drawings: ${Object.keys(renderAll()).length} files ${check ? "up to date" : "written"}`);
}
