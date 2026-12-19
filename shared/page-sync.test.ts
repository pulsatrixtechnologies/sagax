// The pages sync engine against a fake remote repository (#6453, Lot 3):
// push, pull, the hash comparison, the conflict record, and the
// records-excluded default.
import { describe, expect, it } from "vitest";

import { assignPageFolders, pageContentHash, pageFolderFiles, pageFolderName, pullPage, pushPage, type PageFolder, type PageRemoteRepository, type PageSyncState, type SyncablePage } from "./page-sync";

/** The fake remote: folders of files in memory, with every write recorded. */
function fakeRepository(seed: Record<string, PageFolder> = {}): PageRemoteRepository & { writes: string[]; files: Map<string, Map<string, string>> } {
  const files = new Map<string, Map<string, string>>();
  for (const [folder, folderFiles] of Object.entries(seed)) files.set(folder, new Map(Object.entries(folderFiles)));
  const writes: string[] = [];
  const repo: PageRemoteRepository = {
    async listFolders() { return [...files.keys()].sort(); },
    async listFiles(folder) { return [...(files.get(folder) ?? new Map<string, string>()).keys()].sort(); },
    async readFile(folder, path) { return files.get(folder)?.get(path) ?? null; },
    async writeFile(folder, path, content) {
      writes.push(`+${folder}/${path}`);
      let folderFiles = files.get(folder);
      if (!folderFiles) { folderFiles = new Map(); files.set(folder, folderFiles); }
      folderFiles.set(path, content);
    },
    async removeFile(folder, path) { writes.push(`-${folder}/${path}`); files.get(folder)?.delete(path); },
  };
  return Object.assign(repo, { writes, files });
}

/** A sample page: invented content, its own rows. */
function samplePage(over: Partial<SyncablePage> = {}): SyncablePage {
  return {
    pageId: "pg-1",
    title: "Workshop notes",
    kind: "markdown",
    content: "# Notes\n\nFirst draft.\n",
    records: [{ id: "row-1", place: "Harbor", note: "Crate count", count: 7 }],
    ...over,
  };
}

const neverSynced: PageSyncState = { synced: null, conflicts: [] };

