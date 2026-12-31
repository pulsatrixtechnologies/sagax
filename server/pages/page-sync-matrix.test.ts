// Every reasonable combination of what happens to a page on both sides
// (#6453). After each pass, a version that existed before it still exists
// somewhere, unless the person chose to discard it, and "synced" is only said
// when both sides are equal.
import { createHash } from "node:crypto";
import { expect, it, vi, beforeEach } from "vitest";
import type { SyncConflict } from "../../shared/page-sync.ts";
import type { PageKind } from "../../shared/published-pages.ts";
import { PublishedPages } from "./published-pages.ts";
import { PageStore } from "./page-store.ts";
import { PageSyncJob } from "./page-sync-job.ts";

// Thousands of page stores and passes: their files live in memory.
const disk = vi.hoisted(() => ({ root: "/page-sync-matrix/", files: new Map<string, string | Buffer>(), writes: 0 }));
vi.mock("node:fs", async original => {
  const real = await original<typeof import("node:fs")>();
  // Windows joins with backslashes and may name a drive: one spelling for both.
  const key = (path: string) => path.replaceAll("\\", "/").replace(/^[A-Za-z]:/, "");
  const inside = (path: unknown): path is string => typeof path === "string" && key(path).startsWith(disk.root);
  const absent = () => Object.assign(Error("ENOENT"), { code: "ENOENT" });
  const fake = {
    existsSync: (path: string) => inside(path) ? disk.files.has(key(path)) : real.existsSync(path),
    mkdirSync: (path: string, options: object) => inside(path) ? undefined : real.mkdirSync(path, options),
    writeFileSync: (path: string, data: string, options: object) => {
      if (!inside(path)) return real.writeFileSync(path, data, options);
      disk.writes++;
      disk.files.set(key(path), data);
    },
    readFileSync: (path: string, encoding: "utf8") => {
      if (!inside(path)) return real.readFileSync(path, encoding);
      const data = disk.files.get(key(path));
      if (data === undefined) throw absent();
      return data;
    },
    statSync: (path: string) => {
      if (!inside(path)) return real.statSync(path);
      const data = disk.files.get(key(path));
      if (data === undefined) throw absent();
      return { mtimeMs: disk.writes, size: data.length, ino: 1 };
    },
    rmSync: (path: string, options: object) => {
      if (!inside(path)) return real.rmSync(path, options);
      const gone = key(path);
      for (const name of disk.files.keys()) if (name === gone || name.startsWith(gone + "/")) disk.files.delete(name);
    },
  };
  return { ...real, ...fake, default: { ...real, ...fake } };
});
vi.mock("../atomic.ts", async original => {
  const { writeFileSync } = await import("node:fs");
  const write = (path: string, data: string) => { writeFileSync(path, data); };
  return { ...await original<typeof import("../atomic.ts")>(), writeFileAtomic: write, writeFileAtomicIfChanged: write };
});
beforeEach(() => disk.files.clear());

type Side = "local" | "remote";
type Conflict = SyncConflict & { revision: string };
type Answer = "present" | "missing" | "renamed";
interface Scenario {
  kind: "markdown" | "html";
  records: boolean;
  /** The page synced once before anything changed. */
  before: boolean;
  /** Switched off while both sides change, then on again. */
  paused?: boolean;
  /** Shared data switched the other way after the changes. */
  toggled?: boolean;
  sagax: "same" | "edit" | "blank" | "format" | "rename";
  sagaxRows?: "same" | "edit" | "clear";
  doc: "same" | "edit" | "gone";
  meta: "same" | "title" | "format" | "format without document" | "gone";
  rows?: "same" | "edit" | "empty" | "gone";
  stray?: boolean;
  repository?: Answer | "emptied";
  /** GitHub stops answering at this request of the pass after the changes. */
  cut?: number;
  /** Both sides change once more while the first questions wait. */
  again?: "Sagax" | "GitHub" | "both";
  choice: Side | "none";
}

const docOf = (kind: string) => kind === "html" || kind === "design" ? "page.html" : "page.md";
const other = (kind: string): PageKind => kind === "html" ? "markdown" : "html";
const rowsKey = (text: string) => "rows " + JSON.stringify(JSON.parse(text));
function metaKey(text: string) {
  const { title, kind } = JSON.parse(text);
  return `meta ${title} ${kind}`;
}
const keyOf = (path: string, text: string) => path === "records.json" ? rowsKey(text) : path === "meta.json" ? metaKey(text) : "text " + text;

