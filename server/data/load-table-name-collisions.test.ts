import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { FakeDataDatabase } from "../testing/fake-data-database.ts";
import { DataSheetStore } from "./sheet.ts";
import { loadData, type DataContext } from "./tools.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function context(): { ctx: DataContext; database: FakeDataDatabase; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "omb-load-name-collisions-"));
  dirs.push(dir);
  const database = new FakeDataDatabase();
  const ctx: DataContext = {
    database,
    sheet: new DataSheetStore({ botId: "bot-1", dir: join(dir, "sheets") }),
    compileChart: () => { throw new Error("no chart"); },
    validateVegaLite: async () => ({}),
    renderer: { svg: async () => "<svg/>", png: async () => Buffer.alloc(0) },
    exportRoots: () => [dir],
    signal: new AbortController().signal,
    connection: "bot",
    by: "bot",
  };
  return { ctx, database, dir };
}

describe("distinct table names within one import", () => {
  it.each([62, 63])("keeps every file family when a %i-character prefix truncates their names", async (length) => {
    const { ctx, dir } = context();
    const folder = join(dir, "mixed");
    mkdirSync(folder);
    writeFileSync(join(folder, "first.csv"), "origin,value\ncsv,1\n");
    writeFileSync(join(folder, "second.json"), JSON.stringify([{ origin: "json", value: 2 }]));
    const result = await loadData(ctx, { source: folder, name: "t".repeat(length) });
    expect(new Set(result.tables.map((table) => table.name)).size).toBe(2);
    expect(result.tables.every((table) => table.name.length <= 63)).toBe(true);
    expect(await ctx.database.listTables()).toHaveLength(2);

    const reloaded = await loadData(ctx, { source: folder, name: "t".repeat(length), replace: true });
    expect(reloaded.tables.map((table) => table.name)).toEqual(result.tables.map((table) => table.name));
    expect(await ctx.database.listTables()).toHaveLength(2);
  });

  it("keeps a pre-existing long name when replacement is disabled", async () => {
    const { ctx, database, dir } = context();
    const folder = join(dir, "mixed");
    mkdirSync(folder);
    writeFileSync(join(folder, "first.csv"), "origin,value\ncsv,1\n");
    writeFileSync(join(folder, "second.json"), JSON.stringify([{ origin: "json", value: 2 }]));
    const name = "t".repeat(63);
    database.tables.set(name, { columns: [{ name: "origin", type: "VARCHAR" }], rows: [["existing"]] });
    const result = await loadData(ctx, { source: folder, name, replace: false });
    expect(new Set(result.tables.map((table) => table.name)).size).toBe(2);
    expect(result.tables.every((table) => table.name !== name)).toBe(true);
    expect(await ctx.database.listTables()).toHaveLength(3);
  });

  it("still replaces a requested existing table on a single-file import", async () => {
    const { ctx, database, dir } = context();
    writeFileSync(join(dir, "first.csv"), "origin,value\ncsv,1\n");
    database.tables.set("imported", { columns: [{ name: "origin", type: "VARCHAR" }], rows: [["existing"]] });
    const result = await loadData(ctx, { source: join(dir, "first.csv"), name: "imported" });
    expect(result.tables.map((table) => table.name)).toEqual(["imported"]);
    expect(await ctx.database.listTables()).toHaveLength(1);
  });

  it("keeps the usual names when the file-family suffixes fit", async () => {
    const { ctx, dir } = context();
    const folder = join(dir, "mixed");
    mkdirSync(folder);
    writeFileSync(join(folder, "first.csv"), "origin,value\ncsv,1\n");
    writeFileSync(join(folder, "second.json"), JSON.stringify([{ origin: "json", value: 2 }]));
    const result = await loadData(ctx, { source: folder, name: "mixed" });
    expect(new Set(result.tables.map((table) => table.name))).toEqual(new Set(["mixed_csv", "mixed_json"]));
  });
});
