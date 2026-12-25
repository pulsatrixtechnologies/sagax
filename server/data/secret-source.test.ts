// data_load against the real DuckDB engine: a file that holds a secret is
// refused before a table is made, whichever way the load names it, and the
// ordinary files beside it still load.
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";

import { chartRenderer, compileChart, validateVegaLite } from "./deps.ts";
import { createDataEngine } from "./engine.ts";
import { holdsSecret } from "./secret-source.ts";
import { DataSheetStore } from "./sheet.ts";
import { loadData, planLoad, type DataContext, type LoadInput } from "./tools.ts";
import { DataFailure } from "./types.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "sagax-data-secret-")));
const engine = createDataEngine({ botFolder: (id) => join(root, "bots", id), dataDir: join(root, "data") });
const ROWS = "product,amount\nPencil,3\n";

afterAll(async () => {
  if (process.platform === "win32") return; // the process exit frees the database there (engine.test.ts)
  await engine.closeAll();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

let made = 0;
async function context(overrides: Partial<DataContext> = {}) {
  const bot = `bot-${++made}`;
  const dir = join(root, bot);
  mkdirSync(dir, { recursive: true });
  const ctx: DataContext = {
    database: await engine.forBot(bot),
    sheet: new DataSheetStore({ botId: bot, dir: join(dir, "sheet") }),
    compileChart, validateVegaLite, renderer: chartRenderer,
    exportRoots: () => [dir],
    signal: new AbortController().signal,
    connection: "bot",
    by: "bot",
    ...overrides,
  };
  const write = (name: string, content: string | Buffer = ROWS) => {
    const file = join(dir, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    return file;
  };
  /** The load is refused for the secret, and made nothing. */
  const refused = async (input: LoadInput) => {
    const error = await loadData(ctx, input).then(() => null, (thrown: unknown) => thrown);
    expect(error, input.source).toBeInstanceOf(DataFailure);
    expect((error as DataFailure).error, input.source).toMatchObject({ code: "source_unsupported", message: expect.stringMatching(/holds a secret/) });
    expect((error as DataFailure).error.message).not.toContain("Pencil");
    expect(await ctx.database.listTables(), input.source).toEqual([]);
    expect(ctx.sheet.sheet().sources).toEqual([]);
  };
  return { ctx, dir, write, refused };
}

describe("a file that holds a secret", () => {
  it("is refused by its name or by the folder it is in", async () => {
    const { write, refused } = await context();
    for (const name of ["id_rsa", "id_ed25519", "credentials", "credentials.csv", "secrets.json", "token.json", "server.pem", "app.key", ".env", ".env.local", "prod.env",
      ".ssh/hosts.csv", ".aws/export.csv", ".config/gh/list.csv", "Library/Keychains/list.csv", ".codex/auth.json", ".claude/.credentials.json"]) {
      await refused({ source: write(name), kind: "csv" });
    }
    await refused({ source: write("credentials.csv.gz", gzipSync(ROWS)) });
  });

  it("is refused in the private folder of the bot's own workspace, on an organization server too", async () => {
    const { dir, write, refused } = await context();
    const card = write(".sagax-secrets/thread-1/card.csv");
    await refused({ source: card });
    const confined = await context({ confinedRoots: () => [dir] });
    await confined.refused({ source: card });
    await confined.refused({ source: join(dir, "**", "*.csv") });
  });

  it.runIf(process.platform !== "win32")("is refused through a link with an ordinary name", async () => {
    const { dir, write, refused } = await context();
    symlinkSync(write("keys/id_rsa"), join(dir, "report.csv"));
    symlinkSync(dirname(write(".ssh/known.csv")), join(dir, "exports"));
    await refused({ source: join(dir, "report.csv") });
    await refused({ source: join(dir, "exports", "known.csv") });
    await refused({ source: join(dir, "exports") });
  });

  // a kind that names a web address, a `file:` address or a scheme no reader
  // serves is still a local path once DuckDB reads it
  it("is refused whatever the load calls it", async () => {
    const { write, refused } = await context();
    const card = write(".sagax-secrets/thread-1/card.csv");
    await refused({ source: card, kind: "url" });
    await refused({ source: `file://${card}`, kind: "url" });
    await refused({ source: `file:${card}`, kind: "csv" });
    await refused({ source: relative(process.cwd(), card) });
    await refused({ source: `postgres:/${card}`, kind: "csv" });
    await refused({ source: "~/.ssh/id_rsa", kind: "csv" });
    await refused({ source: write(".SAGAX-SECRETS/thread-1/card.csv") });
  });
});

describe("a folder or a glob that covers one", () => {
  it("is refused whole, before the clean files beside it make a table", async () => {
    const { dir, write, refused } = await context();
    write("mixed/aaa.json", "{\"product\":\"Pencil\"}\n");
    write("mixed/deep/credentials.csv");
    write("mixed/ok.csv");
    await refused({ source: join(dir, "mixed") });
    await refused({ source: join(dir, "mixed", "**", "*.csv") });
    await refused({ source: join(dir, "mixed", "deep", "cred*"), kind: "csv" });
  });

  it.runIf(process.platform !== "win32")("is refused for a link among its files", async () => {
    const { dir, write, refused } = await context();
    write("linked/ok.csv");
    symlinkSync(write("keys/id_rsa"), join(dir, "linked", "notes.csv"));
    await refused({ source: join(dir, "linked") });
    await refused({ source: `file://${dir}/linked/*.csv`, kind: "csv" });
  });

  it("says which file to leave out", async () => {
    const { ctx, dir, write } = await context();
    write("mixed/secrets.csv");
    await expect(loadData(ctx, { source: join(dir, "mixed", "*.csv") })).rejects.toThrow(/includes secrets\.csv, a file that holds a secret/);
  });
});

describe("what still loads", () => {
  it("reads ordinary files, folders and globs, a usage table and the conversation logs", async () => {
    const { ctx, dir, write } = await context();
    const rows = async (input: LoadInput) => (await loadData(ctx, input)).tables.map((table) => table.rowCount);
    expect(await rows({ source: write("orders.csv") })).toEqual([1]);
    expect(await rows({ source: write("tokens.csv") })).toEqual([1]);
    expect(await rows({ source: write("tokens/usage.csv") })).toEqual([1]);
    expect(await rows({ source: join(dir, "tokens") })).toEqual([1]);
    expect(await rows({ source: join(dir, "tokens", "*.csv") })).toEqual([1]);
    expect(await rows({ source: write("keynote.csv") })).toEqual([1]);
    expect(await rows({ source: write(".sagax/attachments/list.csv") })).toEqual([1]);
    expect(await rows({ source: write(".claude/projects/a/log.jsonl", "{\"n\":1}\n") })).toEqual([1]);
    expect(await rows({ source: write("secrets/garden.csv") })).toEqual([1]);
  });

  it("does not read a web address or a connection string as a path", () => {
    expect(planLoad({ source: "https://example.com/credentials.csv" })[0]!.kind).toBe("url");
    expect(planLoad({ source: "dbname=analytics sslrootcert=/etc/ssl/company.pem", kind: "postgres" })[0]!.kind).toBe("postgres");
    expect(planLoad({ source: "postgres://ada@db/secrets" })[0]!.kind).toBe("postgres");
    expect(holdsSecret(join(root, "nothing-here.csv"))).toBe(false);
  });
});
