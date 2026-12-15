// The data folder's mark (#5898, upstream #5172): one module the desktop's
// lease and the server's start both read (data-format.mjs). The lease refuses
// a folder a newer release marked and never writes the mark; the server writes
// it, atomically (server/data-format-start.test.ts).
import assert from "node:assert/strict";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { acquireDataDirLease } from "./data-dir-lease.mjs";
import { DATA_FORMAT, DATA_FORMAT_FILE, dataFormatRefusal, readDataFormat, stampDataFormat } from "./data-format.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const roots = [];

function temporaryDirectory() {
  const root = mkdtempSync(path.join(tmpdir(), "sagax-data-format-"));
  roots.push(root);
  const dataDir = path.join(root, "data");
  mkdirSync(dataDir, { recursive: true });
  return { root, dataDir, markPath: path.join(dataDir, DATA_FORMAT_FILE) };
}

test.after(() => {
  for (const root of roots.splice(0)) {
    try {
      chmodSync(path.join(root, "data", DATA_FORMAT_FILE), 0o600);
    } catch {
      /* not every test leaves a read-only mark */
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("one mark module: no other desktop or server source names data-format.json", () => {
  const named = [];
  for (const top of ["electron", "server", "shared"]) {
    for (const entry of readdirSync(path.join(ROOT, top), { recursive: true })) {
      const file = `${top}/${String(entry).replaceAll("\\", "/")}`;
      if (!/\.(?:mjs|cjs|js|ts)$/.test(file) || /\.d\.mts$|\.test\.|\.node-test\.|\/vendor\/|\/fixtures\//.test(file)) continue;
      let text;
      try {
        text = readFileSync(path.join(ROOT, file), "utf8");
      } catch {
        continue;
      }
      if (text.includes("data-format.json")) named.push(file);
    }
  }
  assert.deepEqual(named, ["electron/data-format.mjs"]);
  assert.match(readFileSync(path.join(ROOT, "electron/data-dir-lease.mjs"), "utf8"), /from "\.\/data-format\.mjs"/);
  assert.match(readFileSync(path.join(ROOT, "server/config.ts"), "utf8"), /from "\.\.\/electron\/data-format\.mjs"/);
});

test("the lease refuses a folder a newer release marked, leaves it as it is, and lets the folder go", () => {
  const { dataDir, markPath } = temporaryDirectory();
  writeFileSync(markPath, `${JSON.stringify({ format: DATA_FORMAT + 1 })}\n`, { mode: 0o600 });
  assert.throws(
    () => acquireDataDirLease(dataDir),
    (error) => {
      assert.equal(error.name, "DataDirLeaseError");
      assert.match(error.message, new RegExp(`newer release \\(data format ${DATA_FORMAT + 1}\\)`));
      assert.ok(error.message.includes(JSON.stringify(markPath)));
      return true;
    },
  );
  assert.deepEqual(JSON.parse(readFileSync(markPath, "utf8")), { format: DATA_FORMAT + 1 }, "the folder is left as it is");
  // The refusal held nothing back: the same folder opens once its mark is this release's.
  writeFileSync(markPath, `${JSON.stringify({ format: DATA_FORMAT })}\n`, { mode: 0o600 });
  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.release(), true);
});

test("the lease never writes the mark: an unmarked folder stays unmarked for the server to mark", () => {
  const { dataDir, markPath } = temporaryDirectory();
  const lease = acquireDataDirLease(dataDir);
  assert.throws(() => lstatSync(markPath), { code: "ENOENT" });
  lease.release();
});

test("a symlink at the mark's name is not a mark: never followed, never written through", { skip: process.platform === "win32" }, () => {
  const { root, dataDir, markPath } = temporaryDirectory();
  const outside = path.join(root, "elsewhere.json");
  const text = `${JSON.stringify({ format: DATA_FORMAT + 1 })}\n`;
  writeFileSync(outside, text);
  symlinkSync(outside, markPath);
  assert.equal(readDataFormat(dataDir), undefined);
  assert.equal(dataFormatRefusal(dataDir), undefined);
  const lease = acquireDataDirLease(dataDir);
  lease.release();
  assert.equal(readFileSync(outside, "utf8"), text, "the file the link points at is untouched");
  assert.ok(lstatSync(markPath).isSymbolicLink(), "the lease wrote nothing at the mark's name");
});

test("a read-only or odd data-format.json never stops the lease", () => {
  const { dataDir, markPath } = temporaryDirectory();
  writeFileSync(markPath, "not a mark\n", { mode: 0o600 });
  chmodSync(markPath, 0o400);
  const lease = acquireDataDirLease(dataDir);
  lease.release();
  assert.equal(readFileSync(markPath, "utf8"), "not a mark\n", "a file no release wrote is left as it is");
  const odd = temporaryDirectory();
  mkdirSync(odd.markPath);
  const held = acquireDataDirLease(odd.dataDir);
  held.release();
  assert.ok(lstatSync(odd.markPath).isDirectory());
});

test("the mark is written only through the writer it is given, and a failed write is returned, never thrown", () => {
  const { dataDir, markPath } = temporaryDirectory();
  const writes = [];
  const writer = (file, text, options) => {
    writes.push({ file, options });
    writeFileSync(file, text, options);
  };
  assert.equal(stampDataFormat(dataDir, writer), undefined);
  assert.deepEqual(writes, [{ file: markPath, options: { mode: 0o600 } }]);
  assert.equal(readDataFormat(dataDir), DATA_FORMAT);
  // Already this release's: nothing written again.
  assert.equal(stampDataFormat(dataDir, writer), undefined);
  assert.equal(writes.length, 1);
  const failure = Object.assign(new Error("read-only"), { code: "EROFS" });
  const other = temporaryDirectory();
  assert.equal(stampDataFormat(other.dataDir, () => { throw failure; }), failure);
});
