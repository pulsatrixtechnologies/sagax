// #6684: a warm engine lists sagax-desktop and sagax-computer while the previous
// turn's capability is already revoked and this turn's bearer is not minted.
// The computer stays connected. The list must still return the tools. A call
// keeps needing the bearer.
import { EventEmitter } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { userSandboxProxyRequest } from "../user-sandbox-proxy.ts";
import { createRunInternal } from "./run-internal.ts";

const host = {
  harnessMcpHttpKind: () => null,
  authorizedInternalCapability: () => null,
  IDENTITY: { kind: "perspicax" },
  userSandboxAvailable: () => true,
};

function listen(onRequest: typeof host) {
  const harness = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    void createRunInternal(() => onRequest)(req, res, url, url.pathname, req.method ?? "POST", {}).catch((error: unknown) => {
      if (res.writableEnded) return;
      res.statusCode = 500;
      res.end(error instanceof Error ? error.message : String(error));
    });
  });
  return new Promise<{ url: string; close: () => Promise<void> }>((resolve) => {
    harness.listen(0, "127.0.0.1", () => {
      const address = harness.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${address.port}/`,
        close: () => new Promise((done) => harness.close(() => done())),
      });
    });
  });
}

async function listed(server: "sagax-desktop" | "sagax-computer" | "sagax-environment", url: string) {
  return await userSandboxProxyRequest(
    { jsonrpc: "2.0", id: 7, method: "tools/list", params: {} },
    { url, token: "expired-turn", server },
  ) as { result?: { tools?: { name: string }[] }; error?: { message?: string } };
}

describe("tools/list while the turn capability is revoked (#6684)", () => {
  let close: (() => Promise<void>) | null = null;
  afterEach(async () => {
    await close?.();
    close = null;
  });

  it("returns the desktop and computer tools when the bearer is not active", async () => {
    const harness = await listen(host);
    close = harness.close;
    const desktop = await listed("sagax-desktop", harness.url);
    const computer = await listed("sagax-computer", harness.url);
    const environment = await listed("sagax-environment", harness.url);
    expect(desktop.error).toBeUndefined();
    expect(computer.error).toBeUndefined();
    expect(environment.error).toBeUndefined();
    expect(desktop.result?.tools?.map((tool) => tool.name)).toEqual(expect.arrayContaining(["run_command", "computer_use"]));
    expect(computer.result?.tools?.map((tool) => tool.name)).toEqual(["computer_select"]);
    expect(environment.result?.tools?.map((tool) => tool.name)).toEqual(expect.arrayContaining(["run_command"]));
  });

  it("still refuses a tool call without an active bearer", async () => {
    const harness = await listen(host);
    close = harness.close;
    const called = await userSandboxProxyRequest(
      { jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "run_command", arguments: { command: "true" } } },
      { url: harness.url, token: "expired-turn", server: "sagax-desktop" },
    ) as { result?: { isError?: boolean; content?: { text?: string }[] } };
    expect(called.result?.isError).toBe(true);
    expect(called.result?.content?.[0]?.text).toMatch(/unauthorized/);
  });

  it("keeps a list from another machine unauthorized", async () => {
    const req = new EventEmitter() as IncomingMessage;
    req.socket = { remoteAddress: "203.0.113.10" } as IncomingMessage["socket"];
    req.headers = {};
    let status = 0;
    let raw = "";
    const res = {
      headersSent: false,
      writableEnded: false,
      setHeader() {},
      getHeader() { return undefined; },
      writeHead(code: number) { status = code; },
      end(data?: string) { raw = String(data ?? ""); },
    } as unknown as ServerResponse;
    const url = new URL("http://127.0.0.1/api/internal/desktop/mcp");
    await createRunInternal(() => host)(req, res, url, url.pathname, "POST", {} as never);
    expect(status).toBe(401);
    expect(raw).toContain("unauthorized");
    expect(raw).not.toContain("run_command");
  });

  it("does not list the desktop tools of a server that is not an organization server", async () => {
    const harness = await listen({ ...host, IDENTITY: { kind: "solo" } });
    close = harness.close;
    const desktop = await listed("sagax-desktop", harness.url);
    expect(desktop.result).toBeUndefined();
    expect(desktop.error?.message).toMatch(/unauthorized/);
  });
});
