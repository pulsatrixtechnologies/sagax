import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createUserPreferenceStore } from "../people/user-preferences.ts";
import { PRESENCE_VISIBLE_PREFERENCE, type PresenceView } from "../../shared/presence.ts";
import { createPresenceHost } from "./presence-host.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function makeStore() {
  const dir = mkdtempSync(join(tmpdir(), "presence-host-"));
  dirs.push(dir);
  return createUserPreferenceStore(dir, () => 1000);
}

describe("createPresenceHost", () => {
  it("reads the person's own visibility setting", () => {
    const store = makeStore();
    const host = createPresenceHost({ userPreferenceStore: store, broadcastPresence: () => {} });
    expect(host.presenceHiddenFor("pr_11111111-1111-4111-8111-111111111111")).toBe(false);
    store.put("pr_11111111-1111-4111-8111-111111111111", { [PRESENCE_VISIBLE_PREFERENCE]: "0" });
    expect(host.presenceHiddenFor("pr_11111111-1111-4111-8111-111111111111")).toBe(true);
  });

  it("falls back to visible when the reading fails", () => {
    const host = createPresenceHost({
      userPreferenceStore: { get() { throw new Error("disk"); } } as never,
      broadcastPresence: () => {},
    });
    expect(host.presenceHiddenFor("pr_11111111-1111-4111-8111-111111111111")).toBe(false);
  });

  it("pushes a view through the given broadcaster", () => {
    const seen: PresenceView[] = [];
    const host = createPresenceHost({ userPreferenceStore: makeStore(), broadcastPresence: (view) => seen.push(view) });
    host.presence.heartbeat("pr_11111111-1111-4111-8111-111111111111", "s1", { pageId: "p1", kind: "web", idleMs: 0, systemIdle: "active" });
    expect(seen.length).toBeGreaterThan(0);
  });
});