let count = 0;
async function play(scenario: Scenario) {
  const dir = disk.root + count++;
  const pages = new PublishedPages(dir, Date.now, () => true);
  const store = new PageStore(null);
  const made = pages.propose({ ownerId: "one", botId: "bot", threadId: "thread", title: "Notes", kind: scenario.kind, content: "first" });
  if (!made.ok) throw Error(made.error);
  const id = made.page.id;
  store.replaceSharedRows(id, { items: { a: "first" } }, "one", 1e6);
  const files = new Map<string, string>();
  let answer: Answer = "present";
  const shaOf = (value: string) => createHash("sha1").update(`blob ${Buffer.byteLength(value)}\0${value}`).digest("hex");
  let left = Infinity;
  const request = async (url: string, init: RequestInit): Promise<Response> => {
    if (--left < 0) throw Error("offline");
    if (answer !== "present") return new Response(null, { status: answer === "missing" ? 404 : 301 });
    const path = url.split("/contents/")[1];
    if (path === undefined) return Response.json({});
    const [, name] = path.split("/");
    if (name === undefined) {
      return files.size ? Response.json([...files].map(([entry, value]) => ({ name: entry, type: "file", sha: shaOf(value) })))
        : new Response(null, { status: 404 });
    }
    const value = files.get(name);
    if (init.method === "GET") return value === undefined ? new Response(null, { status: 404 })
      : Response.json({ type: "file", sha: shaOf(value), encoding: "base64", content: Buffer.from(value).toString("base64") });
    const body = JSON.parse(String(init.body));
    if (body.sha !== (value === undefined ? undefined : shaOf(value))) return new Response(null, { status: 409 });
    if (init.method === "DELETE") files.delete(name);
    else files.set(name, Buffer.from(body.content, "base64").toString());
    return Response.json({});
  };
  const job = new PageSyncJob({ dir, pages, store, connect: async () => request });
  job.settings.setRepository("one", "demo/book");
  job.settings.setPageChoice("one", id, { synced: true, includeRecords: scenario.records });

  const sagax = () => {
    const page = pages.get(id)!;
    const last = page.versions.at(-1)!;
    return { title: page.title ?? last.title, kind: last.kind, content: pages.content(id, last.n)!, rows: JSON.stringify(store.sharedRows(id)) };
  };
  const status = (): { conflicts: Conflict[]; state: string; error: string | null } => {
    const { conflicts, states } = job.status("one");
    return { conflicts: conflicts as Conflict[], ...states[id] };
  };
  /** The versions that live on either side now. */
  const live = () => {
    const { title, kind, content, rows } = sagax();
    return new Set([`meta ${title} ${kind}`, "text " + content, rowsKey(rows),
      ...[...files].map(([path, text]) => keyOf(path, text))]);
  };
  const kept = () => {
    const all = live();
    for (const version of pages.get(id)!.versions) {
      all.add("text " + pages.content(id, version.n)).add(`meta ${version.title} ${version.kind}`);
    }
    for (const { path, local, remote } of status().conflicts) {
      for (const text of [local, remote]) if (text !== null) all.add(keyOf(path, text));
    }
    return all;
  };
  // What both sides last shared: an edit made on one side replaces it.
  const shared = new Set<string>();
  const share = () => {
    const { title, kind, rows } = sagax();
    const metadata = files.get("meta.json");
    if (metadata && metaKey(metadata) === `meta ${title} ${kind}`) shared.add(metaKey(metadata));
    const remote = files.get("records.json");
    if (remote && rowsKey(remote) === rowsKey(rows)) shared.add(rowsKey(remote));
  };
  const trail: string[] = [];
  const say = () => JSON.stringify({ scenario, trail, sagax: sagax(), files: [...files], status: status() }, null, 1);

  async function pass(choice?: Conflict & { side: Side }) {
    share();
    const earlier = live();
    const discarded = choice?.[choice.side === "local" ? "remote" : "local"];
    const ok = await job.run("one", choice);
    trail.push(`${choice ? choice.side + " " + choice.path : "pass"}: ${ok} ${status().state} ${status().error}`);
    share();
    const now = kept();
    for (const version of earlier) {
      const chosen = discarded != null && keyOf(choice!.path, discarded) === version;
      if (!now.has(version) && !shared.has(version) && !chosen) throw Error(`Lost "${version}" ${say()}`);
    }
    if (status().state === "synced") {
      const { title, kind, content, rows } = sagax();
      const metadata = files.get("meta.json");
      const doc = docOf(kind);
      const records = files.get("records.json");
      const includes = job.settings.pageChoice("one", id).includeRecords;
      const equal = metadata && metaKey(metadata) === `meta ${title} ${kind}`
        // A deletion the person accepted is an empty version in Sagax.
        && (files.get(doc) ?? "") === content && !files.has(docOf(other(kind)))
        && (includes ? rowsKey(records ?? "{}") === rowsKey(rows) : records === undefined);
      if (!equal) throw Error("Not equal but synced " + say());
    }
    return ok;
  }

  if (scenario.before) {
    await pass();
    if (status().state !== "synced") throw Error("Never synced " + say());
  } else {
    // A folder of the same name was there first.
    files.set("meta.json", JSON.stringify({ title: "Notes", kind: scenario.kind, updatedAt: 1 }));
    files.set(docOf(scenario.kind), "old folder");
    files.set("records.json", '{"items":{"a":"old folder"}}');
  }
  if (scenario.paused) job.settings.setPageChoice("one", id, { synced: false });

  if (scenario.sagax === "rename") pages.rename(id, "Sagax title", "one");
  else if (scenario.sagax !== "same") {
    pages.edit(id, { kind: scenario.sagax === "format" ? other(scenario.kind) : scenario.kind, content: scenario.sagax === "blank" ? "" : "Sagax edit", by: "one" });
  }
  if (scenario.sagaxRows === "edit") store.replaceSharedRows(id, { items: { a: "Sagax edit" } }, "one", 1e6);
  if (scenario.sagaxRows === "clear") store.replaceSharedRows(id, {}, "one", 1e6);
  const doc = docOf(scenario.kind);
  if (scenario.doc === "edit") files.set(doc, "GitHub edit");
  if (scenario.doc === "gone") files.delete(doc);
  if (scenario.stray) files.set(docOf(other(scenario.kind)), "GitHub stray");
  if (scenario.meta === "gone") files.delete("meta.json");
  else if (scenario.meta !== "same") {
    const kind = scenario.meta === "title" ? scenario.kind : other(scenario.kind);
    files.set("meta.json", JSON.stringify({ title: "GitHub title", kind, updatedAt: 2 }));
    if (scenario.meta === "format") files.set(docOf(kind), "GitHub other format");
  }
  if (scenario.rows === "edit") files.set("records.json", '{"items":{"a":"GitHub edit"}}');
  if (scenario.rows === "empty") files.set("records.json", "{}");
  if (scenario.rows === "gone") files.delete("records.json");
  if (scenario.repository === "emptied") files.clear();
  if (scenario.paused) {
    const quiet = JSON.stringify([sagax(), [...files]]);
    await pass();
    if (JSON.stringify([sagax(), [...files]]) !== quiet) throw Error("Wrote while off " + say());
    job.settings.setPageChoice("one", id, { synced: true });
  }
  if (scenario.toggled) job.settings.setPageChoice("one", id, { includeRecords: !scenario.records });

  if (scenario.repository === "missing" || scenario.repository === "renamed") {
    answer = scenario.repository;
    const untouched = JSON.stringify(sagax());
    await pass();
    if (JSON.stringify(sagax()) !== untouched || status().error !== "repository_not_found" || status().conflicts.length) {
      throw Error("Read as a deletion " + say());
    }
    answer = "present";
  }

  if (scenario.cut !== undefined) {
    left = scenario.cut;
    if (!await pass() && status().error !== "network_error" && status().error !== "missing_document") throw Error("Silent failure " + say());
    left = Infinity;
  }
  await pass();
  await pass();
  if (scenario.again) {
    if (scenario.again !== "GitHub") pages.edit(id, { kind: sagax().kind, content: "Sagax again", by: "one" });
    if (scenario.again !== "Sagax") {
      for (const path of ["page.md", "page.html"]) if (files.has(path)) files.set(path, "GitHub again " + path);
      files.set("records.json", '{"items":{"a":"GitHub again"}}');
    }
    await pass();
  }
  if (scenario.choice === "none") return status();
  // The screen offers a side only when the server can apply it.
  for (let step = 0; step < 8 && status().conflicts.length; step++) {
    const conflict = status().conflicts[0];
    const { path, local, remote, blocked } = conflict;
    const importable = local !== null && !(path === "meta.json" && remote === null) && !blocked;
    const side = scenario.choice === "remote" && importable ? "remote" : "local";
    if (!await pass({ ...conflict, side })) throw Error("A choice failed " + say());
    if (status().conflicts.some(item => item.path === path && item.local === local && item.remote === remote)) throw Error("A choice did nothing " + say());
    if (side === "local") {
      if ((files.get(path) ?? null) !== local) throw Error("GitHub does not hold the choice " + say());
    } else {
      const { title, kind, content, rows } = sagax();
      const held = path === "meta.json" ? `meta ${title} ${kind}` : path === "records.json" ? rowsKey(rows) : "text " + content;
      const wanted = remote === null ? path === "records.json" ? "rows {}" : "text " : keyOf(path, remote);
      if (held !== wanted) throw Error("Sagax does not hold the choice " + say());
    }
  }
  await pass();
  const end = status();
  if (end.state !== "synced" && end.error !== "missing_document") throw Error("Never settled " + say());
  return end;
}

