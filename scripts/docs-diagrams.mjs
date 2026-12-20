#!/usr/bin/env node
// The animated drawings of the docs (docs/media/*.svg). Each drawing is one
// self-contained SVG, animated with CSS only (no script, no SMIL) on one 12 s
// loop, so GitHub renders it inside an <img>. Every drawing is written twice,
// <name>.svg (dark) and <name>-light.svg, in the colors of the app's Grok Bot
// theme (src/styles/skins/reference.css, "reference-dark" and
// "reference-light"), and a page shows the pair through <picture>, like the
// README captures.
//
// Two kinds of values are not a token as written. The grey text is
// --color-ink-secondary (the ink at 66 % dark, 68 % light) flattened to one
// opaque value, because a drawing has no single background to blend with:
// #a8a8a8 dark, #646464 light (on --color-app). The arrows and the neutral
// grey state are #6b6b6b dark; #a8a8a8 and #6b6b6b are the values the drawings
// of the sibling repositories already use, kept so they read as one family.
// Light uses --color-popover-border (#828282) for the same role.
//
// A moving element starts hidden, so the drawing reads the same when the
// animation does not play (prefers-reduced-motion, a static renderer).
//
//   node scripts/docs-diagrams.mjs           # rewrite docs/media
//   node scripts/docs-diagrams.mjs --check   # exit 1 if a file is stale
//   node scripts/docs-diagrams.mjs --lint    # exit 1 if a label is on a line, a text leaves its card or anything leaves the panel
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = "docs/media";
const LOOP = "12s";
const SANS = "-apple-system, 'SF Pro Text', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
const CARD_RADIUS = 14;
const BAR_WIDTH = 8;
/** The panel frame is drawn 20 px inside the drawing; a label or a card keeps 4 px clear of it, top and bottom. */
const PANEL_EDGE = 24;
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

/**
 * Tokens of src/styles/skins/reference.css (the Grok Bot theme): app, panel,
 * raised, inset, hairline, ink, and the identity colors. `muted`, and the dark
 * `arrow` and `grey`, are the derived values the header explains.
 */
const THEMES = {
  dark: {
    bg: "#0e0e0e", panel: "#161616", card: "#1f1f1f", group: "#1b1b1b", line: "#353535", arrow: "#6b6b6b",
    ink: "#f5f5f5", muted: "#a8a8a8", dot: "#f5f5f5",
    blue: "#377fe6", green: "#009957", orange: "#e78531", purple: "#8d69ce", red: "#d94b52", teal: "#01a492", grey: "#6b6b6b",
  },
  light: {
    bg: "#f5f5f5", panel: "#fcfcfc", card: "#ffffff", group: "#f4f4f4", line: "#d0d0d0", arrow: "#828282",
    ink: "#1c1c1c", muted: "#646464", dot: "#1c1c1c",
    blue: "#2271e3", green: "#00864c", orange: "#b35e15", purple: "#8057c8", red: "#d63a42", teal: "#018375", grey: "#828282",
  },
};

const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const num = (value) => String(Math.round(value * 100) / 100);
/** An estimate of a text's width, enough to keep a label off a line and inside its card. */
const textWidth = (text, size, mono = false, weight = 400) => text.length * size * (mono ? 0.61 : weight >= 600 ? 0.58 : 0.52);

