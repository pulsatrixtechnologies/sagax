import * as fs from "node:fs";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { GithubPageFolder, type GithubRequest } from "./page-github.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { githubAuthorizedFetch } from "../github/github-connect.ts";
import { attachPageLifecycle } from "./page-lifecycle.ts";
import { PublishedPages } from "./published-pages.ts";
import { PageStore } from "./page-store.ts";
import { PageSyncJob } from "./page-sync-job.ts";

vi.mock("node:fs", async importOriginal => ({ ...await importOriginal<typeof import("node:fs")>() }));

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "page-sync-"));
  roots.push(dir);
  const pages = new PublishedPages(dir, Date.now, () => true);
  const store = new PageStore(null);
  function create(ownerId: string) {
    const made = pages.propose({ ownerId, botId: "bot", threadId: "thread", title: "Notes", kind: "markdown", content: "first" });
    if (!made.ok) throw Error(made.error);
    return made.page.id;
  }
  const id = create("one");
  const other = create("two");
  const files = new Map<string, string>();
  const request = vi.fn(async (url: string, init: RequestInit) => {
    const path = url.split("/contents/")[1];
    if (path === undefined) return Response.json({});
    const value = files.get(path);
    const sha = value === undefined ? undefined : Buffer.from(value).toString("hex");
    if (!init.method || init.method === "GET") return value === undefined ? new Response(null, { status: 404 })
      : Response.json({ type: "file", sha, encoding: "base64", content: Buffer.from(value).toString("base64") });
    const body = JSON.parse(String(init.body));
    if (body.sha !== sha) return new Response(null, { status: 409 });
    if (init.method === "DELETE") files.delete(path);
    else files.set(path, Buffer.from(body.content, "base64").toString());
    return Response.json({});
  });
  const connect = vi.fn(async (_person: string): Promise<GithubRequest | undefined> => request);
  const open = (busy?: (id: string) => boolean) => new PageSyncJob({ dir, pages, store, connect, busy });
  const job = open();
  job.settings.setRepository("one", "demo/book");
  job.settings.setPageChoice("one", id, { synced: true });
  return { job, open, pages, id, other, files, store, request, connect, create, dir };
}

it("runs for selected owners with the app closed and keeps conflicts across restarts", async () => {
  const { job, open, pages, id, files, store, connect, request } = setup();
  store.put(id, "items", { scope: "shared", by: "one", value: "private" });
  await job.tick();
  expect(connect.mock.calls).toEqual([["one"]]);
  expect(request.mock.calls.every(([url]) => url.startsWith("https://api.github.com/repos/demo/book/contents/notes"))).toBe(true);
  expect(files.get("notes/page.md")).toBe("first");
  expect(files.has("notes/records.json")).toBe(false);
  files.set("notes/page.md", "second");
  await open().tick();
  expect(pages.content(id, 2)).toBe("second");
  expect(pages.get(id)?.currentVersion).toBeNull();
  pages.edit(id, { content: "ours", kind: "markdown" });
  files.set("notes/page.md", "theirs");
  await open().tick();
  const restarted = open();
  expect(restarted.status("one").conflicts).toMatchObject([{ pageId: id, path: "page.md", local: "ours", remote: "theirs", base: "second" }]);
  expect(restarted.status("two").conflicts).toEqual([]);
  expect(files.get("notes/page.md")).toBe("theirs");
  expect(pages.content(id, 3)).toBe("ours");
});

it("syncs shared records only by choice, without touching reader data", async () => {
  const { job, files, id, store } = setup();
  store.put(id, "items", { id: "a", scope: "shared", by: "one", value: 1 });
  store.put(id, "items", { id: "b", scope: "reader", by: "two", value: 2 });
  job.settings.setPageChoice("one", id, { includeRecords: true });
  await job.run("one");
  expect(JSON.parse(files.get("notes/records.json")!)).toEqual({ items: { a: 1 } });
  files.set("notes/records.json", JSON.stringify({ items: { c: 3 } }));
  await job.run("one");
  expect(store.get(id, "items", "c", { scope: "shared", reader: "one" })).toMatchObject({ value: 3 });
  expect(store.get(id, "items", "a", { scope: "shared", reader: "one" })).toBeNull();
  expect(store.get(id, "items", "b", { scope: "reader", reader: "two" })).toMatchObject({ value: 2 });
  job.settings.setPageChoice("one", id, { includeRecords: false });
  await job.run("one");
  expect(files.has("notes/records.json")).toBe(false);
  expect(store.get(id, "items", "c", { scope: "shared", reader: "one" })).toMatchObject({ value: 3 });
});

