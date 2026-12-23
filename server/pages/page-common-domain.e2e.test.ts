// The common domain of link-shared pages (#6380) through the real server
// (server/index.ts wiring), with a second host name: the page's address, its
// wrapper and reader files there, and a bot reading that address back.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { verificationServerArgs, verificationServerEnvironment } from "../../scripts/control-omb.ts";
import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { freePortBlock } from "../testing/ports.ts";
import { PublishedPages } from "./published-pages.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

it("serves a link-shared page under the pages domain, and lets its bot read that address", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "sagax-common-e2e-"));
  const staticDir = join(dataDir, "ui");
  mkdirSync(join(staticDir, "assets"), { recursive: true });
  writeFileSync(join(staticDir, "assets", "page-reader-1a2b.js"), "export {};");
  const dump = join(dataDir, "dump.json");
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({ instances: { claude: { driver: "claudeAgent", displayName: "Fixture", config: { cli: join(ROOT, "server/testing/fake-claude-cli.ts") } } } }));
  const port = await freePortBlock([0, 1]);
  const appHost = `app.example.test:${port}`;
  const pagesHost = `pages.example.test:${port}`;
  const env = {
    ...verificationServerEnvironment(process.env, dataDir, port),
    FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_DUMP: dump, SAGAX_STATIC_DIR: staticDir,
    SAGAX_PUBLIC_URL: `http://${appHost}`, SAGAX_PAGES_ORIGIN: `http://${pagesHost}`, SAGAX_PAGES_PUBLIC_LINKS: "1",
  };
  const child = spawn(process.execPath, verificationServerArgs(env), { cwd: ROOT, env, stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  const api = async (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() as any };
  };
  const onPagesHost = (path: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, headers: { host: pagesHost } }, (res) => {
      let body = "";
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode!, body }));
    }).on("error", reject).end();
  });
  try {
    await expect.poll(async () => (await fetch(`${base}/api/health`).catch(() => null))?.ok ?? false, { timeout: 90_000, interval: 200 }).toBe(true);
    const made = await api("/api/bots", "POST", { name: "Nimbus" });
    expect(made.status).toBe(201);
    const { bot } = made.body as { bot: { id: string; threadId: string } };
    const pages = new PublishedPages(dataDir);
    const proposed = pages.propose({ botId: bot.id, threadId: bot.threadId, title: "Rapport", kind: "html", content: "<p>Bonjour</p>" });
    if (!proposed.ok) throw new Error(proposed.error);
    const id = proposed.page.id;
    expect((await api(`/api/pages/${id}/publish`, "POST", { version: 1, access: "link", expiresAt: null })).status).toBe(200);
    const named = await api(`/api/pages/${id}`, "PATCH", { slug: "rapport" });
    expect(named.body.page.url).toBe(`http://${pagesHost}/pages/view/rapport`);

    const wrapper = await onPagesHost("/pages/view/rapport");
    expect(wrapper.status).toBe(200);
    expect(wrapper.body).toContain(`http://${pagesHost}/pages/frame/`);
    expect((await onPagesHost("/assets/page-reader-1a2b.js")).body).toBe("export {};");
    expect((await onPagesHost("/api/pages")).status).toBe(404);

    // the bot, in a running turn, reads the pasted address
    expect((await api(`/api/bots/${bot.id}/messages`, "POST", { text: "hello" })).status).toBeLessThan(300);
    await expect.poll(() => existsSync(dump), { timeout: 30_000 }).toBe(true);
    let token = "";
    await expect.poll(() => {
      try { token = JSON.parse(readFileSync(dump, "utf8")).mcpConfig.mcpServers.agents.env.SAGAX_COMMS_TOKEN; } catch { /* still being written */ }
      return token;
    }, { timeout: 15_000 }).not.toBe("");
    const read = await api("/api/internal/page-comments", "POST", { action: "source", page_id: named.body.page.url }, { authorization: `Bearer ${token}` });
    expect(read.body).toMatchObject({ pageId: id });
  } finally {
    await waitForExit(child, { signal: "SIGTERM" });
    await removeTempDir(dataDir);
  }
}, 180_000);
