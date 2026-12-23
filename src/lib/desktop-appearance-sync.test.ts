import { describe, expect, it } from "vitest";
import type { DesktopAppearance } from "../../shared/desktop-appearance";
import { readDesktopAppearance, startDesktopAppearanceSync } from "./desktop-appearance-sync";

function harness(options: { status?: number; record?: DesktopAppearance; local?: Record<string, string> } = {}) {
  const local = new Map(Object.entries(options.local ?? {}));
  let server: DesktopAppearance = options.record ?? {};
  const puts: DesktopAppearance[] = [];
  const applied: DesktopAppearance[] = [];
  const timers: number[] = [];
  const fetch = (async (_path: string, init?: RequestInit) => {
    if (options.status && options.status !== 200) return new Response("{}", { status: options.status });
    if (init?.method === "PUT") {
      server = (JSON.parse(String(init.body)) as { preferences: DesktopAppearance }).preferences;
      puts.push(server);
    }
    return new Response(JSON.stringify({ stored: true, preferences: server, updatedAt: 1 }), { status: 200 });
  }) as typeof globalThis.fetch;
  const deps = {
    fetch,
    storage: { getItem: (key: string) => local.get(key) ?? null },
    apply: (next: DesktopAppearance) => {
      applied.push(next);
      local.clear();
      for (const [key, value] of Object.entries(next)) local.set(key, value as string);
    },
    setInterval: (_fn: () => void, ms: number) => timers.push(ms),
  };
  return {
    deps, local, puts, applied, timers,
    phoneWrites: (next: DesktopAppearance) => { server = next; },
  };
}

describe("desktop appearance sync", () => {
  it("does nothing where the computer keeps no desktop appearance", async () => {
    const h = harness({ status: 404 });
    expect(await startDesktopAppearanceSync(h.deps)).toBeNull();
    expect(h.timers).toEqual([]);
  });

  it("saves what the desktop wears at start, then its changes", async () => {
    const h = harness({ record: { "omb-skin": "dusk" }, local: { "omb-skin": "lagoon", "omb-language": "fr" } });
    const sync = await startDesktopAppearanceSync(h.deps);
    expect(h.puts).toEqual([{ "omb-skin": "lagoon" }]);
    expect(h.timers).toEqual([1_500, 5_000]);
    await sync!.push();
    expect(h.puts.length).toBe(1);
    h.local.set("omb-font", "serif");
    await sync!.push();
    expect(h.puts.at(-1)).toEqual({ "omb-skin": "lagoon", "omb-font": "serif" });
  });

  it("wears what the phone wrote, and does not echo it", async () => {
    const h = harness({ local: { "omb-skin": "lagoon" } });
    const sync = await startDesktopAppearanceSync(h.deps);
    await sync!.pull();
    expect(h.applied).toEqual([]);
    h.phoneWrites({ "omb-skin": "retro98", "omb.retro98.on": "1", "omb.retro98.unlocked": "1" });
    await sync!.pull();
    expect(h.applied).toEqual([{ "omb-skin": "retro98", "omb.retro98.on": "1", "omb.retro98.unlocked": "1" }]);
    await sync!.push();
    expect(h.puts.length).toBe(1);
  });

  it("keeps a local change made before the phone's write was read", async () => {
    const h = harness({ local: { "omb-skin": "lagoon" } });
    const sync = await startDesktopAppearanceSync(h.deps);
    h.local.set("omb-skin", "foundry");
    h.phoneWrites({ "omb-skin": "dusk" });
    await sync!.pull();
    expect(h.applied).toEqual([]);
    await sync!.push();
    expect(h.puts.at(-1)).toEqual({ "omb-skin": "foundry" });
  });

  it("hands the HD mascots switch to the phone and wears the phone's", async () => {
    const h = harness({ local: { "omb-skin": "lagoon", "sagax.hdMascots.v1": "off" } });
    const sync = await startDesktopAppearanceSync(h.deps);
    expect(h.puts).toEqual([{ "omb-skin": "lagoon", "sagax.hdMascots.v1": "off" }]);
    h.phoneWrites({ "omb-skin": "lagoon", "sagax.hdMascots.v1": "on" });
    await sync!.pull();
    expect(h.applied).toEqual([{ "omb-skin": "lagoon", "sagax.hdMascots.v1": "on" }]);
  });

  // D-20261221-212: the phone must be able to tell the default that follows the system from a pick.
  it("hands an unchosen default as Auto, and a picked one as fixed", () => {
    const read = (entries: Record<string, string>) => readDesktopAppearance({ getItem: (key) => entries[key] ?? null });
    expect(read({ "omb-skin": "sagax-light" })).toEqual({ "omb-skin": "sagax-light", "omb-skin-mode": "auto" });
    expect(read({ "omb-skin": "sagax-light", "omb-skin-variants": '{"sagax":"basic"}' })).toEqual({ "omb-skin": "sagax-light" });
  });

  it("reads only valid appearance keys", () => {
    const store = new Map([["omb-skin", "nope"], ["omb-font", "serif"], ["omb.retro98.on", "1"]]);
    expect(readDesktopAppearance({ getItem: (key) => store.get(key) ?? null })).toEqual({ "omb-font": "serif", "omb.retro98.on": "1" });
  });

  it("hands the voice provider chosen here to the phone, and takes the phone's choice", async () => {
    const chosen = JSON.stringify({ voice: "", speed: 1, language: "auto", tts: "computer" });
    const h = harness({ local: { "omb-skin": "lagoon", "omb.voiceMode.v1": chosen } });
    const sync = await startDesktopAppearanceSync(h.deps);
    expect(h.puts).toEqual([{ "omb-skin": "lagoon", "omb.voiceMode.v1": chosen }]);
    const phone = JSON.stringify({ language: "auto", speed: 1, tts: "openai", voice: "" });
    h.phoneWrites({ "omb-skin": "lagoon", "omb.voiceMode.v1": phone });
    await sync!.pull();
    expect(h.applied.at(-1)).toMatchObject({ "omb.voiceMode.v1": phone });
  });
});
