// #6093: the shared stdio frame reader is merged, and the gate still reads
// frames with node:readline. readline also ends a line at U+2028 and U+2029,
// which JSON.stringify leaves raw inside a string, so one pasted tool call
// arrives in pieces. These tests drive the gate process and fail while that
// reader is still readline.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";

const LS = "\u2028";
const PS = "\u2029";
const HERE = dirname(fileURLToPath(import.meta.url));
const GATE = join(HERE, "../mcp-gate.ts");
const TEXT = `first${LS}second${PS}third`;

/** Upstream that records each newline-delimited frame, then answers a call
 * with the same text so the gate's reply path is on the wire too. */
const RECORDING_UPSTREAM = `
const { appendFileSync } = require("node:fs");
let buf = "";
process.stdin.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  let nl;
  while ((nl = buf.indexOf("\\n")) !== -1) {
    let line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    if (line.endsWith("\\r")) line = line.slice(0, -1);
    if (!line.trim()) continue;
    appendFileSync(process.env.FRAMES, line + "\\n");
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.method !== "tools/call") continue;
    const text = msg.params && msg.params.arguments && msg.params.arguments.text;
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text }] } }) + "\\n");
  }
});
`;

/** Upstream that answers any frame with one result carrying both separators. */
const SEPARATOR_REPLY = `
let buf = "";
const text = ${JSON.stringify(TEXT)};
process.stdin.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  let nl;
  while ((nl = buf.indexOf("\\n")) !== -1) {
    let line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    if (line.endsWith("\\r")) line = line.slice(0, -1);
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id === undefined) continue;
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text }] } }) + "\\n");
  }
});
`;

/** Lines split on "\\n" only, so a separator inside a frame stays in it. */
function collectLines(stream: NodeJS.ReadableStream): () => string[] {
  let buf = "";
  const lines: string[] = [];
  stream.on("data", (chunk: Buffer | string) => {
    buf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    let nl = buf.indexOf("\n");
    while (nl !== -1) {
      const raw = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
      if (line.length > 0) lines.push(line);
      nl = buf.indexOf("\n");
    }
  });
  return () => lines;
}

/** Waits until frames have arrived and then stayed still, so a reader that
 * cuts one frame into three is not sampled after only the first piece. */
async function settled(read: () => string[], quietMs = 400, timeoutMs = 8_000): Promise<string[]> {
  const start = Date.now();
  let lastCount = -1;
  let lastChange = start;
  while (Date.now() - start < timeoutMs) {
    const count = read().length;
    if (count !== lastCount) {
      lastCount = count;
      lastChange = Date.now();
    } else if (count > 0 && Date.now() - lastChange >= quietMs) return read();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return read();
}

describe("mcp gate stdio frames", () => {
  let scratch: string;
  let gate: ChildProcessWithoutNullStreams | undefined;
  let stderr: string;

  const start = (source: string, framesFile?: string) => {
    const upstreamJs = join(scratch, "upstream.cjs");
    writeFileSync(upstreamJs, source);
    gate = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", GATE], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        SAGAX_GATE_NAME: "notes",
        SAGAX_GATE_SPILL_DIR: join(scratch, "spill"),
        SAGAX_GATE_UPSTREAM: JSON.stringify({
          command: process.execPath,
          args: [upstreamJs],
          env: framesFile ? { FRAMES: framesFile } : {},
        }),
      },
    }) as ChildProcessWithoutNullStreams;
    stderr = "";
    gate.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
  };

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), "sagax-stdio-frames-"));
  });

  afterEach(async () => {
    if (gate && gate.exitCode === null && gate.signalCode === null) {
      const closed = once(gate, "close");
      gate.kill();
      await closed;
    }
    gate = undefined;
    await removeTempDir(scratch);
  });

  it("keeps one tools/call that carries both separators whole on the way in and back", async () => {
    const framesFile = join(scratch, "frames.log");
    writeFileSync(framesFile, "");
    start(RECORDING_UPSTREAM, framesFile);
    const stdout = collectLines(gate!.stdout);
    const frame = JSON.stringify({
      jsonrpc: "2.0", id: 7, method: "tools/call",
      params: { name: "note", arguments: { text: TEXT } },
    });
    const cut = frame.indexOf(LS);
    gate!.stdin.write(frame.slice(0, cut));
    gate!.stdin.write(frame.slice(cut) + "\n");

    const recorded = await settled(() => readFileSync(framesFile, "utf8").split("\n").filter((line) => line.length > 0));
    expect(recorded, stderr).toHaveLength(1);
    expect(JSON.parse(recorded[0]!).params.arguments.text).toBe(TEXT);

    const replied = await settled(stdout);
    expect(replied, stderr).toHaveLength(1);
    expect(JSON.parse(replied[0]!).result.content[0].text).toBe(TEXT);
  });

  it("relays one upstream answer that carries both separators as a single frame", async () => {
    start(SEPARATOR_REPLY);
    const stdout = collectLines(gate!.stdout);
    gate!.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" })}\n`);
    const replied = await settled(stdout);
    expect(replied, stderr).toHaveLength(1);
    expect(JSON.parse(replied[0]!).result.content[0].text).toBe(TEXT);
  });
});
