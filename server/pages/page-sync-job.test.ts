import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { PublishedPages } from "./published-pages.ts";
import { PageStore } from "./page-store.ts";
import { PageSyncJob } from "./page-sync-job.ts";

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
    const path = url.split("/contents/")[1]!;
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
  const connect = vi.fn(async (_person: string) => request);
  const open = () => new PageSyncJob({ dir, pages, store, connect });
  const job = open();
  job.settings.setRepository("one", "demo/book");
  job.settings.setPageChoice("one", id, { synced: true });
  return { job, open, pages, id, other, files, store, request, connect, create };
}

it("runs for selected owners with the app closed and keeps conflicts across restarts", async () => {
  const { job, open, pages, id, files, store, connect, request } = setup();
  store.put(id, "items", { scope: "shared", by: "one", value: "private" });
  await job.tick();
  expect(connect.mock.calls).toEqual([["one"]]);
  expect(request.mock.calls.every(([url]) => url.startsWith("https://api.github.com/repos/demo/book/contents/notes/"))).toBe(true);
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
  request.mockImplementationOnce((url, init) => {
    pages.edit(id, { kind: "markdown", content: "during" });
    return normal(url, init);
  });
  await job.run("one");
  expect(pages.get(id)?.versions).toHaveLength(2);
  expect(pages.content(id, 2)).toBe("during");
  await job.run("one");
  expect(job.status("one").conflicts).toMatchObject([{ local: "during", remote: "remote" }]);
});
