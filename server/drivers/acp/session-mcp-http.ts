import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

import { HARNESS_MCP_HTTP_VERSIONS, serveMcpHttp } from "../../mcp/harness-mcp-http.ts";
import { ChatMcpClient } from "../chat-mcp-tools.ts";
import type { AcpStdioMount } from "./instance-mcp.ts";

/** Serve the resolved built-in mounts, including any Sagax permission gate
 * already wrapped around them. The engine gets a session-only bearer, and
 * never receives the proxy's environment variables over HTTP. */
export async function mountBuiltinMcpHttp(mounts: AcpStdioMount[], names: ReadonlySet<string>, active: () => boolean) {
  const builtin = mounts.filter(({ name }) => names.has(name));
  if (!builtin.length) return;
  const token = randomBytes(32).toString("hex");
  const abort = new AbortController();
  const clients = new Map<string, { client: ChatMcpClient; ready: Promise<unknown[]> }>();
  const byPath = new Map(builtin.map((mount) => [`/${mount.name}`, mount]));
  const server = createServer((req, res) => {
    const mount = byPath.get(req.url ?? "");
    if (!mount) { res.writeHead(404).end(); return; }
    void serveMcpHttp(req, res, mount.name, async (frame) => {
      const { id, method, params } = (frame ?? {}) as { id?: unknown; method?: string; params?: { protocolVersion?: string } };
      if (typeof id !== "number" && typeof id !== "string") return;
      const result = (value: unknown) => ({ jsonrpc: "2.0", id, result: value });
      const error = (code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
      if (method === "initialize") {
        const protocolVersion = HARNESS_MCP_HTTP_VERSIONS.find((version) => version === params?.protocolVersion) ?? HARNESS_MCP_HTTP_VERSIONS[0];
        return result({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: mount.name, version: "1" } });
      }
      if (method === "ping") return result({});
      if (method !== "tools/list" && method !== "tools/call") return error(-32601, "Method not found.");
      if (method === "tools/call" && !active()) return error(-32603, "The tool session has no active turn.");
      try {
        let connection = clients.get(mount.name);
        if (!connection) {
          const client = new ChatMcpClient({ ...mount, env: Object.fromEntries(mount.env.map(({ name, value }) => [name, value])) });
          connection = { client, ready: client.tools(abort.signal) };
          clients.set(mount.name, connection);
        }
        const tools = await connection.ready;
        return result(method === "tools/list" ? { tools } : await connection.client.call(method, params, abort.signal, 16 * 60_000, { keepOnRpcError: true }));
      } catch {
        return error(-32603, "The tool proxy could not complete the request.");
      }
    }, (provided) => provided.length === token.length && timingSafeEqual(Buffer.from(provided, "latin1"), Buffer.from(token)))
      .catch(() => res.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  const address = server.address() as { port: number };
  return {
    servers: mounts.map((mount) => names.has(mount.name) ? {
      name: mount.name, type: "http", url: `http://127.0.0.1:${address.port}/${mount.name}`,
      headers: [{ name: "Authorization", value: `Bearer ${token}` }],
    } : mount),
    close() {
      if (abort.signal.aborted) return;
      abort.abort();
      server.close();
      server.closeAllConnections();
      for (const { client } of clients.values()) void client.close().catch(() => {});
    },
  };
}
