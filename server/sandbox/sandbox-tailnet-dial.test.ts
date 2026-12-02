// The command that opens one tailnet call inside a person's server environment:
// a byte pipe to the proxy their own node listens on. Two things are checked
// here: that sandboxd can take the command at all (its argv and environment
// limits, server/sandboxd.ts), and that the pipe really carries bytes both ways.
// Every address is this machine's own, never a real tailnet one.
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { SANDBOX_TAILNET_PROXY_PORT } from "../bots/bot-tailscale-sandbox.ts";
import { TAILNET_FORWARDER, TAILNET_PROXY_PORT_ENV, tailnetDialSpec } from "./sandbox-tailnet-dial.ts";

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()));
});

function listen(onConnection: (socket: import("node:net").Socket) => void): Promise<number> {
  const server = createServer((socket) => {
    socket.on("error", () => {});
    onConnection(socket);
  });
  servers.push(server);
  return new Promise<number>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(address && typeof address === "object" ? address.port : 0);
    });
  });
}

describe("tailnetDialSpec", () => {
  it("is a command sandboxd accepts: few argv, short, no NUL, SAGAX_* environment", () => {
    const spec = tailnetDialSpec();
    expect(spec.argv.length).toBeGreaterThan(0);
    expect(spec.argv.length).toBeLessThanOrEqual(65);
    for (const arg of spec.argv) {
      expect(typeof arg).toBe("string");
      expect(arg).not.toContain("\u0000");
      expect(Buffer.byteLength(arg)).toBeLessThanOrEqual(4096);
    }
    for (const [name, value] of Object.entries(spec.env ?? {})) {
      expect(name.startsWith("SAGAX_")).toBe(true);
      expect(value).not.toContain("\u0000");
    }
    // nothing of the caller's travels: no address, no token, only the port
    expect(spec.argv.join(" ")).not.toContain("http");
    expect(spec.env?.[TAILNET_PROXY_PORT_ENV]).toBe(String(SANDBOX_TAILNET_PROXY_PORT));
  });

  it("carries bytes to the proxy and its answer back, both ways", async () => {
    const seen: string[] = [];
    const port = await listen((socket) => {
      socket.on("data", (chunk) => {
        seen.push(chunk.toString("utf8"));
        socket.write("the proxy is listening\n");
        socket.end();
      });
    });
    const child = spawn(process.execPath, ["-e", TAILNET_FORWARDER], {
      env: { ...process.env, [TAILNET_PROXY_PORT_ENV]: String(port) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const answer = await new Promise<string>((resolve, reject) => {
      let text = "";
      child.stdout.on("data", (chunk: Buffer) => { text += chunk.toString("utf8"); });
      child.stderr.on("data", (chunk: Buffer) => { text += chunk.toString("utf8"); });
      child.once("error", reject);
      child.once("close", () => resolve(text));
      child.stdin.end("POST http://workstation.example.ts.net:9001/mcp HTTP/1.1\r\n\r\n");
    });
    expect(seen.join("")).toContain("POST http://workstation.example.ts.net:9001/mcp");
    expect(answer).toContain("the proxy is listening");
  });

  it("ends when the proxy is not there, instead of hanging the call", async () => {
    // nothing listens on this port: the pipe closes, and so does the command
    const child = spawn(process.execPath, ["-e", TAILNET_FORWARDER], {
      env: { ...process.env, [TAILNET_PROXY_PORT_ENV]: "1" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
      child.stdin.end("GET http://workstation.example.ts.net/mcp HTTP/1.1\r\n\r\n");
    });
    expect(code).not.toBeNull();
  });
});
