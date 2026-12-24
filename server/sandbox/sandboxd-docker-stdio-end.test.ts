import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { describe, expect, it } from "vitest";

import { dockerApi, endExecDuplex } from "./sandboxd-docker.ts";
import { sagaxStdioEndedLine, stdioSignalFromExitCode } from "./stdio-mcp-start-detail.ts";

describe("execStream end detail", () => {
  it.each(["environment value", "long argument"])("masks a configured %s before cutting the demultiplexed stderr tail", async (source) => {
    const secret = "fixture=private-example-suffix";
    const padding = "x".repeat(5 * 1024 - 16);
    const frame = (text: string) => {
      const payload = Buffer.from(text);
      const header = Buffer.alloc(8);
      header[0] = 2;
      header.writeUInt32BE(payload.length, 4);
      return Buffer.concat([header, payload]);
    };
    const dir = mkdtempSync(join(tmpdir(), "sagax-docker-"));
    // Windows refuses listen() on a filesystem path (EACCES). Docker's own
    // API there is a named pipe, which is what request({ socketPath }) accepts.
    const socketPath = process.platform === "win32"
      ? `\\\\.\\pipe\\sagax-docker-${randomBytes(6).toString("hex")}`
      : join(dir, "docker.sock");
    const server = createServer((req, res) => {
      req.resume();
      res.end(req.method === "POST" ? JSON.stringify({ Id: "a".repeat(64) }) : '{"Running":false,"ExitCode":127}');
    });
    server.on("upgrade", (_req, socket) => {
      const response = Buffer.from("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n");
      socket.end(Buffer.concat([response, frame(secret.slice(0, 14)), frame(secret.slice(14) + padding)]));
    });
    try {
      server.listen(socketPath);
      await once(server, "listening");
      const stream = await dockerApi(socketPath, "v1.44").execStream("nimbus", {
        Cmd: source === "long argument" ? ["demo-bin", secret] : ["demo-bin"],
        Env: source === "environment value" ? [`DEMO_VALUE=${secret}`] : [],
        User: "1000",
        WorkingDir: "/workspace",
        reportStdioEnded: true,
      });
      let output = "";
      stream.on("data", (frame: Buffer) => { output += frame.toString("utf8"); });
      await once(stream, "close");
      expect(JSON.parse(output)).toEqual({ sagaxStdioEnded: true, exitCode: 127, stderr: `[redacted]${padding}` });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("names the signal for an exit code above 128", () => {
    expect(stdioSignalFromExitCode(137)).toBe("SIGKILL");
    const line = sagaxStdioEndedLine({
      exitCode: 137,
      signal: stdioSignalFromExitCode(137),
      stderr: "killed",
    });
    expect(JSON.parse(line)).toMatchObject({
      sagaxStdioEnded: true,
      exitCode: 137,
      signal: "SIGKILL",
      stderr: "killed",
    });
  });

  it("destroys the stream after the final push so close fires", async () => {
    const stream = new Duplex({ read() {}, write(_c, _e, cb) { cb(); } });
    const events: string[] = [];
    stream.on("data", (chunk: Buffer) => events.push(`data:${chunk.toString("utf8").trim()}`));
    const closed = new Promise<void>((resolve) => stream.on("close", () => { events.push("close"); resolve(); }));
    endExecDuplex(stream, sagaxStdioEndedLine({ exitCode: 127, stderr: "missing" }));
    await closed;
    expect(stream.destroyed).toBe(true);
    expect(events.some((e) => e.startsWith("data:") && e.includes("sagaxStdioEnded"))).toBe(true);
    expect(events).toContain("close");
  });

  it("destroys on close with no end frame when the server did not ask", async () => {
    const stream = new Duplex({ read() {}, write(_c, _e, cb) { cb(); } });
    const closed = new Promise<void>((resolve) => stream.on("close", resolve));
    endExecDuplex(stream);
    await closed;
    expect(stream.destroyed).toBe(true);
  });
});