function* combine<T extends object>(axes: { [K in keyof T]: readonly T[K][] }): Generator<T> {
  const keys = Object.keys(axes) as (keyof T)[];
  function* next(at: number, current: Partial<T>): Generator<T> {
    if (at === keys.length) yield current as T;
    else for (const value of axes[keys[at]]) yield* next(at + 1, { ...current, [keys[at]]: value });
  }
  yield* next(0, {});
}

async function sweep(axes: Parameters<typeof combine<Scenario>>[0]) {
  const lost: string[] = [];
  let ran = 0;
  for (const scenario of combine<Scenario>(axes)) {
    ran++;
    await play(scenario).catch((error: Error) => lost.push(error.message));
  }
  expect(lost.length, `${lost.length} of ${ran}\n${lost.slice(0, 3).join("\n")}`).toBe(0);
  return ran;
}

const both = [true, false] as const;
const kinds = ["markdown", "html"] as const;
const choices = ["none", "local", "remote"] as const;

it("keeps every document and format", async () => {
  expect(await sweep({
    kind: kinds, records: [false], before: both, choice: choices,
    sagax: ["same", "edit", "blank", "format", "rename"],
    doc: ["same", "edit", "gone"],
    meta: ["same", "title", "format", "format without document", "gone"],
  })).toBe(900);
}, 60_000);

