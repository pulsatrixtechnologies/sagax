import assert from "node:assert/strict";
import test from "node:test";
import { settingsFileMenuActions } from "./settings-file-menu.mjs";

test("a reload reads the token when the person clicks and the dialog does not repeat the file", async () => {
  let token = "first";
  let seen = "";
  const dialogs = [];
  const actions = settingsFileMenuActions({
    here: () => true,
    file: () => "/settings/config.json",
    port: 9,
    token: () => token,
    header: "x-token",
    shell: { openPath: async () => "" },
    fs: { existsSync: () => false },
    dialog: { showMessageBox: (box) => { dialogs.push(box); } },
    language: () => "en",
  });
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    seen = init.headers["x-token"];
    return { json: async () => ({ ok: true, applied: [], restart: [] }) };
  };
  try {
    token = "second";
    await actions.onReloadSettings();
    await actions.onOpenSettingsFile();
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(seen, "second");
  assert.equal(dialogs[0].message, "Settings reloaded.");
  assert.equal(dialogs[0].message.includes("config.json"), false);
  assert.equal(dialogs[1].message, "The settings file is not there. Nothing was created.");
});
