// write_file with `exclusive` (#8850): the write the server uses to put a
// file back on a person's computer without ever replacing one.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { bridgeOperationError, executeBridgeOperation, validBridgeOperation } from "./desktop-bridge.mjs";

function sandboxHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "omb-bridge-exclusive-"));
  fs.mkdirSync(path.join(home, "app-data"));
  fs.mkdirSync(path.join(home, "work"));
  return home;
}
const deps = home => ({ home, attachmentsDir: path.join(home, "tmp", "attachments"), protectedPaths: [path.join(home, "app-data")], appDataPaths: [path.join(home, "app-data")] });
const signal = () => new AbortController().signal;

test("write_file with exclusive creates a file and never replaces one, a link included (#8850)", async () => {
  const home = fs.realpathSync(sandboxHome());
  const d = deps(home);
  const target = path.join(home, "work", "fresh.txt");
  await executeBridgeOperation({ action: "write_file", path: target, content: "new", exclusive: true }, d, signal());
  assert.equal(fs.readFileSync(target, "utf8"), "new");
  // The name exists: the write fails with the code the server reads, and the file stays.
  const taken = await executeBridgeOperation({ action: "write_file", path: target, content: "again", exclusive: true }, d, signal()).catch(bridgeOperationError);
  assert.equal(taken.isError, true);
  assert.match(taken.content[0].text, /^EEXIST\b/);
  assert.equal(fs.readFileSync(target, "utf8"), "new");
  // A broken link at the name is a name that exists: its target is never created.
  const link = path.join(home, "work", "link.txt");
  fs.symlinkSync(path.join(home, "elsewhere", "made.txt"), link);
  const linked = await executeBridgeOperation({ action: "write_file", path: link, content: "x", exclusive: true }, d, signal()).catch(bridgeOperationError);
  assert.match(linked.content[0].text, /^EEXIST\b/);
  assert.equal(fs.existsSync(path.join(home, "elsewhere")), false);
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
  // The ordinary write still replaces.
  await executeBridgeOperation({ action: "write_file", path: target, content: "replaced" }, d, signal());
  assert.equal(fs.readFileSync(target, "utf8"), "replaced");
  assert.equal(validBridgeOperation({ action: "write_file", path: target, content: "x", exclusive: true }), true);
  assert.equal(validBridgeOperation({ action: "write_file", path: target, content: "x", exclusive: false }), false);
  assert.equal(validBridgeOperation({ action: "read_file", path: target, exclusive: true }), false);
  // The protected folders stay closed to it, as to any write.
  await assert.rejects(executeBridgeOperation({ action: "write_file", path: path.join(home, "app-data", "x"), content: "x", exclusive: true }, d, signal()), /cannot be accessed/);
  fs.rmSync(home, { recursive: true, force: true });
});

test("return chunks cannot complete out of order or at a different destination", async t => {
  const home = fs.realpathSync(sandboxHome());
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const d = { ...deps(home), returns: new Map() };
  const op = { action: "write_file", path: path.join(home, "result"), encoding: "base64", content: "YWJj", exclusive: true, transferId: crypto.randomUUID(), offset: 0, final: false };
  assert.equal(validBridgeOperation(op), true);
  assert.equal(validBridgeOperation({ ...op, exclusive: undefined }), false);
  await executeBridgeOperation(op, d, signal());
  assert.equal(fs.existsSync(op.path), false);
  await assert.rejects(executeBridgeOperation({ ...op, offset: 4, final: true }, d, signal()), /order/);
  await executeBridgeOperation(op, d, signal());
  await assert.rejects(executeBridgeOperation({ ...op, path: op.path + "2", offset: 3, final: true }, d, signal()), /order/);
  assert.deepEqual(fs.readdirSync(home).sort(), ["app-data", "work"]);
});

test("a return cannot verify a copy through a link", async t => {
  const home = fs.realpathSync(sandboxHome());
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const target = path.join(home, "original");
  const alias = path.join(home, "alias");
  fs.writeFileSync(target, "text");
  fs.symlinkSync(target, alias);
  const read = { action: "read_file", path: alias };
  assert.equal((await executeBridgeOperation(read, deps(home), signal())).content[0].text, "text");
  await assert.rejects(executeBridgeOperation({ ...read, returnRead: true }, deps(home), signal()), /link/);
});
