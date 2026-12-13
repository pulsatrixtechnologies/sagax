import assert from "node:assert/strict";
import test from "node:test";

import { createSettingsFile, reloadDialogText, settingsFileMessage } from "./settings-file.mjs";

const SECRET = "sk-test-LEAK-999";

test("the menu opens the settings file and reloads it without creating it", async () => {
  const calls = [];
  const settings = createSettingsFile({
    here: () => true,
    file: () => "settings.json",
    request: async () => ({ ok: true, applied: ["language"], restart: [] }),
    shell: {
      openPath: async (path) => { calls.push(["open", path]); return ""; },
      showItemInFolder: async (path) => { calls.push(["show", path]); },
    },
    fs: { existsSync: (path) => path === "settings.json" },
  });
  assert.deepEqual(await settings.open(), { ok: true });
  assert.deepEqual(calls, [["open", "settings.json"]]);
  assert.deepEqual(await settings.reload(), { ok: true, applied: ["language"], restart: [] });
});

test("a missing file is not created, and a remote page is refused", async () => {
  const writes = [];
  const missing = createSettingsFile({
    here: () => true,
    file: () => "settings.json",
    request: async () => ({ ok: false, error: SECRET }),
    shell: { openPath: async () => "" },
    fs: { existsSync: () => false, writeFileSync: (...args) => writes.push(args) },
  });
  assert.deepEqual(await missing.open(), { ok: false, error: "missing" });
  assert.deepEqual(writes, []);
  const away = createSettingsFile({
    here: () => false,
    file: () => "settings.json",
    request: async () => { throw new Error(SECRET); },
    shell: { openPath: async () => { throw new Error(SECRET); } },
    fs: { existsSync: () => true },
  });
  assert.deepEqual(await away.open(), { ok: false, error: "not-here" });
  assert.deepEqual(await away.reload(), { ok: false, error: "not-here" });
  assert.equal(reloadDialogText({ ok: false, error: SECRET }, "en"), "The reload failed.");
  assert.equal(reloadDialogText({ ok: false, error: SECRET }, "fr"), "Le rechargement a échoué.");
  assert.equal(reloadDialogText({ ok: false, error: SECRET }, "fr").includes(SECRET), false);
  assert.equal(settingsFileMessage("not-here", "fr-CA"), "Ces réglages sont sur cet ordinateur. Ouvre-les depuis la page locale.");
});

test("a reload dialog does not repeat the file", () => {
  const text = reloadDialogText({ ok: false, error: `not valid JSON at line 2, column 4 ${SECRET}` }, "en");
  assert.equal(text.startsWith("not valid JSON at line "), false);
  assert.equal(reloadDialogText({ ok: false, error: "not valid JSON at line 2, column 4" }, "en"), "not valid JSON at line 2, column 4");
  assert.equal(reloadDialogText({ ok: true, applied: ["language"], restart: ["instances"] }, "fr").includes(SECRET), false);
});