class Drawing {
  constructor(width, height, colors, title) {
    Object.assign(this, { width, height, c: colors, title, css: [], under: [], shapes: [], over: [], serial: 0, segments: [], texts: [], cards: [] });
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
    this.cards.push({ x, y, w, h, title, widest: Math.max(textWidth(title, size, mono, weight), ...lines.map((line) => textWidth(line, 11))) + (center ? 24 : (bar ? 24 : 18) + 10) });
    const out = [`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${CARD_RADIUS}" fill="${c.card}"/>`];
    if (bar) {
      // the left 8 px of the card's own shape, so the bar follows the rounded corners
      const r = CARD_RADIUS;
      const rise = num(r - Math.sqrt(r * r - (r - BAR_WIDTH) ** 2));
      out.push(`<path d="M${x + BAR_WIDTH} ${num(y + Number(rise))} A${r} ${r} 0 0 0 ${x} ${y + r} V${y + h - r} A${r} ${r} 0 0 0 ${x + BAR_WIDTH} ${num(y + h - Number(rise))} Z" fill="${c[bar]}"/>`);
    }
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${CARD_RADIUS}" fill="none" stroke="${c.line}" stroke-width="1"/>`);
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
    points.slice(1).forEach((point, index) => this.segments.push([points[index], point]));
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
    const wide = textWidth(text, size, mono);
    this.texts.push({ text, bg, x: anchor === "middle" ? x - wide / 2 : anchor === "end" ? x - wide : x, y: y - size, w: wide, h: size + 3, box: bg ? size + 5 : size + 3 });
    if (bg) {
      const w = text.length * size * (mono ? 0.62 : 0.56) + 12;
      const left = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w + 6 : x - 6;
      target.push(`<rect x="${num(left)}" y="${num(y - size)}" width="${num(w)}" height="${size + 5}" rx="4" fill="${c.panel}"/>`);
    }
    target.push(`<text x="${x}" y="${y}" font-size="${size}"${mono ? ` font-family="${MONO}"` : ""}${anchor === "start" ? "" : ` text-anchor="${anchor}"`} fill="${ink ? c.ink : c.muted}">${esc(text)}</text>`);
  }

  /** A centered line under the drawing: what the animation says, or the files behind it. */
  footer(text, y, { mono = false } = {}) {
    this.label(this.width / 2, y, text, { anchor: "middle", mono, size: mono ? 10.5 : 11.5 });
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

  /** Layout faults: a label on a line or on a card, a text wider than its card, two cards that touch. */
  lint() {
    const faults = [];
    const inside = (px, py, r, pad = 0) => px > r.x - pad && px < r.x + r.w + pad && py > r.y - pad && py < r.y + r.h + pad;
    for (const label of this.texts) {
      if (!label.bg) {
        for (const [[x1, y1], [x2, y2]] of this.segments) {
          const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 2));
          for (let step = 0; step <= steps; step++) {
            if (!inside(x1 + ((x2 - x1) * step) / steps, y1 + ((y2 - y1) * step) / steps, label, 2)) continue;
            faults.push(`label "${label.text}" is on a line`);
            break;
          }
        }
      }
      for (const card of this.cards) {
        if (label.x < card.x + card.w && label.x + label.w > card.x && label.y < card.y + card.h && label.y + label.h > card.y) faults.push(`label "${label.text}" is on the card "${card.title}"`);
      }
      if (label.x < 30 || label.x + label.w > this.width - 30 || label.y < PANEL_EDGE || label.y + label.box > this.height - PANEL_EDGE) faults.push(`label "${label.text}" leaves the panel`);
    }
    this.cards.forEach((card, index) => {
      if (card.x < 30 || card.x + card.w > this.width - 30 || card.y < PANEL_EDGE || card.y + card.h > this.height - PANEL_EDGE) faults.push(`card "${card.title}" leaves the panel`);
      if (card.widest > card.w) faults.push(`card "${card.title}" is narrower than its text (${Math.round(card.widest)} > ${card.w})`);
      for (const other of this.cards.slice(index + 1)) {
        if (card.x < other.x + other.w && card.x + card.w > other.x && card.y < other.y + other.h && card.y + card.h > other.y) faults.push(`cards "${card.title}" and "${other.title}" overlap`);
      }
    });
    return [...new Set(faults)];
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
  const d = new Drawing(960, 560, c, "How a message becomes a turn in Sagax, and where the bot works");
  const message = [[230, 196], [380, 196]];
  const reply = [[380, 224], [230, 224]];
  const routine = [[230, 330], [470, 330], [470, 260]];
  const turn = [[560, 210], [700, 210]];
  const tools = [[805, 242], [805, 392]];
  const ask = [[470, 160], [470, 106]];
  const answer = [[380, 78], [140, 78], [140, 178]];
  d.group(40, 392, 880, 128, "Where the bot works", "commands · files · web · connectors");
  d.edge(message); d.edge(reply); d.edge(routine); d.edge(turn); d.edge(tools);
  d.edge(ask, { dash: true }); d.edge(answer, { dash: true });
  d.label(305, 187, "message", { anchor: "middle" });
  d.label(305, 243, "working line and reply", { anchor: "middle" });
  d.label(350, 321, "starts a turn", { anchor: "middle" });
  d.label(630, 201, "turn", { anchor: "middle" });
  d.label(819, 321, "uses its tools");
  d.label(484, 137, "action above the approval level");
  d.label(260, 68, "Deny · Always allow · Allow once", { anchor: "middle" });
  d.box(50, 178, 180, 64, "You", { bar: "green" });
  d.box(50, 300, 180, 60, "Routines", { cap: "schedule · event", bar: "teal" });
  d.box(380, 50, 180, 56, "Approval card", { bar: "orange" });
  d.box(380, 160, 180, 100, "Sagax server", { center: true, size: 18, weight: 700 });
  d.box(700, 178, 210, 64, "Agent engine", { cap: "vendor agent or model", bar: "blue" });
  // the places of the app: Cloud computer, Remote computer, This computer
  const places = [
    [60, "Cloud computer", "hosted on Azure"],
    [347, "Remote computer", "added through Sagax Remote Access"],
    [634, "This computer", "any computer where Sagax is installed"],
  ];
  places.forEach(([x, name, cap]) => d.box(x, 448, 266, 54, name, { cap, bar: "purple" }));
  const place = (index, t0, t1) => d.glow(places[index][0], 448, 266, 54, t0, t1, "purple");
  // you write, the engine works in one of the places, an action waits on its card, you answer
  d.dot(message, 1, 6);
  d.dot(turn, 7, 11, "blue");
  d.dot(tools, 12, 17, "purple");
  place(0, 17, 21);
  d.dot(ask, 25, 29, "orange");
  d.glow(380, 50, 180, 56, 29, 37, "orange");
  d.dot(answer, 37, 47, "orange");
  d.dot(turn, 49, 53, "blue");
  d.dot(tools, 54, 59, "purple");
  place(1, 59, 63);
  d.dot(reply, 65, 70);
  // a routine starts a turn the same way
  d.dot(routine, 74, 81, "teal");
  d.dot(turn, 82, 86, "blue");
  d.dot(tools, 87, 91, "purple");
  place(2, 91, 95);
  d.dot(reply, 93, 98);
  return d;
}