it("ignores stale choices for other people and checks the local version again after network reads", async () => {
  const { job, id, other, pages, request, files } = setup();
  job.settings.setPageChoice("one", other, { synced: true });
  await job.run("one");
  expect(files.size).toBe(2);
  files.set("notes/page.md", "remote");
  const normal = request.getMockImplementation()!;
  request.mockImplementationOnce(normal).mockImplementationOnce((url, init) => {
    pages.edit(id, { kind: "markdown", content: "during" });
    return normal(url, init);
  });
  await job.run("one");
  expect(pages.get(id)?.versions).toHaveLength(2);
  expect(pages.content(id, 2)).toBe("during");
  await job.run("one");
  expect(job.status("one").conflicts).toMatchObject([{ local: "during", remote: "remote" }]);
});

it.each(["local", "remote"] as const)("applies only a current %s choice and reuses the folder after rename", async side => {
  const { job, pages, files, id, create, request } = setup();
  await job.tick(0);
  request.mockClear();
  await job.tick(59_999);
  expect(request).not.toHaveBeenCalled();
  const second = create("one");
  job.settings.setPageChoice("one", second, { synced: true });
  pages.rename(id, "Renamed");
  pages.edit(id, { kind: "markdown", content: "local" });
  files.set("notes/page.md", "remote");
  await job.tick(60_000);
  expect([...files.keys()].filter(name => /^notes-[\da-f]{6}\/page.md$/.test(name))).toHaveLength(1);
  expect(job.status("one").conflicts).toHaveLength(1);
  const choice = { ...job.status("one").conflicts[0], side };
  files.set("notes/page.md", "later");
  expect(await job.run("one", choice)).toBe(false);
  expect(files.get("notes/page.md")).toBe("later");
  files.set("notes/page.md", "remote");
  expect(await job.run("one", choice)).toBe(true);
  expect(job.status("one").conflicts).toEqual([]);
  expect(files.get("notes/page.md")).toBe(side);
  expect(pages.content(id, pages.get(id)!.versions.at(-1)!.n)).toBe(side);
  expect(JSON.parse(files.get("notes/meta.json")!).title).toBe("Renamed");
});

it("does not import malformed rows or overwrite data after a failed fetch", async () => {
  const { job, store, id, files, request } = setup();
  store.put(id, "items", { scope: "shared", by: "one", id: "a", value: 1 });
  job.settings.setPageChoice("one", id, { includeRecords: true });
  await job.tick();
  files.set("notes/records.json", '{"items":{"b":2,"bad key":3}}');
  expect(await job.run("one")).toBe(false);
  expect(store.sharedRows(id)).toEqual({ items: { a: 1 } });
  request.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect(await job.run("one")).toBe(false);
  expect(job.status("one").error).toBe("access_denied");
  expect(files.get("notes/records.json")).toContain("bad key");
});

it("skips disabled pages, concurrent passes and choices switched off during a read", async () => {
  const { job, id, files, connect } = setup();
  job.settings.setPageChoice("one", id, { synced: false });
  await job.tick();
  expect(connect).not.toHaveBeenCalled();
  job.settings.setPageChoice("one", id, { synced: true });
  const running = job.run("one");
  expect(await job.run("one")).toBe(false);
  job.settings.setRepository("one", null);
  await running;
  expect(files.size).toBe(0);
});

it("keeps a local edit when the remote file disappeared and allows restoring it", async () => {
  const { job, files, id, pages } = setup();
  await job.tick();
  pages.edit(id, { kind: "markdown", content: "new" });
  files.delete("notes/page.md");
  await job.run("one");
  expect(job.status("one").conflicts).toMatchObject([{ local: "new", remote: null }]);
  expect(await job.run("one", { ...job.status("one").conflicts[0], side: "local" })).toBe(true);
  expect(files.get("notes/page.md")).toBe("new");
});

it("imports a changed page kind without publishing it, and leaves unrelated files alone", async () => {
  const { job, pages, id, files } = setup();
  await job.tick();
  files.set("notes/extra", "unrelated");
  files.delete("notes/page.md");
  files.set("notes/page.html", "<p>New</p>");
  files.set("notes/meta.json", JSON.stringify({ title: "New name", kind: "html", updatedAt: 12 }));
  expect(await job.run("one")).toBe(true);
  expect(pages.content(id, 2)).toBe("<p>New</p>");
  expect(pages.get(id)).toMatchObject({ title: "New name", currentVersion: null });
  expect(await job.run("one")).toBe(true);
  expect(files.get("notes/extra")).toBe("unrelated");
  expect(files.has("new-name/page.html")).toBe(false);
  expect(pages.get(id)?.versions).toHaveLength(2);
});

