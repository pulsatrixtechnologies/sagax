// write_file with `exclusive` (#8850): the write the server uses to put a
// file back on a person's computer without ever replacing one.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { bridgeOperationError, executeBridgeOperation, validBridgeOperation } from "./desktop-bridge.mjs";

function sandboxHome() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "omb-bridge-exclusive-")));
  fs.mkdirSync(path.join(home, "app-data"));
  fs.mkdirSync(path.join(home, "work"));
  return home;
}
const deps = home => ({ home, attachmentsDir: path.join(home, "tmp", "attachments"), protectedPaths: [path.join(home, "app-data")], appDataPaths: [path.join(home, "app-data")] });
const signal = () => new AbortController().signal;

test("write_file with exclusive creates a file and never replaces one, a link included (#8850)", async () => {
  const home = sandboxHome();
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

test("a return cannot verify a copy through a link", async t => {
  const home = sandboxHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const target = path.join(home, "original");
  const alias = path.join(home, "alias");
  fs.writeFileSync(target, "text");
  fs.symlinkSync(target, alias);
  const read = { action: "read_file", path: alias };
  assert.equal((await executeBridgeOperation(read, deps(home), signal())).content[0].text, "text");
  await assert.rejects(executeBridgeOperation({ ...read, returnRead: true }, deps(home), signal()), /link/);
});

test("a replaced staging file cannot be published or removed by the return", async t => {
  const home = sandboxHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const op = { action: "write_file", path: path.join(home, "result"), exclusive: true, transfer: crypto.randomUUID(), position: 0, final: false, content: "abc" };
  await executeBridgeOperation(op, deps(home), signal());
  const stage = path.join(home, fs.readdirSync(home).find(name => name.startsWith(".return-")));
  fs.renameSync(stage, stage + ".old");
  fs.writeFileSync(stage, "other");
  await assert.rejects(executeBridgeOperation({ ...op, position: 3, final: true }, deps(home), signal()), /changed/);
  assert.equal(fs.existsSync(op.path), false);
  assert.equal(fs.readFileSync(stage, "utf8"), "other");
});

test("a directory never triggers a sibling write, including on the last chunk", async t => {
  const home = sandboxHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const target = path.join(home, "work");
  for (const extra of [{}, { transfer: "a".repeat(36), position: 0, final: true }]) {
    const operation = { action: "write_file", path: target, content: "data", exclusive: true, ...extra };
    const result = await executeBridgeOperation(operation, deps(home), signal()).catch(bridgeOperationError);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /destination is a folder/);
  }
});

test("a Windows exclusive open that cannot resolve a dangling link reports an occupied name", async t => {
  const home = sandboxHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const link = path.join(home, "work", "link.txt");
  fs.symlinkSync(path.join(home, "missing", "target.txt"), link);
  t.mock.method(fs.promises, "writeFile", async () => {
    throw Object.assign(new Error("ENOENT: missing target"), { code: "ENOENT", syscall: "open" });
  });
  const result = await executeBridgeOperation({ action: "write_file", path: link, content: "x", exclusive: true }, deps(home), signal()).catch(bridgeOperationError);
  assert.match(result.content[0].text, /^EEXIST\b/);
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
});

test("a link does not turn an out-of-order chunk into a name collision", async t => {
  const home = sandboxHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const link = path.join(home, "work", "link.txt");
  fs.symlinkSync(path.join(home, "missing", "target.txt"), link);
  const operation = { action: "write_file", path: link, content: "x", exclusive: true, transfer: "b".repeat(36), position: 1, final: true };
  await assert.rejects(executeBridgeOperation(operation, deps(home), signal()), /out of order/);
});