/** docs/computer-use-integration.md, "TL;DR architecture". */
function computerUse(c) {
  const d = new Drawing(960, 500, c, "Computer use and browser use inside the Electron main process");
  const spawns = [[360, 122], [680, 122]];
  const socket = [[560, 343], [800, 343], [800, 160]];
  const remote = [[560, 405], [670, 405]];
  d.group(40, 40, 560, 420, "Electron main process");
  d.under.push(`<rect x="60" y="260" width="520" height="184" rx="16" fill="${c.panel}" stroke="${c.line}" stroke-width="1"/>`);
  d.label(78, 286, "server/ harness", { ink: true, mono: true, size: 13 });
  d.label(78, 303, "drivers spawn agent CLIs with --mcp-config");
  d.edge(spawns); d.edge(socket); d.edge(remote);
  d.label(640, 113, "spawns", { anchor: "middle" });
  d.label(788, 250, "unix socket (private)", { anchor: "end" });
  d.label(612, 318, "forwards MCP tool calls");
  d.label(612, 333, "to the driver socket");
  d.box(60, 92, 300, 60, "CUA host", { cap: "platform permission boundary", bar: "blue" });
  d.box(60, 168, 520, 76, "WebContentsView pool", {
    cap: ["embedded browser, persist: partitions per bot", "driven via webContents.debugger (CDP), zero-install browser use"], bar: "teal",
  });
  d.box(80, 318, 480, 50, "local-computer-proxy.ts", { mono: true, size: 13, bar: "purple" });
  d.box(80, 380, 480, 50, "computer-proxy.ts", { mono: true, size: 13, cap: "existing", bar: "orange" });
  d.box(680, 84, 240, 76, "cua-driver", { mono: true, cap: ["bundled on macOS", "and packaged Ubuntu x64"], bar: "blue" });
  d.box(670, 372, 250, 66, "Cloud or remote computer", { cap: ["hosted on Azure, or added", "through Sagax Remote Access"], bar: "orange" });
  d.dot(spawns, 2, 11, "blue");
  d.glow(680, 84, 240, 76, 11, 60, "blue");
  d.dot(socket, 18, 30, "purple");
  d.dot(socket, 36, 48, "purple");
  d.glow(60, 168, 520, 76, 60, 74, "teal");
  d.dot(remote, 80, 88, "orange");
  d.glow(670, 372, 250, 66, 88, 95, "orange");
  return d;
}