it("removes both versions and choices when the account is deleted", async () => {
  const { job, pages, id, files } = setup();
  await job.tick();
  pages.edit(id, { kind: "markdown", content: "changed" });
  files.set("notes/page.md", "elsewhere");
  await job.run("one");
  expect(job.status("one").conflicts).toHaveLength(1);
  pages.forgetPerson("one");
  expect(job.settings.get("one")).toEqual({ pages: {}, repository: null });
  expect(job.status("one").conflicts).toEqual([]);
});

it("rejects a choice from before a background refresh replaced the conflict", async () => {
  const { job, pages, files, id } = setup();
  await job.tick();
  pages.edit(id, { kind: "markdown", content: "ours" });
  files.set("notes/page.md", "first remote");
  await job.run("one");
  const choice = { ...job.status("one").conflicts[0], side: "local" as const };
  files.set("notes/page.md", "second remote");
  await job.run("one");
  expect(await job.run("one", choice)).toBe(false);
  expect(files.get("notes/page.md")).toBe("second remote");
  expect(job.status("one").states[id]).toEqual({ state: "conflict", error: "stale_choice" });
});

it("pulls consecutive remote edits without treating local formatting as an edit", async () => {
  const { job, open, pages, files, id, store } = setup();
  job.settings.setPageChoice("one", id, { includeRecords: true });
  await job.tick();
  for (const n of [1, 2]) {
    files.set("notes/records.json", JSON.stringify({ items: { a: n } }));
    files.set("notes/meta.json", JSON.stringify({ title: "Title " + n, kind: "markdown", updatedAt: n }));
    expect(await open().run("one")).toBe(true);
    expect(job.status("one").conflicts).toEqual([]);
    expect(pages.get(id)?.title).toBe("Title " + n);
    expect(store.sharedRows(id)).toEqual({ items: { a: n } });
  }
});

it.each(["local", "remote"] as const)("waits for an explicit %s choice before applying a records deletion", async side => {
  const { job, open, files, id, store } = setup();
  store.put(id, "items", { id: "a", scope: "shared", by: "one", value: 1 });
  job.settings.setPageChoice("one", id, { includeRecords: true });
  await job.tick();
  files.delete("notes/records.json");
  await job.run("one");
  const status = open().status("one");
  expect(status.states[id].state).toBe("conflict");
  expect(status.conflicts).toMatchObject([{ path: "records.json", remote: null }]);
  const original = { items: { a: 1 } };
  expect(store.sharedRows(id)).toEqual(original);
  expect(await job.run("one", { ...status.conflicts[0], side })).toBe(true);
  await open().tick();
  expect(store.sharedRows(id)).toEqual(side === "local" ? original : {});
  expect(files.has("notes/records.json")).toBe(side === "local");
  expect(job.status("one").states[id].state).toBe("synced");
});

it("keeps both copies safe when a folder or the local page disappears", async () => {
  const { job, open, files, id, pages, request } = setup();
  await job.tick();
  const saved = new Map(files);
  files.clear();
  expect(await job.run("one")).toBe(true);
  expect(open().status("one").states[id]).toEqual({ state: "conflict", error: null });
  expect(open().status("one").conflicts.map(item => item.path).sort()).toEqual(["meta.json", "page.md"]);
  expect(pages.content(id, 1)).toBe("first");
  expect(files.size).toBe(0);
  saved.forEach((content, path) => files.set(path, content));
  pages.remove(id);
  request.mockClear();
  await open().tick();
  expect(request).not.toHaveBeenCalled();
  expect(files).toEqual(saved);
});

it("rejects paths outside managed files before any request", async () => {
  const { request } = setup();
  for (const folder of ["..", "../outside", "a\\b", "%2e%2e"]) {
    expect(() => new GithubPageFolder(request, "demo/book", folder, () => true)).toThrow();
  }
  const repo = new GithubPageFolder(request, "demo/book", "notes", () => true);
  await expect(repo.writeFile("notes", "../page.md", "test")).rejects.toThrow();
  await expect(repo.load([".."])).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});

