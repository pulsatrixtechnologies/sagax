// The archive reader must finish a metadata read before parsing it (the class
// upstream OpenMausBot fixed in #7896): one read can hand back fewer bytes than
// asked, on a fuse mount, a network share or a read cut short by a signal.
// Here every read of one fixture archive is capped at 7 bytes.
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// The module under test reaches fs/promises through its default import, at call
// time, so patching that object here is what its reads see.
const SHORT = "short.zip";
const realOpen = fsp.open;
fsp.open = async (file, ...rest) => {
  const handle = await realOpen(file, ...rest);
  if (path.basename(String(file)) !== SHORT) return handle;
  const realRead = handle.read.bind(handle);
  handle.read = (buffer, offset, length, position) =>
    length === undefined ? realRead(buffer, offset, length, position) : realRead(buffer, offset, Math.min(length, 7), position);
  return handle;
};
syncBuiltinESMExports();

const { extractArchive, listArchive } = await import("./archive-extract.mjs");
const { zipArchive } = await import("../server/testing/archive-fixtures.mjs");

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "sagax-shortzip-"));
const long = Buffer.from("Ada wrote a long note.\n".repeat(400), "utf8");

function fixture(dir, bytes) {
  const file = path.join(dir, SHORT);
  fs.writeFileSync(file, bytes);
  return file;
}

test("seven bytes at a time still lists and unpacks the archive whole", async () => {
  const dir = scratch();
  const file = fixture(dir, zipArchive([
    { name: "notes/one.md", data: long },
    { name: "notes/two.md", data: Buffer.from("second note") },
    { name: "data.json", data: Buffer.from(JSON.stringify({ ok: true })), method: 0 },
  ]));
  const manifest = await listArchive(file);
  assert.equal(manifest.status, "ok", manifest.reason);
  assert.deepEqual(manifest.entries.map((entry) => entry.path).sort(), ["data.json", "notes/one.md", "notes/two.md"]);
  assert.equal(manifest.entries.find((entry) => entry.path === "notes/one.md").size, long.length);
  const dest = path.join(dir, "short");
  const result = await extractArchive(file, dest);
  assert.equal(result.extracted, true);
  assert.deepEqual(fs.readFileSync(path.join(dest, "notes/one.md")), long);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dest, "data.json"), "utf8")), { ok: true });
});

test("an archive whose directory is really gone is still reported as invalid", async () => {
  const dir = scratch();
  const bytes = zipArchive([{ name: "notes/one.md", data: Buffer.from("x".repeat(5000)) }]);
  const file = fixture(dir, bytes.subarray(0, bytes.length - 40));
  assert.equal((await listArchive(file)).status, "invalid");
  assert.equal((await extractArchive(file, path.join(dir, "short"))).extracted, false);
});