/** docs/ios-companion.md, "Runtime architecture". */
function mobileAppRuntime(c) {
  const d = new Drawing(960, 520, c, "From the Mobile app to the Sagax harness through the Mobile app sidecar");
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
  d.label(560, 425, "loopback only", { anchor: "middle" });
  d.label(777, 342, "private Electron");
  d.label(777, 357, "utility-process channel");
  d.box(60, 50, 440, 78, "Mobile app", { cap: ["on the iPhone: pairing trust in Keychain,", "credential plaintext only while editing"], bar: "green" });
  d.box(300, 176, 200, 56, "Cloudflare Tunnel", { cap: "outbound connector", bar: "orange" });
  d.box(300, 274, 200, 56, "Guardian gateway", { cap: "127.0.0.1:8812", bar: "orange" });
  d.box(60, 392, 440, 84, "Mobile app sidecar", {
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

/** docs/desktop-companion.md, "Runtime shape": a desktop app as the client of another computer. */
function desktopClient(c) {
  const d = new Drawing(960, 290, c, "A desktop client reaches the host harness through the relay and the host sidecar");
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
  d.box(xs[0], 70, 180, 80, "desktop client", { cap: "the app's own window", bar: "green" });
  d.box(xs[1], 70, 180, 80, "Electron relay", { cap: ["127.0.0.1:8798", "fallbacks: 18798, 28798"], bar: "blue" });
  d.box(xs[2], 70, 180, 80, "host sidecar", { cap: ":8810", bar: "orange" });
  d.box(xs[3], 70, 180, 80, "host harness", { cap: "127.0.0.1:8799", bar: "purple" });
  // a request leaves without a bearer, the relay adds it, the sidecar checks it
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
  const out = [[335, 205], [335, 125]];
  const settled = [[400, 100], [440, 100]];
  const back = [[480, 125], [480, 205]];
  const ask = [[335, 255], [335, 340]];
  const answer = [[480, 340], [480, 255]];
  const ends = [[510, 230], [650, 230]];
  const expires = [[510, 365], [825, 365], [825, 328]];
  const states = [["completed", "green", 152], ["failed", "red", 198], ["cancelled", "grey", 244], ["expired", "orange", 290]];
  const end = (index) => [...ends, [740, states[index][2] + 19]];
  for (const path of [admit, out, settled, back, ask, answer, expires]) d.edge(path);
  d.edge(ends, { head: false });
  states.forEach((_, index) => d.edge(end(index).slice(1)));
  d.label(240, 221, "admit", { anchor: "middle" });
  d.label(323, 169, "handed out work", { anchor: "end" });
  d.label(420, 47, "all children settled,", { anchor: "middle" });
  d.label(420, 62, "or a child's new question", { anchor: "middle" });
  d.label(492, 169, "continues");
  d.label(323, 302, "question for the person", { anchor: "end" });
  d.label(492, 302, "answer");
  d.label(580, 221, "turn ends", { anchor: "middle" });
  d.label(667, 356, "wait expires", { anchor: "middle" });
  d.label(667, 384, "expired(expired)", { anchor: "middle", mono: true });
  const state = (x, y, w, name, bar) => d.box(x, y, w, 50, name, { mono: true, size: 14, bar });
  state(50, 205, 140, "queued", "grey");
  state(290, 205, 220, "running", "blue");
  state(270, 75, 130, "waiting", "purple");
  state(440, 75, 130, "resume", "purple");
  state(290, 340, 220, "needs_input", "teal");
  states.forEach(([name, bar, y]) => d.box(740, y, 170, 38, name, { mono: true, size: 14, bar }));
  const running = (t0, t1) => d.glow(290, 205, 220, 50, t0, t1, "blue");
  const settle = (index, t0, t1) => d.glow(740, states[index][2], 170, 38, t0, t1, states[index][1]);
  // admitted, hands out work and resumes, asks the person and gets the answer, completes
  d.dot(admit, 1, 5);
  running(5, 7);
  d.run([[out, "purple", 4], [settled, "purple", 2], [back, "purple", 4]], 8, 4, 0.5);
  running(19, 21);
  d.dot(ask, 23, 27, "teal");
  d.glow(290, 340, 220, 50, 27, 31, "teal");
  d.dot(answer, 32, 36, "teal");
  running(36, 38);
  d.dot(end(0), 40, 46, "green");
  settle(0, 46, 50);
  // the other ends of a turn: failed, cancelled
  d.dot(end(1), 54, 60, "red");
  settle(1, 60, 64);
  d.dot(end(2), 66, 72, "grey");
  settle(2, 72, 76);
  // a question nobody answers: the wait expires
  d.dot(ask, 78, 82, "teal");
  d.glow(290, 340, 220, 50, 82, 86, "teal");
  d.dot(expires, 86, 93, "orange");
  settle(3, 93, 97);
  return d;
}

/** docs/voice-mode.md, "Shape": one path, the four voices offered behind it. */
function voiceMode(c) {
  const d = new Drawing(960, 460, c, "Voice in Sagax: you speak, the voice you chose answers; Grok, ElevenLabs, OpenAI and Local sit behind the same path");
  const speak = [[250, 206], [370, 206]];
  const heard = [[370, 230], [250, 230]];
  const hub = [590, 218];
  const voices = [
    ["Grok", "by xAI · hears and speaks", "blue"],
    ["ElevenLabs", "speaks", "orange"],
    ["OpenAI", "hears and speaks", "green"],
    ["Local", "on this computer · hears and speaks", "purple"],
  ];
  d.edge(speak); d.edge(heard);
  d.label(310, 197, "you speak", { anchor: "middle" });
  d.label(310, 249, "the voice answers", { anchor: "middle" });
  d.box(60, 186, 190, 64, "You", { cap: "on a call or in dictation", bar: "green" });
  d.box(370, 136, 220, 164, "Sagax", {
    center: true, size: 20, weight: 700,
    cap: ["hears what you say", "your bot answers, as in the chat", "the chosen voice says the reply"],
  });
  voices.forEach(([name, cap, bar], index) => {
    const y = 52 + index * 90;
    const line = [hub, [680, y + 31]];
    d.edge(line, { head: false });
    d.box(680, y, 240, 62, name, { cap, bar });
    // one exchange per voice: the words go in, the chosen voice answers
    const t = index * 25;
    d.dot(speak, t + 1, t + 5);
    d.dot(line, t + 6, t + 10, bar);
    d.glow(680, y, 240, 62, t + 10, t + 13, bar);
    d.dot(line.toReversed(), t + 14, t + 18, bar);
    d.dot(heard, t + 19, t + 23, bar);
  });
  d.footer("If a voice fails or reaches its limit, the next one you have takes over by itself.", 414);
  d.footer("shared/voice-providers.ts · server/voice/voice-mode.ts", 431, { mono: true });
  return d;
}

/** companion/README.md. */
function mobileAppSidecar(c) {
  const d = new Drawing(960, 270, c, "The Mobile app reaches the harness only through the sidecar");
  const first = [[230, 120], [390, 120]];
  const second = [[590, 120], [730, 120]];
  d.edge(first); d.edge(second);
  d.label(310, 110, "HTTPS/LAN/tailnet", { anchor: "middle" });
  d.label(660, 110, "loopback", { anchor: "middle" });
  d.box(50, 80, 180, 80, "Mobile app", { cap: "on the phone", bar: "green" });
  d.box(390, 80, 200, 80, "sidecar :8810", { cap: ["token, allowlist,", "Origin refused"], bar: "blue" });
  d.box(730, 80, 180, 80, "harness :8799", { cap: ["unmodified,", "loopback-only"], bar: "purple" });
  d.footer("A request with no valid token, off the allowlist or with an Origin stops at the sidecar.", 222);
  // an accepted request goes through; a refused one stops at the sidecar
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
  d.group(40, 40, 280, 196, "client", "desktop app · Mobile app (iOS, Android)");
  d.group(40, 270, 640, 250, "harness", "computer");
  for (const path of [media, captions, sse, sideband, create]) d.edge(path);
  d.label(520, 105, "WebRTC media", { anchor: "middle" });
  d.label(520, 147, "data channel (transcript deltas, read-only)", { anchor: "middle" });
  d.label(152, 258, "SSE live.call state");
  d.label(748, 240, "sideband", { anchor: "end" });
  d.label(748, 255, "wss .../attach", { anchor: "end", mono: true });
  d.label(450, 431, "creates session (key stays here)");
  const row = (y, name) => d.box(60, y, 160, 32, name, { size: 13 });
  row(98, "mic + speaker"); row(140, "captions"); row(182, "call bar");
  d.box(720, 84, 200, 124, "OpenAI GPT-Live", { cap: "session", center: true, size: 16, weight: 700 });
  d.box(60, 324, 370, 84, "LiveCallController", {
    mono: true, size: 13, bar: "blue",
    cap: ["owns the call: delegation → bot turn,", "bot activity/answer → thinking/commentary,", "approvals → spoken yes/no, idle hang-up"],
  });
  d.box(60, 422, 220, 36, "POST /api/live/session", { mono: true, size: 12 });
  d.box(60, 468, 370, 40, "Mobile app sidecar", { size: 13, cap: "allowlists the four /api/live routes" });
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
  const d = new Drawing(960, 600, c, "Le flux de connexion OIDC entre le navigateur, Sagax et Perspicax");
  const [nav, bot, idp] = [150, 480, 810];
  for (const x of [nav, bot, idp]) {
    d.under.push(`<path d="M${x} 92 V568" stroke="${c.line}" stroke-width="2" stroke-dasharray="4 6" fill="none"/>`);
  }
  d.box(nav - 100, 44, 200, 48, "navigateur", { center: true, bar: "green" });
  d.box(bot - 100, 44, 200, 48, "Sagax", { center: true, bar: "blue" });
  d.box(idp - 100, 44, 200, 48, "Perspicax", { center: true, bar: "purple" });
  // `pulsa-bot` is the default client id of server/auth/oidc-login.ts and
  // `omb_session_` the cookie prefix of server/auth/request-auth.ts.
  const messages = [
    [nav, bot, 140, ["GET /auth/oidc/start"], "green"],
    [bot, nav, 204, ["302 authorize"], "blue"],
    [nav, idp, 266, ["/oauth/authorize?client_id=pulsa-bot&resource=https://bot.x", "&scope=openid profile email offline_access"], "green"],
    [idp, nav, 330, ["302 https://bot.x/auth/oidc/callback?code&state&iss"], "purple"],
    [nav, bot, 374, ["/auth/oidc/callback"], "green"],
    [bot, idp, 418, ["POST /oauth/token (code, verifier)"], "blue"],
    [idp, bot, 472, ["access (aud https://bot.x), refresh pxlr1.,", "id_token ES256"], "purple"],
    [bot, nav, 536, ["302 / + Set-Cookie omb_session_…"], "blue"],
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
  d.label(315, 556, "session Sagax", { anchor: "middle", bg: true });
  return d;
}

/** name -> drawing, the files of docs/media. */
export const DIAGRAMS = {
  "how-it-works": howItWorks,
  "computer-use-architecture": computerUse,
  "mobile-app-runtime": mobileAppRuntime,
  "desktop-client-runtime": desktopClient,
  "runtime-lifecycle": runtimeLifecycle,
  "voice-mode-shape": voiceMode,
  "mobile-app-sidecar": mobileAppSidecar,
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
  if (process.argv.includes("--lint")) {
    const faults = Object.entries(DIAGRAMS).flatMap(([name, draw]) => draw(THEMES.dark).lint().map((fault) => `  ${name}: ${fault}`));
    if (faults.length) {
      console.error(`Docs drawings: ${faults.length} layout fault(s)\n${faults.join("\n")}`);
      process.exit(1);
    }
    console.log(`Docs drawings: layout clean (${Object.keys(DIAGRAMS).length} drawings)`);
    process.exit(0);
  }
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
