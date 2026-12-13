import { describe, expect, it, vi } from "vitest";

import {
  createConfigReloadRoute,
  formatConfigReloadLog,
  installConfigReloadSignal,
  mountSettingsReload,
  reloadConfigText,
  reloadSettingsFile,
} from "./config-reload.ts";
import { PASS } from "./routes/table.ts";

const SECRET = "sk-test-LEAK-999";

describe("reload settings without printing the file", () => {
  it("applies a safe key and names a restart section without applying it", () => {
    const live = { language: "en", instances: { ada: { token: "old" } } };
    const result = reloadConfigText({
      text: JSON.stringify({ language: "fr", instances: { ada: { token: SECRET } } }),
      live,
      parse: (value) => ({ ok: true, config: value as Record<string, unknown> }),
    });
    expect(result).toEqual({ ok: true, applied: ["language"], restart: ["instances"] });
    expect(live.language).toBe("fr");
    expect(live.instances).toEqual({ ada: { token: "old" } });
    const line = formatConfigReloadLog(result);
    expect(line).not.toContain(SECRET);
    expect(line).toContain("restart required: instances");
  });

  it("keeps the live settings when the file is not valid, and never quotes it", () => {
    const live = { language: "en" };
    const bad = reloadConfigText({
      text: `{\n  "language": "${SECRET}"\n`,
      live,
      parse: () => ({ ok: true, config: {} }),
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.error).toMatch(/^not valid JSON at line \d+, column \d+$/);
      expect(bad.error).not.toContain(SECRET);
    }
    expect(live).toEqual({ language: "en" });
    const invalid = reloadConfigText({
      text: JSON.stringify({ language: SECRET }),
      live,
      parse: () => ({ ok: false, path: "language" }),
    });
    expect(invalid).toEqual({ ok: false, error: "language: that setting is not valid" });
    expect(formatConfigReloadLog(invalid)).not.toContain(SECRET);
    expect(live).toEqual({ language: "en" });
  });

  it("does not create a missing file, including on a server with no display", () => {
    const write = vi.fn();
    const live = { language: "en" };
    const missing = reloadSettingsFile({
      file: "config.json",
      exists: () => false,
      read: () => { throw new Error(SECRET); },
      live,
      parse: () => ({ ok: true, config: {} }),
    });
    expect(missing).toEqual({ ok: false, error: "settings file is missing" });
    expect(write).not.toHaveBeenCalled();
    expect(live).toEqual({ language: "en" });

    const logged: string[] = [];
    const installed = installConfigReloadSignal({
      platform: "linux",
      on: (_signal, listener) => listener(),
      log: (line) => logged.push(line),
      reload: () => missing,
    });
    expect(installed).toBe(true);
    expect(logged).toEqual(["settings reload refused: settings file is missing"]);
    expect(logged.join("\n")).not.toContain(SECRET);

    const win: string[] = [];
    expect(installConfigReloadSignal({
      platform: "win32",
      on: () => win.push("registered"),
      log: () => {},
      reload: () => missing,
    })).toBe(false);
    expect(win).toEqual([]);
  });

  it("a failed reload logs the error name, not the message", () => {
    const logged: string[] = [];
    installConfigReloadSignal({
      platform: "darwin",
      on: (_signal, listener) => listener(),
      log: (line) => logged.push(line),
      reload: () => { throw new Error(`unreadable ${SECRET}`); },
    });
    expect(logged).toEqual(["settings reload failed: Error"]);
    expect(logged.join("\n")).not.toContain(SECRET);
  });

  it("refuses a caller who may not edit the server settings", async () => {
    const route = createConfigReloadRoute({
      allow: (auth) => auth.scopes.includes("admin"),
      reload: () => ({ ok: true, applied: ["language"], restart: [] }),
    });
    const seen: unknown[] = [];
    const ctx = (scopes: string[]) => ({
      path: "/api/config/reload",
      method: "POST",
      auth: { scopes },
      res: {},
      json: (_res: unknown, status: number, body: unknown) => { seen.push({ status, body }); },
    });
    await route(ctx(["chat"]) as never);
    await route(ctx(["admin"]) as never);
    expect(seen[0]).toEqual({ status: 403, body: { error: "forbidden" } });
    expect(seen[1]).toEqual({ status: 200, body: { ok: true, applied: ["language"], restart: [] } });
    expect(await route({ path: "/api/health", method: "GET" } as never)).toBe(PASS);
  });

  it("mounts the reload route and the headless signal on the same read", async () => {
    const live = { language: "en" };
    const routes: Array<(ctx: { path: string; method: string; auth: { scopes: string[] }; res: object; json: (res: object, status: number, body: unknown) => void }) => unknown> = [];
    let signal = "";
    mountSettingsReload({
      routes: { push: (handler) => { routes.push(handler as never); } },
      file: "config.json",
      exists: () => true,
      read: () => JSON.stringify({ language: "fr" }),
      live,
      parse: (value) => ({ ok: true, config: value as Record<string, unknown> }),
      forget: () => {},
      allow: () => true,
      platform: "linux",
      listen: (name) => { signal = name; },
      log: () => {},
    });
    expect(signal).toBe("SIGHUP");
    expect(routes).toHaveLength(1);
    const seen: unknown[] = [];
    await routes[0]!({
      path: "/api/config/reload",
      method: "POST",
      auth: { scopes: [] },
      res: {},
      json: (_res, status, body) => { seen.push({ status, body }); },
    });
    expect(seen).toEqual([{ status: 200, body: { ok: true, applied: ["language"], restart: [] } }]);
    expect(live.language).toBe("fr");
  });
});