it("keeps shared data whichever way its setting goes", async () => {
  expect(await sweep({
    kind: ["markdown"], records: both, before: both, toggled: both, choice: choices,
    sagax: ["same"], doc: ["same"], meta: ["same"],
    sagaxRows: ["same", "edit", "clear"], rows: ["same", "edit", "empty", "gone"],
  })).toBe(288);
}, 60_000);

it("keeps everything through a pause, a stray file and a repository that is gone or emptied", async () => {
  expect(await sweep({
    kind: kinds, records: [true], before: [true], paused: both, stray: both, choice: choices,
    sagax: ["same", "edit", "format"], doc: ["same", "edit"], meta: ["same", "format"],
    repository: ["present", "missing", "renamed", "emptied"],
  })).toBe(1152);
}, 60_000);

it("keeps everything when GitHub stops answering during a pass or both sides change again", async () => {
  const axes = {
    kind: kinds, choice: choices, toggled: both, doc: ["same", "edit"], meta: ["same", "format", "gone"],
    sagax: ["same", "edit", "format"], sagaxRows: ["same", "edit"], rows: ["edit"],
  } as const;
  expect(await sweep({ ...axes, records: [true], before: [true], again: ["Sagax", "GitHub", "both"] })).toBe(1296);
  expect(await sweep({ ...axes, choice: ["local", "remote"], toggled: [false], records: [true], before: both, cut: [0, 1, 2, 3, 4, 5, 6] })).toBe(2016);
}, 60_000);
