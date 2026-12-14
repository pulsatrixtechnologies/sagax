import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { normalizeEndpointBase } from "../../shared/desktop-local-models.ts";
import { fetchLocalModel } from "./local-model-fetch.ts";

describe("local model destinations", () => {
  it("requires complete address literals for private prefixes", () => {
    for (const name of ["10.example.test", "192.168.example.test", "172.16.example.test", "127.example.test"]) {
      expect(normalizeEndpointBase(`http://${name}:9001/v1`, true)).toBeNull();
    }
  });

  it("pins the validated address and disables redirects even if the caller would follow them", async () => {
    const send = vi.fn(async () => new Response());
    const resolve = vi.fn(async () => [{ address: "127.0.0.1", family: 4 }]);
    await fetchLocalModel("http://demo.local:9001/v1/models", { redirect: "follow" }, send, resolve);
    expect(resolve).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith("http://127.0.0.1:9001/v1/models", { redirect: "error" });
  });

  // A .local host can advertise link-local IPv6 alongside private IPv4.
  // Only the pinned answer receives the request, so other answers cannot veto it.
  it.each(["10.0", "172.16", "192.168"])("skips link-local IPv6 and pins the first eligible %s address", async (prefix) => {
    const privateAddress = `${prefix}.0.7`;
    const send = vi.fn(async () => new Response());
    const resolve = vi.fn(async () => [
      { address: "fe80::1", family: 6 },
      { address: privateAddress, family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]);
    await fetchLocalModel("http://demo.local:9001/v1/models", {}, send, resolve);
    expect(resolve).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(`http://${privateAddress}:9001/v1/models`, { redirect: "error" });
  });

  it("pins eligible IPv6 even when another answer is public", async () => {
    const send = vi.fn(async () => new Response());
    const resolve = async () => [{ address: "::1", family: 6 }, { address: "203.0.113.1", family: 4 }];
    await fetchLocalModel("http://demo.local:9001/v1/messages", {}, send, resolve);
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith("http://[::1]:9001/v1/messages", { redirect: "error" });
  });

  it.each([
    ["public", [{ address: "203.0.113.1", family: 4 }, { address: "2001:db8::1", family: 6 }]],
    ["link-local", [{ address: "fe80::1", family: 6 }]],
  ] as const)("sends nothing for %s answers only", async (_, answers) => {
    const send = vi.fn(async () => new Response());
    const resolve = async () => [...answers];
    await expect(fetchLocalModel("http://demo.local:9001/v1/messages", {}, send, resolve))
      .rejects.toThrow("Invalid local model destination");
    expect(send).not.toHaveBeenCalled();
  });

  it("stops at the first redirect on a real loopback connection", async () => {
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(req.url ?? "");
      if (req.url === "/v1/models") res.writeHead(302, { location: "/other" });
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const socket = server.address();
      if (!socket || typeof socket === "string") throw new Error("missing port");
      await expect(fetchLocalModel(`http://localhost:${socket.port}/v1/models`, {})).rejects.toThrow();
      expect(seen).toEqual(["/v1/models"]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