describe("the pages sync engine (#6453)", () => {
  it("pushes a changed page as its folder, and the records stay in the app by default", async () => {
    const repo = fakeRepository();
    const page = samplePage();
    const result = await pushPage(repo, pageFolderName(page), page, neverSynced);
    expect(result.pushed.sort()).toEqual(["meta.json", "page.md"]);
    expect(result.conflicts).toEqual([]);
    expect(await repo.listFiles("workshop-notes")).toEqual(["meta.json", "page.md"]);
    expect(await repo.readFile("workshop-notes", "page.md")).toBe(page.content);
    expect(JSON.parse(await repo.readFile("workshop-notes", "meta.json") ?? "{}")).toMatchObject({ title: "Workshop notes", kind: "markdown" });
    // The records-excluded default: no records.json, and the rows are still the app's.
    expect(await repo.readFile("workshop-notes", "records.json")).toBeNull();
    expect(page.records).toHaveLength(1);

    const included = await pushPage(repo, pageFolderName(page), page, { synced: result.synced, conflicts: [] }, { includeRecords: true });
    expect(included.pushed).toEqual(["records.json"]);
    expect(JSON.parse(await repo.readFile("workshop-notes", "records.json") ?? "[]")).toEqual(page.records);
    // Turning the option back off removes the records from the folder again.
    const excluded = await pushPage(repo, pageFolderName(page), page, { synced: included.synced, conflicts: [] });
    expect(excluded.removed).toEqual(["records.json"]);
    expect(await repo.readFile("workshop-notes", "records.json")).toBeNull();
  });

  it("compares by content hash: unchanged files are not rewritten, changed ones are", async () => {
    const repo = fakeRepository();
    const page = samplePage();
    const first = await pushPage(repo, pageFolderName(page), page, neverSynced);
    expect(repo.writes).toHaveLength(2);

    const second = await pushPage(repo, pageFolderName(page), page, { synced: first.synced, conflicts: [] });
    expect(second.pushed).toEqual([]);
    expect(repo.writes).toHaveLength(2);

    const edited = samplePage({ content: "# Notes\n\nSecond draft.\n" });
    const third = await pushPage(repo, pageFolderName(page), edited, { synced: second.synced, conflicts: [] });
    expect(third.pushed).toEqual(["page.md"]); // meta.json hashes the same, it is not rewritten
    expect(await repo.readFile("workshop-notes", "page.md")).toBe(edited.content);

    expect(pageContentHash("same")).toBe(pageContentHash("same"));
    expect(pageContentHash("same")).not.toBe(pageContentHash("same "));
  });

  it("pulls a page changed in the repository", async () => {
    const repo = fakeRepository();
    const page = samplePage();
    const pushed = await pushPage(repo, pageFolderName(page), page, neverSynced);
    const local: PageFolder = { ...pageFolderFiles(page) };
    // The page changed in the repository, by another device.
    await repo.writeFile("workshop-notes", "page.md", "# Notes\n\nEdited in the repository.\n");

    const pulled = await pullPage(repo, "workshop-notes", page.pageId, local, { synced: pushed.synced, conflicts: [] });
    expect(pulled.pulled).toEqual(["page.md"]);
    expect(pulled.conflicts).toEqual([]);
    expect(pulled.synced["page.md"]).toBe("# Notes\n\nEdited in the repository.\n");
    // The app did not touch meta.json: it stays as the app holds it.
    expect(pulled.synced["meta.json"]).toBe(local["meta.json"]);
  });

  it("records a conflict as both versions when both sides changed the same file, and overwrites nothing", async () => {
    const repo = fakeRepository();
    const page = samplePage();
    const pushed = await pushPage(repo, pageFolderName(page), page, neverSynced);
    const base = pushed.synced;

    // The repository changed the page, and the app changed it too.
    await repo.writeFile("workshop-notes", "page.md", "# Notes\n\nEdited in the repository.\n");
    const localEdit = samplePage({ content: "# Notes\n\nEdited in the app.\n" });

    const pushedConflict = await pushPage(repo, "workshop-notes", localEdit, { synced: base, conflicts: [] });
    expect(pushedConflict.pushed).toEqual([]); // the remote keeps its version, nothing is overwritten
    expect(pushedConflict.conflicts).toHaveLength(1);
    expect(pushedConflict.conflicts[0]).toMatchObject({
      pageId: "pg-1", folder: "workshop-notes", path: "page.md",
      local: "# Notes\n\nEdited in the app.\n", remote: "# Notes\n\nEdited in the repository.\n",
      base: page.content,
    });
    expect(await repo.readFile("workshop-notes", "page.md")).toBe("# Notes\n\nEdited in the repository.\n");
    // The conflicting path keeps its old base, the conflict stays visible.
    expect(pushedConflict.synced["page.md"]).toBe(page.content);

    const pulledConflict = await pullPage(repo, "workshop-notes", page.pageId, pageFolderFiles(localEdit), { synced: base, conflicts: [] });
    expect(pulledConflict.conflicts).toHaveLength(1);
    expect(pulledConflict.conflicts[0]).toMatchObject({
      local: "# Notes\n\nEdited in the app.\n", remote: "# Notes\n\nEdited in the repository.\n",
    });
    // The app's folder keeps its version (the input local is untouched); the
    // conflicting path keeps its old base, so the pull records it again until the person chooses.
    expect(pulledConflict.synced["page.md"]).toBe(page.content);
  });

  it("names a page's folder from its title, falling back to the page id", () => {
    expect(pageFolderName(samplePage())).toBe("workshop-notes");
    expect(pageFolderName(samplePage({ title: "A", pageId: "pg-9" }))).toBe("pg-9");
  });

  it("records a delete/modify conflict instead of removing a file the repository also changed", async () => {
    const repo = fakeRepository();
    const page = samplePage();
    const pushed = await pushPage(repo, pageFolderName(page), page, neverSynced, { includeRecords: true });
    const base = pushed.synced;

    // The records option goes back off in the app, and the repository
    // changed records.json in the meantime (a collaborator's edit).
    await repo.writeFile("workshop-notes", "records.json", JSON.stringify([{ id: "row-1", note: "Edited in the repository" }], null, 2));
    const excluded = await pushPage(repo, "workshop-notes", page, { synced: base, conflicts: [] });

    expect(excluded.conflicts).toHaveLength(1);
    expect(excluded.conflicts[0]).toMatchObject({
      pageId: "pg-1", folder: "workshop-notes", path: "records.json",
      local: null, base: base["records.json"],
    });
    expect(excluded.removed).toEqual([]); // nothing is removed, the remote version is not lost
    expect(await repo.readFile("workshop-notes", "records.json")).toBe(excluded.conflicts[0].remote);
    // The conflicting path keeps its old base, the conflict stays visible.
    expect(excluded.synced["records.json"]).toBe(base["records.json"]);

    // A delete the repository did not touch removes the file as before.
    await repo.writeFile("workshop-notes", "records.json", base["records.json"] ?? "");
    const untouched = await pushPage(repo, pageFolderName(page), page, { synced: base, conflicts: [] });
    expect(untouched.conflicts).toEqual([]);
    expect(untouched.removed).toEqual(["records.json"]);
    expect(await repo.readFile("workshop-notes", "records.json")).toBeNull();
  });

  it("keeps two pages whose titles give the same slug in different folders", () => {
    const first = samplePage({ pageId: "pg-1" });
    const second = samplePage({ pageId: "pg-2" });
    const folders = assignPageFolders([first, second]);
    expect(folders["pg-1"]).toBe("workshop-notes");
    expect(folders["pg-2"]).toMatch(/^workshop-notes-[0-9a-f]{6}$/);
    expect(folders["pg-2"]).not.toBe(folders["pg-1"]);
    // The suffix is stable across runs.
    expect(assignPageFolders([first, second])["pg-2"]).toBe(folders["pg-2"]);
  });
});