import { Duplex } from "node:stream";
import { describe, expect, it } from "vitest";

import { endExecDuplex } from "./sandboxd-docker.ts";
import { sagaxStdioEndedLine, stdioSignalFromExitCode } from "./stdio-mcp-start-detail.ts";

describe("execStream end detail", () => {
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
