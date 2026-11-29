// Paired workspace access migration (#4856). Node test (same convention as
// the other electron/*.node-test.mjs files).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import {
  linkedFoldersOf,
  migrateFolderGrantToExecutionAccess,
  pathInLinkedFolders,
} from "./paired-workspace-access.mjs";

const folder = (path, write = false) => ({
  id: randomUUID(),
  path,
  name: path.replace(/^.*\//, "") || "Folder",
  write,
});

test("keeps already-linked folders and never turns a read-only grant into Always allow", () => {
  const invoices = folder("/fixture/Invoices");
  const migrated = migrateFolderGrantToExecutionAccess({
    enabled: true,
    folders: [invoices],
    terminal: false,
    computer: false,
    sessionId: randomUUID(),
    environmentId: randomUUID(),
  });
  assert.equal(migrated.access, "ask");
  assert.deepEqual(migrated.folders, [invoices]);
  assert.match(migrated.sessionId, /^[a-f0-9-]{36}$/i);
  assert.match(migrated.environmentId, /^[a-f0-9-]{36}$/i);
});

test("maps a previous execute grant (terminal or screen) to Always allow without dropping folders", () => {
  const docs = folder("/fixture/Docs", true);
  assert.equal(migrateFolderGrantToExecutionAccess({
    enabled: true, folders: [docs], terminal: true, computer: false,
  }).access, "always");
  assert.deepEqual(
    migrateFolderGrantToExecutionAccess({
      enabled: true, folders: [docs], terminal: false, computer: true,
    }),
    { access: "always", folders: [docs], sessionId: null, environmentId: null },
  );
});

test("revoked and empty grants become Never; Cloud grants are left off this path", () => {
  assert.equal(migrateFolderGrantToExecutionAccess({ enabled: false, folders: [folder("/a")], terminal: true }).access, "never");
  assert.equal(migrateFolderGrantToExecutionAccess(null).access, "never");
  assert.equal(migrateFolderGrantToExecutionAccess({
    enabled: true, folders: [folder("/a")], computer: true, cloud: { accountId: "x", origin: "https://cloud.example" },
  }).access, "never");
});

test("linkedFoldersOf keeps valid rows only", () => {
  const ok = folder("/fixture/Ok");
  assert.deepEqual(linkedFoldersOf([ok, { id: "bad", path: "relative", write: false }, null]), [ok]);
});

test("pathInLinkedFolders scopes reads to linked folders", () => {
  const root = folder("/fixture/Invoices");
  assert.equal(pathInLinkedFolders("/fixture/Invoices/a.txt", [root]), true);
  assert.equal(pathInLinkedFolders("/fixture/Other/a.txt", [root]), false);
});

test("active: enabled execute grant keeps the folder binding and Always allow", () => {
  const sessionId = randomUUID();
  const environmentId = randomUUID();
  const invoices = folder("/fixture/Invoices");
  const access = migrateFolderGrantToExecutionAccess({
    enabled: true, folders: [invoices], terminal: true, computer: false, sessionId, environmentId,
  });
  assert.deepEqual(access, { access: "always", folders: [invoices], sessionId, environmentId });
});

test("revoked: disabled grant is Never and still keeps the linked folder", () => {
  const sessionId = randomUUID();
  const environmentId = randomUUID();
  const invoices = folder("/fixture/Invoices");
  assert.deepEqual(
    migrateFolderGrantToExecutionAccess({
      enabled: false, folders: [invoices], terminal: true, computer: false, sessionId, environmentId,
    }),
    { access: "never", folders: [invoices], sessionId, environmentId },
  );
});

test("re-paired: a new session id on the same workspace keeps folders; execute stays distinct from read", () => {
  const sessionId = randomUUID();
  const environmentId = randomUUID();
  const nextSession = randomUUID();
  const invoices = folder("/fixture/Invoices");
  const before = migrateFolderGrantToExecutionAccess({
    enabled: true, folders: [invoices], terminal: false, computer: false, sessionId, environmentId,
  });
  assert.equal(before.access, "ask");
  const after = migrateFolderGrantToExecutionAccess({
    enabled: true, folders: [invoices], terminal: false, computer: false, sessionId: nextSession, environmentId,
  });
  assert.deepEqual(after.folders, before.folders);
  assert.equal(after.environmentId, environmentId);
  assert.equal(after.sessionId, nextSession);
  assert.equal(after.access, "ask");
});

test("different person: migration never invents another workspace binding", () => {
  const sessionId = randomUUID();
  const environmentId = randomUUID();
  const invoices = folder("/fixture/Invoices");
  const access = migrateFolderGrantToExecutionAccess({
    enabled: true, folders: [invoices], terminal: true, computer: false, sessionId, environmentId,
  });
  assert.equal(access.sessionId, sessionId);
  assert.equal(access.environmentId, environmentId);
  assert.deepEqual(
    migrateFolderGrantToExecutionAccess({
      enabled: true, folders: [invoices], terminal: true, computer: false,
    }),
    { access: "always", folders: [invoices], sessionId: null, environmentId: null },
  );
});
