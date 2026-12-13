import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { permissionLabels } from "../src/components/quick-bar/permissionLabels.ts";
import { quickBarPermissions, quickBarDragBundle } from "./quick-bar-permission.mjs";

const catalog = locale => JSON.parse(readFileSync(new URL(`../src/locales/${locale}.json`, import.meta.url), "utf8"));
const en = catalog("en");
const fr = catalog("fr");

test("the two settings links stay stable when macOS renames the first list", () => {
  const privacy = "x-apple.systempreferences:com.apple.preference.security?Privacy_";
  for (const [version, name] of [
    ["15.6.1", "Accessibility"],
    ["26.9", "Accessibility"],
    ["27", "Device Control and Data Access"],
    ["27.2.9", "Device Control and Data Access"],
    ["27.3", "System & App Protection Override"],
    ["27.10.1", "System & App Protection Override"],
    ["28.0", "System & App Protection Override"],
  ]) {
    const lists = quickBarPermissions("darwin", version);
    assert.deepEqual(lists.map(list => list.id), ["accessibility", "screen"]);
    assert.deepEqual(lists.map(list => list.pane), [privacy + "Accessibility", privacy + "ScreenCapture"]);
    assert.deepEqual(lists.map(({ list }) => en[permissionLabels[list]]), [name, "Screen & System Audio Recording"], version);
    for (const { list } of lists) {
      const label = permissionLabels[list];
      assert.ok(fr[label] && fr[label] !== en[label]);
    }
  }
});

test("unknown versions keep the established settings path", () => {
  for (const version of [undefined, "", "unknown", "27.x"]) {
    assert.deepEqual(quickBarPermissions("darwin", version), quickBarPermissions("darwin", "26"));
  }
});

const executable = "/Applications/Example App.app/Contents/MacOS/Example App";
test("only the installed bundle containing the running executable can be dragged", () => {
  assert.equal(quickBarDragBundle("darwin", true, executable), "/Applications/Example App.app");
  assert.equal(quickBarDragBundle("darwin", false, executable), null);
  for (const path of [undefined, "", "Example.app/Contents/MacOS/app", "/bin/app", executable + "/", "/Applications/Example.app",
    "/Example.app/Contents/Helpers/app", "/Example/Contents/MacOS/app", "/Example.app/Contents/MacOS/../app"]) {
    assert.equal(quickBarDragBundle("darwin", true, path), null);
  }
});

test("other platforms offer neither a Mac list nor a drag", () => {
  for (const platform of ["linux", "win32"]) {
    assert.deepEqual(quickBarPermissions(platform, "27.3"), []);
    assert.equal(quickBarDragBundle(platform, true, executable), null);
  }
});