it("retries a broken HTTP upload, isolates connections and never returns provider errors", async () => {
  const { job, open, pages, files, id, other, connect, request } = setup();
  const origin = "https://api.github.com";
  const seen = new Set<string>();
  let interrupt = true;
  let denied = false;
  const server = createServer(async (req, res) => {
    const path = req.url!;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const who = path.startsWith("/repos/demo/book/") ? "one" : "two";
    if (req.headers.authorization !== "Bearer sample-" + who) {
      res.writeHead(401).end();
      return;
    }
    seen.add(who);
    if (denied) {
      res.writeHead(403).end("sample-one");
      return;
    }
    if (interrupt && req.method === "PUT" && path.endsWith("/page.md")) {
      req.socket.destroy();
      return;
    }
    const response = await request(origin + path.replace("/contents/notes/", "/contents/" + who + "/"), {
      method: req.method, body: Buffer.concat(chunks).toString(),
    });
    res.writeHead(response.status).end(await response.text());
  });
  const logs = (["log", "warn", "error", "info", "debug"] as const).map(method => vi.spyOn(console, method).mockImplementation(() => {}));
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("Missing address");
    const localFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (!url.startsWith(origin + "/repos/")) throw Error("Unexpected endpoint");
      return fetch("http://" + address.address + ":" + address.port + new URL(url).pathname, init);
    };
    connect.mockImplementation(async person => githubAuthorizedFetch("sample-" + person, localFetch));
    await job.tick();
    expect([...files.keys()]).toEqual(["one/meta.json"]);
    expect(open().status("one").states[id].error).toBe("network_error");
    interrupt = false;
    job.settings.setRepository("two", "demo/second");
    job.settings.setPageChoice("two", other, { synced: true });
    await open().tick();
    expect(seen).toEqual(new Set(["one", "two"]));
    expect(files.get("one/page.md")).toBe("first");
    expect(files.get("two/page.md")).toBe("first");
    files.set("one/page.md", "updated");
    expect(await job.run("one")).toBe(true);
    expect(pages.content(id, 2)).toBe("updated");
    expect(pages.content(other, 1)).toBe("first");
    denied = true;
    expect(await job.run("one")).toBe(false);
    expect(job.status("one").error).toBe("access_denied");
    connect.mockRejectedValueOnce(Error("sample-one"));
    expect(await job.run("one")).toBe(false);
    expect(JSON.stringify(job.status("one"))).not.toContain("sample-one");
    connect.mockResolvedValueOnce(undefined);
    expect(await job.run("one")).toBe(false);
    expect(open().status("one").error).toBe("github_disconnected");
    expect(job.status("two").error).toBeNull();
    expect(logs.flatMap(log => log.mock.calls).flat().some(value => String(value).includes("sample-"))).toBe(false);
  } finally {
    for (const log of logs) log.mockRestore();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it.each([true, false])("keeps the original folder and base after a failed switch (rename %s)", async rename => {
  const { job, id, pages, request, files, open } = setup();
  await job.tick();
  if (rename) pages.rename(id, "Plan", "one");
  else pages.edit(id, { kind: "markdown", content: "ours" });
  job.settings.setRepository("one", "demo/typo");
  request.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect(await job.run("one")).toBe(false);
  expect(job.status("one").states[id].state).toBe("error");
  job.settings.setRepository("one", "demo/book");
  if (rename) files.set("notes/page.md", "remote");
  expect(await open().run("one")).toBe(true);
  expect(files.has("plan/page.md")).toBe(false);
  expect(files.get("notes/page.md")).toBe(rename ? "remote" : "ours");
  expect(pages.content(id, 2)).toBe(rename ? "remote" : "ours");
  expect(job.status("one").states[id].state).toBe("synced");
});

it.each([true, false])("isolates unreadable state (selected %s)", async synced => {
  const { job, id, create, dir, files, pages } = setup();
  const broken = create("one");
  pages.rename(broken, "Broken", "one");
  job.settings.setPageChoice("one", broken, { synced });
  await job.tick();
  writeFileSync(join(dir, "published-pages", broken, "sync.json"), "{");
  files.set("notes/page.md", "changed");
  await job.run("one");
  expect(pages.content(id, 2)).toBe("changed");
  expect(job.status("one").states[broken].state).toBe("error");
  expect(job.status("one").states[id].state).toBe("synced");
});

it("reports a busy page without blaming the repository", async () => {
  const { open, id, files } = setup();
  const held = open(() => true);
  await held.tick();
  expect(held.status("one").states[id]).toEqual({ state: "busy", error: null });
  expect(files.size).toBe(0);
  await held.run("one");
  expect(await open().run("one")).toBe(true);
  expect(files.get("notes/page.md")).toBe("first");
});

it("recognizes a missing repository on upload", async () => {
  const { job, request } = setup();
  request.mockImplementation(async () => new Response(null, { status: 404 }));
  await job.tick();
  expect(job.status("one").error).toBe("repository_not_found");
});

it("retains a pending deletion across a failed repository switch", async () => {
  const { job, files, id, store, request, open } = setup();
  store.put(id, "items", { id: "a", scope: "shared", by: "one", value: 1 });
  job.settings.setPageChoice("one", id, { includeRecords: true });
  await job.tick();
  files.delete("notes/records.json");
  await job.run("one");
  const pending = job.status("one").conflicts;
  expect(pending).toHaveLength(1);
  job.settings.setRepository("one", "demo/typo");
  request.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect(await job.run("one")).toBe(false);
  job.settings.setRepository("one", "demo/book");
  expect(open().status("one").conflicts).toEqual(pending);
});

it.each(["local", "remote"] as const)("offers the %s choice for a missing document", async side => {
  const { open, job, files, id, pages } = setup();
  await job.tick();
  files.delete("notes/page.md");
  await job.run("one");
  const status = open().status("one");
  expect(status.conflicts).toMatchObject([{ path: "page.md", local: "first", remote: null }]);
  expect(await job.run("one", { ...status.conflicts[0], side })).toBe(true);
  await open().tick();
  expect(files.has("notes/page.md")).toBe(side === "local");
  if (side === "remote") expect(pages.content(id, 2)).toBe("");
  expect(pages.content(id, 1)).toBe("first");
  expect(job.status("one").conflicts).toEqual([]);
});

it.each(["local", "remote"] as const)("requires the %s choice for empty shared records", async side => {
  const { job, files, id, store, open } = setup();
  store.put(id, "items", { id: "a", scope: "shared", by: "one", value: 1 });
  job.settings.setPageChoice("one", id, { includeRecords: true });
  await job.tick();
  files.set("notes/records.json", "{}");
  await job.run("one");
  expect(store.sharedRows(id)).toEqual({ items: { a: 1 } });
  const choice = open().status("one").conflicts[0];
  expect(choice.remote).toBe("{}");
  expect(await job.run("one", { ...choice, side })).toBe(true);
  await open().tick();
  const expected = side === "local" ? { items: { a: 1 } } : {};
  expect(store.sharedRows(id)).toEqual(expected);
  expect(JSON.parse(files.get("notes/records.json")!)).toEqual(expected);
  expect(job.status("one").states[id].state).toBe("synced");
});

it.each(["records.json", "page.md"])("preserves a GitHub edit to inactive %s across retries", async path => {
  const { job, files, id, pages, store, open } = setup();
  const records = path === "records.json";
  job.settings.setPageChoice("one", id, { includeRecords: records });
  await job.run("one");
  const remote = records ? '{"items":{"a":3}}' : "remote";
  files.set("notes/" + path, remote);
  if (records) {
    store.put(id, "items", { id: "a", scope: "shared", by: "one", value: 2 });
    await job.run("one");
    job.settings.setPageChoice("one", id, { includeRecords: false });
  } else pages.edit(id, { kind: "html", content: "<p>local</p>" });
  await job.run("one");
  const choice = job.status("one").conflicts.find(item => item.path === path)!;
  expect(choice.local).toBeNull();
  expect.soft(await job.run("one", { ...choice, side: "remote" })).toBe(false);
  expect.soft(job.status("one").states[id].error).toBe("inactive_file");
  await open().tick();
  expect.soft(files.get("notes/" + path)).toBe(remote);
  expect(job.status("one").states[id].state).toBe("conflict");
  if (records) expect(store.sharedRows(id)).toEqual({ items: { a: 2 } });
  expect(await job.run("one", { ...choice, side: "local" })).toBe(true);
  expect(files.has("notes/" + path)).toBe(false);
});

it.each(["metadata", "folder", "renamed page"])("offers restoration after deleting the %s", async scenario => {
  const { job, files, id, pages, open } = setup();
  await job.tick();
  files.delete("notes/meta.json");
  if (scenario === "folder") files.clear();
  if (scenario === "renamed page") pages.rename(id, "New title", "one");
  await job.run("one");
  const meta = job.status("one").conflicts.find(item => item.path === "meta.json");
  expect(meta).toMatchObject({ remote: null });
  expect(await job.run("one", { ...meta!, side: "remote" })).toBe(false);
  expect(job.status("one").states[id].error).toBe("missing_metadata");
  expect(files.has("notes/meta.json")).toBe(false);
  expect(await job.run("one", { ...meta!, side: "local" })).toBe(true);
  expect(files.has("notes/meta.json")).toBe(true);
  for (const item of job.status("one").conflicts) expect(await job.run("one", { ...item, side: "local" })).toBe(true);
  await open().tick();
  expect(files.get("notes/page.md")).toBe("first");
  expect(job.status("one").states[id].state).toBe("synced");
});

const html = JSON.stringify({ title: "Notes", kind: "html", updatedAt: 1 });

it.each([404, 301])("does not read a repository that answers %s as deleted files", async status => {
  const { job, open, id, store, request, pages } = setup();
  store.put(id, "items", { id: "a", scope: "shared", by: "one", value: 1 });
  job.settings.setPageChoice("one", id, { includeRecords: true });
  await job.tick();
  const normal = request.getMockImplementation()!;
  request.mockImplementation(async () => new Response(null, { status }));
  expect(await job.run("one")).toBe(false);
  expect(open().status("one")).toMatchObject({ conflicts: [], states: { [id]: { state: "error", error: "repository_not_found" } } });
  expect(store.sharedRows(id)).toEqual({ items: { a: 1 } });
  expect(pages.get(id)?.versions).toHaveLength(1);
  request.mockImplementation(normal);
  expect(await open().run("one")).toBe(true);
  expect(job.status("one").states[id].state).toBe("synced");
});

it.each(["local", "remote"] as const)("keeps the GitHub document of a conflicting format until the %s choice", async side => {
  const { job, open, id, files, pages } = setup();
  await job.tick();
  files.set("notes/meta.json", html);
  files.set("notes/page.html", "<p>GitHub</p>");
  pages.edit(id, { kind: "markdown", content: "ours" });
  await job.run("one");
  await open().run("one");
  expect(files.get("notes/page.html")).toBe("<p>GitHub</p>");
  const [meta, ...rest] = job.status("one").conflicts;
  expect(meta.path).toBe("meta.json");
  expect(rest).toEqual([]);
  expect(await job.run("one", { ...meta, side })).toBe(true);
  await open().run("one");
  expect(files.get("notes/page.html")).toBe("<p>GitHub</p>");
  const last = pages.get(id)!.versions.at(-1)!;
  expect(pages.content(id, last.n)).toBe(side === "remote" ? "<p>GitHub</p>" : "ours");
  expect(pages.content(id, 2)).toBe("ours");
  // The version Sagax never held waits for its own choice.
  expect(job.status("one").conflicts).toMatchObject(side === "remote" ? [] : [{ path: "page.html", local: null, remote: "<p>GitHub</p>" }]);
  expect(job.status("one").states[id].state).toBe(side === "remote" ? "synced" : "conflict");
});

it("keeps the document of another format in a repository connected later", async () => {
  const { job, open, id, files } = setup();
  files.set("notes/meta.json", html);
  files.set("notes/page.html", "<p>Old</p>");
  await job.run("one");
  await open().run("one");
  expect(files.get("notes/page.html")).toBe("<p>Old</p>");
  expect(job.status("one").states[id].state).toBe("conflict");
});

it("keeps a page.md edited on GitHub during a format change", async () => {
  const { job, open, id, files, pages } = setup();
  await job.tick();
  files.set("notes/meta.json", html);
  files.set("notes/page.html", "<p>New</p>");
  files.set("notes/page.md", "last edit");
  await job.run("one");
  expect(job.status("one").states[id].state).toBe("conflict");
  await open().run("one");
  expect(files.get("notes/page.md")).toBe("last edit");
  expect(pages.content(id, 2)).toBe("<p>New</p>");
  const [left] = job.status("one").conflicts;
  expect(left).toMatchObject({ path: "page.md", local: null, remote: "last edit" });
  expect(await job.run("one", { ...left, side: "local" })).toBe(true);
  expect(files.has("notes/page.md")).toBe(false);
  expect(job.status("one").states[id].state).toBe("synced");
});

it.each(["edit", "deletion"])("accepts the meta.json choice right after keeping the page.md %s", async kind => {
  const { job, id, files, pages } = setup();
  await job.tick();
  pages.rename(id, "Ours", "one");
  pages.edit(id, { kind: "markdown", content: "ours" });
  if (kind === "edit") files.set("notes/page.md", "theirs");
  else files.delete("notes/page.md");
  files.set("notes/meta.json", JSON.stringify({ title: "Theirs", kind: "markdown", updatedAt: 1 }));
  await job.run("one");
  const pick = (path: string) => job.status("one").conflicts.find(item => item.path === path)!;
  expect(await job.run("one", { ...pick("page.md"), side: "remote" })).toBe(true);
  expect(await job.run("one", { ...pick("meta.json"), side: "remote" })).toBe(true);
  expect(pages.get(id)?.title).toBe("Theirs");
  expect(job.status("one").states[id].state).toBe("synced");
});

it.each(["meta.json", "page.md"])("asks nothing about its own upload when the page changes while sending %s", async during => {
  vi.useFakeTimers({ toFake: ["Date"], now: 1_000 });
  const { job, pages, files, id, request } = setup();
  await job.run("one");
  vi.setSystemTime(5_000);
  pages.edit(id, { kind: "markdown", content: "second" });
  const normal = request.getMockImplementation()!;
  let edited = false;
  request.mockImplementation((url, init) => {
    if (init.method === "PUT" && url.endsWith(during) && !edited) {
      edited = true;
      vi.setSystemTime(9_000);
      pages.edit(id, { kind: "markdown", content: "third" });
    }
    return normal(url, init);
  });
  await job.run("one");
  await job.run("one");
  vi.useRealTimers();
  expect(edited).toBe(true);
  expect(job.status("one")).toMatchObject({ conflicts: [], states: { [id]: { state: "synced", error: null } } });
  expect(files.get("notes/page.md")).toBe("third");
});

it("asks nothing when only the date of meta.json differs", async () => {
  const { job, pages, files, id } = setup();
  await job.run("one");
  pages.edit(id, { kind: "markdown", content: "second" });
  const metadata = JSON.parse(files.get("notes/meta.json")!);
  files.set("notes/meta.json", JSON.stringify({ ...metadata, updatedAt: 1 }));
  await job.run("one");
  expect(job.status("one").conflicts).toEqual([]);
  expect(files.get("notes/page.md")).toBe("second");
  pages.rename(id, "Ours");
  files.set("notes/meta.json", JSON.stringify({ ...metadata, title: "Theirs", updatedAt: 2 }));
  await job.run("one");
  expect(job.status("one").conflicts).toMatchObject([{ path: "meta.json" }]);
});

it("reads pending as soon as the page or its shared data changes in Sagax", async () => {
  const { job, pages, store, id } = setup();
  const state = () => job.status("one").states[id].state;
  const settle = async () => {
    await job.run("one");
    expect(state()).toBe("synced");
  };
  await settle();
  pages.edit(id, { kind: "markdown", content: "second" });
  expect(state()).toBe("pending");
  await settle();
  pages.rename(id, "Renamed");
  expect(state()).toBe("pending");
  await settle();
  store.put(id, "items", { scope: "shared", by: "one", id: "a", value: 1 });
  expect(state()).toBe("synced");
  job.settings.setPageChoice("one", id, { includeRecords: true });
  expect(state()).toBe("pending");
  await settle();
  store.put(id, "items", { scope: "shared", by: "one", id: "a", value: 2 });
  expect(state()).toBe("pending");
});

it.each(["{broken", "[]", '{"items":[]}', '{"bad name!":{}}'])("does not offer shared data it cannot import (%s)", async remote => {
  const { job, store, id, files } = setup();
  store.put(id, "items", { scope: "shared", by: "one", id: "a", value: 1 });
  job.settings.setPageChoice("one", id, { includeRecords: true });
  await job.run("one");
  store.put(id, "items", { scope: "shared", by: "one", id: "a", value: 2 });
  files.set("notes/records.json", remote);
  await job.run("one");
  expect(job.status("one").conflicts).toMatchObject([{ path: "records.json", remote, blocked: "invalid_file" }]);
  files.set("notes/records.json", '{"items":{"a":3}}');
  await job.run("one");
  expect(job.status("one").conflicts[0]).not.toHaveProperty("blocked");
});

it("syncs on a one-person server and says whether GitHub is connected there only", async () => {
  const { dir, files, request, job: organization } = setup();
  const pages = new PublishedPages(join(dir, "solo"), Date.now, () => false);
  const made = pages.propose({ botId: "bot", threadId: "thread", title: "Alone", kind: "markdown", content: "first" });
  if (!made.ok) throw Error(made.error);
  let connection = false;
  const job = new PageSyncJob({ dir: join(dir, "solo"), pages, store: new PageStore(null),
    connect: async () => connection ? request : undefined, connected: async () => connection });
  job.settings.setRepository("local", "demo/book");
  job.settings.setPageChoice("local", made.page.id, { synced: true });
  await job.tick(0);
  expect(await job.screen("local")).toMatchObject({ github: "none", error: "github_disconnected" });
  connection = true;
  await job.tick(60_000);
  expect(await job.screen("local")).toMatchObject({ github: "connected", states: { [made.page.id]: { state: "synced" } } });
  expect(files.get("alone/page.md")).toBe("first");
  expect(await organization.screen("one")).not.toHaveProperty("github");
});

it.each([true, false])("reports a token GitHub refused on a one-person server only (organization %s)", async organization => {
  const dir = mkdtempSync(join(tmpdir(), "page-sync-"));
  roots.push(dir);
  const person = organization ? "one" : "local";
  const pages = new PublishedPages(dir, Date.now, () => organization);
  const made = pages.propose({ ...(organization ? { ownerId: "one" } : {}), botId: "bot", threadId: "thread", title: "Notes", kind: "markdown", content: "first" });
  if (!made.ok) throw Error(made.error);
  const githubRefused = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 401 })));
  try {
    const { pageSync } = attachPageLifecycle(dir, { onChange: () => () => {} }, pages, () => true, undefined, {
      freshPersonGithub: async () => ({ token: "test-token" }), localPrincipalId: () => "operator",
      pageOwnerActive: () => true, githubAccepted: async () => !githubRefused.mock.calls.length, githubRefused,
    });
    pageSync.settings.setRepository(person, "demo/book");
    pageSync.settings.setPageChoice(person, made.page.id, { synced: true });
    await pageSync.run(person);
    expect(pageSync.status(person).error).toBe("access_denied");
    expect(githubRefused.mock.calls).toEqual(organization ? [] : [["operator", "test-token"]]);
    expect((await pageSync.screen(person) as { github?: string }).github).toBe(organization ? undefined : "none");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("reuses the first repository folder across a rename and a successful switch", async () => {
  const { job, files, pages, id, open } = setup();
  await job.tick();
  const first = new Map(files);
  files.clear();
  job.settings.setRepository("one", "demo/other");
  pages.rename(id, "Updated", "one");
  expect(await job.run("one")).toBe(true);
  files.clear();
  for (const [name, value] of first) files.set(name, value);
  files.set("notes/page.md", "edited remotely");
  job.settings.setRepository("one", "demo/book");
  expect(await open().run("one")).toBe(true);
  expect(pages.content(id, 2)).toBe("edited remotely");
  expect(files.has("updated/page.md")).toBe(false);
});

it("reports a transient checkpoint read failure without moving or rewriting the file", async () => {
  const { job, dir, id } = setup();
  await job.tick();
  const path = join(dir, "published-pages", id, "sync.json");
  const read = fs.readFileSync;
  const original = read(path, "utf8");
  const spy = vi.spyOn(fs, "readFileSync").mockImplementation((file, options) => {
    if (file === path) throw Object.assign(new Error("Too many open files"), { code: "EMFILE" });
    return read(file, options);
  });
  try {
    await job.retry("one");
    expect(spy).toHaveBeenCalledWith(path, "utf8");
  } finally {
    spy.mockRestore();
  }
  expect(fs.readdirSync(join(dir, "published-pages", id)).filter(name => name.startsWith("sync.json"))).toEqual(["sync.json"]);
  expect(read(path, "utf8")).toBe(original);
  expect(job.status("one").states[id].error).toBe("sync_failed");
  expect(await job.run("one")).toBe(true);
  expect(job.status("one").states[id].error).toBeNull();
});

it.each(["{", "null", "{}"])("starts again on explicit retry with a broken checkpoint (%s) and preserves competing edits", async content => {
  const { job, files, dir, id } = setup();
  await job.tick();
  writeFileSync(join(dir, "published-pages", id, "sync.json"), content);
  files.set("notes/page.md", "remote");
  await job.retry("one");
  expect(fs.readdirSync(join(dir, "published-pages", id)).some(name => name.startsWith("sync.json.broken-"))).toBe(true);
  expect(job.status("one").conflicts).toMatchObject([{ path: "page.md", remote: "remote", local: "first" }]);
  expect(files.get("notes/page.md")).toBe("remote");
});

it.each([
  [429, {}], [403, { "retry-after": "30" }], [403, { "x-ratelimit-remaining": "0" }],
] as const)("recognizes a rate limit (%s, %j)", async (status, headers) => {
  const { job, request } = setup();
  request.mockResolvedValueOnce(new Response(null, { status, headers }));
  await job.run("one");
  expect(job.status("one").error).toBe("rate_limited");
});

it("uploads a restored import when shared data changes back during upload", async () => {
  const { job, files, id, store, request, open } = setup();
  const put = (value: number) => store.put(id, "items", { id: "a", scope: "shared", by: "one", value });
  job.settings.setPageChoice("one", id, { includeRecords: true });
  await job.tick();
  files.set("notes/records.json", '{"items":{"a":1}}');
  await job.run("one");
  expect(store.sharedRows(id)).toEqual({ items: { a: 1 } });
  put(2);
  let during: string[] = [];
  const normal = request.getMockImplementation()!;
  request.mockImplementation(async (url, init) => {
    const response = await normal(url, init);
    if (init.method === "PUT" && url.endsWith("/records.json")) {
      put(1);
      during = [job, open()].map(reader => reader.status("one").states[id].state);
    }
    return response;
  });
  await job.run("one");
  expect(JSON.parse(files.get("notes/records.json")!)).toEqual({ items: { a: 2 } });
  expect(during).toEqual(["pending", "pending"]);
  expect(open().status("one").states[id].state).not.toBe("synced");
  request.mockImplementation(normal);
  await open().run("one");
  expect(job.status("one").states[id].state).toBe("synced");
  expect(JSON.parse(files.get("notes/records.json")!)).toEqual({ items: { a: 1 } });
});
