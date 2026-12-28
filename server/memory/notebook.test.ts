import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { expect, it } from "vitest";
import { PersonSettingsStore } from "../people/person-settings.ts";
import { RemoteMcpClient } from "../mcp/mcp-http.ts";
import { Notebook } from "./notebook.ts";

it("reopens per owner, routes two bots to one account and stops on disconnect", async () => {
  const root = mkdtempSync(join(tmpdir(), "notebook-"));
  const notes = new Map<string, string>();
  let offline = false;
  let requests = 0;
  const server = createServer(async (req, res) => {
    requests++;
    if (offline) return res.writeHead(503).end();
    let body = "";
    for await (const chunk of req) body += chunk;
    const { id, method, params } = JSON.parse(body);
    if (id === undefined) return res.writeHead(202).end();
    const account = req.url!;
    if (params.name === "retain") notes.set(account, params.arguments.content);
    const result = method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: {} }
      : method === "tools/list" ? { tools: [{ name: "retain" }, { name: "recall" }] }
      : { content: [{ type: "text", text: notes.get(account) ?? "" }] };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error();
    const linked = new Set(["a", "b"]);
    const open = () => new Notebook(new PersonSettingsStore(root), (person) => linked.has(person) ? {
      name: "Journal", addedAt: 1,
      connect: async () => new RemoteMcpClient({ url: `http://127.0.0.1:${address.port}/${person}`, type: "http", headers: {} }, { fetch }),
    } : null, (bot) => bot.startsWith("a") ? "a" : "b");
    await open().choice("a", true);
    expect(await open().choice("a")).toMatchObject({ external: true });
    expect(await open().choice("b")).toMatchObject({ external: false });
    await open().choice("b", true);
    expect(await open().retain("a1", "t", "Blue atlas")).toBe(true);
    expect(await open().recall("a2", "t", "Which atlas?")).toContain("Blue atlas");
    expect(await open().recall("b1", "u", "Which atlas?")).not.toContain("Blue atlas");
    offline = true;
    expect(await open().retain("a2", "t", "Local note")).toBe(false);
    expect(await open().choice("a")).toMatchObject({ failed: true, external: false });
    offline = false;
    expect(await open().choice("a", true)).toMatchObject({ external: true, failed: false });
    await open().choice("b", false);
    linked.delete("a");
    const before = requests;
    expect(await open().retain("a1", "t", "Private")).toBe(false);
    expect(await open().recall("a2", "t", "Which atlas?")).toBeNull();
    expect(await open().retain("b1", "u", "Private")).toBe(false);
    expect(requests).toBe(before);
  } finally {
    server.close();
    await once(server, "close");
    rmSync(root, { recursive: true, force: true });
  }
});

it("does not let a late probe undo switching back to built-in memory", async () => {
  const root = mkdtempSync(join(tmpdir(), "notebook-"));
  try {
    const settings = new PersonSettingsStore(root);
    const book = new Notebook(settings, () => ({
      name: "Journal", addedAt: 1,
      connect: async () => ({
        initialize: async () => ({}),
        request: async () => ({ tools: [{ name: "retain" }, { name: "recall" }] }),
        close: async () => {},
      }) as unknown as RemoteMcpClient,
    }), () => "a");
    const pending = book.choice("a", true);
    await book.choice("a", false);
    await pending;
    expect(settings.get("a").notebook).toBeUndefined();
  } finally { rmSync(root, { recursive: true, force: true }); }
});
