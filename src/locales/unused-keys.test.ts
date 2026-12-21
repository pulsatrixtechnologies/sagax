// Ratchet for #1385. The allowlist is the keys nothing reads today.
// A key added to en.json that nothing reads fails. A key that gains a
// reader must leave the allowlist. Deleting the current set is not done
// here: several families are built by concatenation the scan cannot see.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { unreadLocaleKeys } from "./unused-keys";

const repo = fileURLToPath(new URL("../..", import.meta.url));

// 2026-12-11: chat.header.private and voiceMode.expand left the unread list
// because the call gallery and the reduced call pill read them. call.live.badge
// and call.visual.with were deleted from the catalogs: nothing reads them, and
// this list does not grow to keep an unused key.
// 2026-12-20: composer.plus.voiceNote left the list: the composer voice
// button reads it, so it is no longer unread.
// 2026-12-20: folder.creating left the list: the quick bar shows it while a
// new folder is being created, so it is no longer unread (#9181).
// 2026-12-20: sidebar.newChat.title left the list: the per-item chord hints
// in layout-chords.ts read it (#9321).
it("does not grow the set of unread locale keys", () => {
  const allowed = readFileSync(join(import.meta.dirname, "unused-keys.allow.txt"), "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  expect(unreadLocaleKeys(repo)).toEqual(allowed);
});
