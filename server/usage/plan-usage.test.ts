import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, normalize } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearPlanUsageAlerts,
  clearPlanUsageCache,
  newPlanUsageAlerts,
  planUsageAlertText,
  fetchPlanUsage,
  fileCredentialReader,
  loadPlanUsage,
  parseClaudeUsage,
  parseCodexUsage,
  parseGrokUsage,
  planAccountsFromInstances,
  planUsedPercent,
  spentPlanUntil,
  type PlanAccount,
  type PlanFetch,
  type PlanResponse,
} from "./plan-usage.ts";

/** The host a faked request goes to, compared whole (never a substring of the URL). */
const hostOf = (url: string) => new URL(url).hostname;

const SECRET = "plan-usage-fixture-secret";
const NOW = 1_800_000_000_000;

beforeEach(() => {
  clearPlanUsageCache();
});

function jsonResponse(body: unknown, status = 200): PlanResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
}

function account(driver: PlanAccount["driver"], extras: Partial<PlanAccount> = {}): PlanAccount {
  return {
    id: driver,
    name: driver === "claude" ? "Claude" : driver === "codex" ? "Codex" : "Grok",
    driver,
    environment: {},
    ...extras,
  };
}

describe("plan usage parsers", () => {
  it("turns Claude utilization into remaining percent and keeps opus as a model window", () => {
    const parsed = parseClaudeUsage({
      five_hour: { utilization: 25, resets_at: "2026-09-26T12:00:00.000Z" },
      seven_day: { utilization: 40, resets_at: "2026-10-03T00:00:00.000Z" },
      five_hour_opus: { utilization: 10, resets_at: "2026-09-26T12:00:00.000Z" },
      seven_day_opus: { utilization: 15, resets_at: "2026-10-03T00:00:00.000Z" },
      seven_day_sonnet: { utilization: 8, resets_at: "2026-10-03T00:00:00.000Z" },
      access_token: SECRET,
      claudeAiOauth: { accessToken: SECRET },
    });
    expect(parsed.fiveHour).toMatchObject({ available: true, usedPercent: 25, remainingPercent: 75, resetsAt: "2026-09-26T12:00:00.000Z" });
    expect(parsed.weekly).toMatchObject({ available: true, usedPercent: 40, remainingPercent: 60 });
    expect(parsed.extra).toEqual([]);
    expect(parsed.models).toEqual([
      {
        name: "Opus",
        windows: [
          expect.objectContaining({ label: "5-hour", usedPercent: 10, remainingPercent: 90 }),
          expect.objectContaining({ label: "Weekly", usedPercent: 15, remainingPercent: 85, resetsAt: "2026-10-03T00:00:00.000Z" }),
        ],
      },
      {
        name: "Sonnet",
        windows: [
          expect.objectContaining({ label: "Weekly", usedPercent: 8, remainingPercent: 92 }),
        ],
      },
    ]);
    expect(JSON.stringify(parsed)).not.toContain(SECRET);
  });

  it("keeps seven_day_oauth_apps on an extra line instead of a model row", () => {
    const parsed = parseClaudeUsage({
      seven_day_oauth_apps: { utilization: 12, resets_at: "2026-10-03T00:00:00.000Z" },
    });
    expect(parsed.extra).toEqual([
      expect.objectContaining({ label: "Oauth Apps", usedPercent: 12, remainingPercent: 88 }),
    ]);
    expect(parsed.models).toEqual([]);
  });

  // Claude can report one model's own weekly limit (Fable's, for one) only in
  // its `limits` list, never as a `seven_day_*` key.
  it("shows a per-model weekly limit that arrives in the limits list", () => {
    const resetsAt = "2026-12-01T15:00:00.000Z";
    const parsed = parseClaudeUsage({
      five_hour: null,
      seven_day: { utilization: 79, resets_at: resetsAt },
      limits: [
        { kind: "weekly_scoped", group: "weekly", percent: 95, resets_at: resetsAt, scope: { model: { display_name: "Fable" } } },
      ],
    });
    expect(parsed.weekly).toMatchObject({ available: true, usedPercent: 79, remainingPercent: 21 });
    expect(parsed.models).toEqual([
      { name: "Fable", windows: [expect.objectContaining({ label: "Weekly", usedPercent: 95, remainingPercent: 5, resetsAt })] },
    ]);
    expect(parsed.extra).toEqual([]);
  });

  it("lists a model's weekly limit once when it comes both as a key and in the limits list", () => {
    const parsed = parseClaudeUsage({
      seven_day_opus: { utilization: 40, resets_at: "2026-12-01T15:00:00.000Z" },
      seven_day_fable: { utilization: 94 },
      limits: [
        { kind: "weekly_scoped", percent: 41, resets_at: 1_800_000_000, scope: { model: { display_name: "Opus 4.5" } } },
        { kind: "weekly_scoped", percent: 95, scope: { model: { display_name: "Fable" } } },
        { kind: "weekly_scoped", percent: 7, scope: { model: { display_name: "Haiku\nsk-ant-abc" } } },
        { kind: "session", percent: 10, scope: { model: { display_name: "Haiku" } } },
        { kind: "weekly_scoped", percent: "high", scope: { model: { display_name: "Sonnet" } } },
        { kind: "weekly_scoped", percent: 5, scope: {} },
        null,
      ],
    });
    expect(parsed.models).toEqual([
      { name: "Opus", windows: [expect.objectContaining({ label: "Weekly", usedPercent: 40 })] },
    ]);
    expect(parsed.extra).toEqual([expect.objectContaining({ label: "Fable", usedPercent: 94 })]);
  });

  it("still shows a model's weekly limit from the limits list when only its 5-hour window comes as a key", () => {
    const parsed = parseClaudeUsage({
      five_hour_fable: { utilization: 30 },
      limits: [{ kind: "weekly_scoped", percent: 95, scope: { model: { display_name: "Fable" } } }],
    });
    expect(parsed.models).toEqual([
      { name: "Fable", windows: [expect.objectContaining({ label: "Weekly", usedPercent: 95 })] },
    ]);
    expect(parsed.extra).toEqual([expect.objectContaining({ label: "Fable", usedPercent: 30 })]);
  });

  it("classifies Codex windows by duration and does not stuff a 30-day window into weekly", () => {
    const parsed = parseCodexUsage({
      plan_type: "plus",
      access_token: SECRET,
      rate_limit: {
        primary_window: { used_percent: 10, limit_window_seconds: 18000, reset_at: 1_800_000_000 },
        secondary_window: { used_percent: 40, limit_window_seconds: 604800, reset_at: 1_800_000_000 },
      },
      additional_rate_limits: [
        { used_percent: 5, limit_window_seconds: 30 * 86400, reset_at: 1_800_000_000_000 },
      ],
    });
    expect(parsed.plan).toBe("plus");
    expect(parsed.fiveHour).toMatchObject({
      available: true,
      usedPercent: 10,
      remainingPercent: 90,
      resetsAt: new Date(1_800_000_000_000).toISOString(),
    });
    expect(parsed.weekly).toMatchObject({ available: true, usedPercent: 40, remainingPercent: 60 });
    expect(parsed.extra).toEqual([
      expect.objectContaining({
        label: "30-day",
        usedPercent: 5,
        remainingPercent: 95,
        resetsAt: new Date(1_800_000_000_000).toISOString(),
      }),
    ]);
    expect(parsed.models).toEqual([]);
    expect(JSON.stringify(parsed)).not.toContain(SECRET);
  });

  it("keeps Codex model windows separate from the account plan", () => {
    const parsed = parseCodexUsage({
      plan_type: "pro",
      rate_limit: {
        primary_window: { used_percent: 10, limit_window_seconds: 18000, reset_at: 1_800_000_000 },
        secondary_window: { used_percent: 40, limit_window_seconds: 604800, reset_at: 1_800_000_000 },
      },
      additional_rate_limits: [
        {
          limit_name: "GPT-5.3-Codex-Spark",
          rate_limit: {
            primary_window: { used_percent: 5, limit_window_seconds: 18000, reset_at: 1_800_000_000 },
            secondary_window: { used_percent: 12, limit_window_seconds: 604800, reset_at: 1_800_000_000 },
          },
        },
      ],
    });
    expect(parsed.fiveHour.usedPercent).toBe(10);
    expect(parsed.weekly.usedPercent).toBe(40);
    expect(parsed.models).toEqual([
      {
        name: "GPT-5.3-Codex-Spark",
        windows: [
          expect.objectContaining({ label: "5-hour", usedPercent: 5, remainingPercent: 95 }),
          expect.objectContaining({ label: "Weekly", usedPercent: 12, remainingPercent: 88 }),
        ],
      },
    ]);
  });

  it("reports Grok weekly credits without inventing a 5-hour window", () => {
    const parsed = parseGrokUsage(
      {
        access_token: SECRET,
        config: {
          creditUsagePercent: 8,
          currentPeriod: { type: "WEEK", start: "2026-09-26T00:00:00.000Z", end: "2026-10-03T00:00:00.000Z" },
          productUsage: [
            { product: "GrokBuild", usagePercent: 8 },
            { product: "GrokChat", usagePercent: 2 },
          ],
        },
      },
      {
        config: {
          onDemandCap: { val: 100 },
          onDemandUsed: { val: 40 },
          currentPeriod: { type: "MONTH", end: "2026-10-26T00:00:00.000Z" },
        },
      },
      { settings: { subscription_tier_display: "SuperGrok", access_token: SECRET } },
    );
    expect(parsed.plan).toBe("SuperGrok");
    expect(parsed.fiveHour).toEqual({ available: false, remainingPercent: null, usedPercent: null, resetsAt: null });
    expect(parsed.weekly).toMatchObject({
      available: true,
      usedPercent: 8,
      remainingPercent: 92,
      resetsAt: "2026-10-03T00:00:00.000Z",
    });
    expect(parsed.extra).toEqual([
      expect.objectContaining({ label: "Monthly", usedPercent: 40, remainingPercent: 60 }),
    ]);
    expect(parsed.models).toEqual([
      { name: "Grok Build", windows: [expect.objectContaining({ label: "Weekly", usedPercent: 8, remainingPercent: 92 })] },
      { name: "Grok Chat", windows: [expect.objectContaining({ label: "Weekly", usedPercent: 2, remainingPercent: 98 })] },
    ]);
    expect(JSON.stringify(parsed)).not.toContain(SECRET);
  });
});

describe("the short window's length (#4418)", () => {
  it("carries the vendor's hours on the short window only: Claude's five, Codex and Grok as reported", () => {
    const claude = parseClaudeUsage({ five_hour: { utilization: 25, resets_at: null }, seven_day: { utilization: 40, resets_at: null } });
    expect(claude.fiveHour.hours).toBe(5);
    expect(claude.weekly.hours).toBeUndefined();
    const codex = parseCodexUsage({
      rate_limit: {
        primary_window: { used_percent: 10, limit_window_seconds: 4 * 3600, reset_at: 1_800_000_000 },
        secondary_window: { used_percent: 40, limit_window_seconds: 604800, reset_at: 1_800_000_000 },
      },
    });
    expect(codex.fiveHour).toMatchObject({ available: true, usedPercent: 10, hours: 4 });
    expect(codex.weekly.hours).toBeUndefined();
    const grok = parseGrokUsage({ config: { creditUsagePercent: 30, currentPeriod: { type: "SIX_HOUR", start: "2026-09-26T00:00:00.000Z", end: "2026-09-26T06:00:00.000Z" } } });
    expect(grok.fiveHour).toMatchObject({ available: true, usedPercent: 30, hours: 6 });
    // a window the vendor does not report stays bare: no hours, no zero
    expect(parseClaudeUsage({ seven_day: { utilization: 1, resets_at: null } }).fiveHour).toEqual({ available: false, remainingPercent: null, usedPercent: null, resetsAt: null });
  });
});

describe("plan usage fetcher", () => {
  it.each([
    [200, true, "windows"],
    [200, false, "windows"],
    [401, true, "error"],
    [401, false, "signed-out"],
    [503, true, "error"],
  ] as const)("checks locally expired Claude access only on manual refresh (%i, renewable %s)", async (status, renewable, state) => {
    const fetchImpl = vi.fn<PlanFetch>(async () => jsonResponse({ five_hour: { utilization: 25 } }, status));
    const input = {
      accounts: [account("claude")],
      now: NOW,
      fetch: fetchImpl,
      credentials: fileCredentialReader({
        now: () => NOW,
        env: { HOME: tmpdir() },
        readText: () => JSON.stringify({
          claudeAiOauth: { accessToken: SECRET, expiresAt: NOW - 1, refreshToken: renewable ? "renew" : undefined },
        }),
      }),
    };
    const poll = await loadPlanUsage({ ...input, bypassCache: true });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(poll.providers[0]?.state).toBe(renewable ? "error" : "signed-out");
    const report = await loadPlanUsage({ ...input, refresh: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[1].headers.Authorization).toBe(`Bearer ${SECRET}`);
    expect(report.providers[0]?.state).toBe(state);
    if (status === 200) expect(report.providers[0]?.fiveHour.usedPercent).toBe(25);
    else if (renewable) expect(report.providers[0]?.failure?.kind).toBe("renewing");
    expect(JSON.stringify(report)).not.toContain(SECRET);
  });

  it.each(["keychain", "environment"])("prefers current %s access over an expired Claude file on refresh", async (source) => {
    const fetchImpl = vi.fn<PlanFetch>(async () => jsonResponse({ five_hour: { utilization: 25 } }));
    const credentials = fileCredentialReader({
      now: () => NOW,
      env: { HOME: tmpdir(), CLAUDE_CODE_OAUTH_TOKEN: "current-env" },
      readText: () => JSON.stringify({ claudeAiOauth: { accessToken: SECRET, expiresAt: NOW - 1 } }),
      readClaudeKeychain: () => source === "keychain" ? JSON.stringify({ claudeAiOauth: { accessToken: "current-key" } }) : null,
    });
    await loadPlanUsage({ accounts: [account("claude")], refresh: true, credentials, fetch: fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[1].headers.Authorization).toBe(source === "keychain" ? "Bearer current-key" : "Bearer current-env");
  });

  it("does not call fetch when the Claude token is expired", async () => {
    const fetchImpl = vi.fn<PlanFetch>();
    const configDir = join(tmpdir(), "omb-plan-usage-claude");
    const reads: string[] = [];
    const report = await fetchPlanUsage([account("claude", { id: "work", name: "Work Claude", configDir })], {
      fetch: fetchImpl,
      now: () => NOW,
      credentials: fileCredentialReader({
        now: () => NOW,
        env: { HOME: tmpdir(), USERPROFILE: tmpdir() },
        readText: (path) => {
          reads.push(path);
          return JSON.stringify({ claudeAiOauth: { accessToken: SECRET, expiresAt: NOW - 60_000 } });
        },
      }),
    });
    expect(reads.map((path) => path.replaceAll("\\", "/"))).toEqual([
      `${configDir.replaceAll("\\", "/")}/.credentials.json`,
    ]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(report.providers).toEqual([
      expect.objectContaining({ id: "work", name: "Work Claude", driver: "claude", ok: false, error: "Not signed in", state: "signed-out" }),
    ]);
    expect(JSON.stringify(report)).not.toContain(SECRET);
  });

  it("reads a Claude keychain token when the credentials file has none", async () => {
    const token = "claude-keychain-fixture-token";
    const fetchImpl = vi.fn<PlanFetch>(async () => jsonResponse({
      five_hour: { utilization: 25, resets_at: "2026-09-26T12:00:00.000Z" },
      seven_day: { utilization: 40, resets_at: "2026-10-03T00:00:00.000Z" },
    }));
    const services: string[] = [];
    const report = await fetchPlanUsage([account("claude")], {
      fetch: fetchImpl,
      now: () => NOW,
      credentials: fileCredentialReader({
        now: () => NOW,
        env: { HOME: tmpdir(), USERPROFILE: tmpdir() },
        readText: () => null,
        readClaudeKeychain: async (service) => {
          services.push(service);
          return service === "Claude Code-credentials"
            ? JSON.stringify({ claudeAiOauth: { accessToken: token } })
            : null;
        },
      }),
    });
    expect(services).toEqual(["Claude Code-credentials"]);
    expect(fetchImpl.mock.calls[0]?.[1].headers.Authorization).toBe(`Bearer ${token}`);
    expect(JSON.stringify(report)).not.toContain(token);
  });

  // #9040: a login the CLI manages outside its credentials file (its own
  // sign-in token in the environment) still answers for the plan windows.
  it("#9040: reads the Claude sign-in the CLI manages outside the credentials file", async () => {
    const token = "claude-env-signin-fixture-token";
    const fetchImpl = vi.fn<PlanFetch>(async () => jsonResponse({
      five_hour: { utilization: 25, resets_at: "2026-09-26T12:00:00.000Z" },
      seven_day: { utilization: 40, resets_at: "2026-10-03T00:00:00.000Z" },
    }));
    const report = await fetchPlanUsage([account("claude")], {
      fetch: fetchImpl,
      now: () => NOW,
      credentials: fileCredentialReader({
        now: () => NOW,
        env: { HOME: tmpdir(), USERPROFILE: tmpdir(), CLAUDE_CODE_OAUTH_TOKEN: token },
        readText: () => null,
      }),
    });
    expect(fetchImpl.mock.calls[0]?.[1].headers.Authorization).toBe(`Bearer ${token}`);
    expect(report.providers).toEqual([
      expect.objectContaining({ driver: "claude", ok: true, state: "windows", weekly: expect.objectContaining({ usedPercent: 40, remainingPercent: 60 }) }),
    ]);
    expect(JSON.stringify(report)).not.toContain(token);
  });

  // A custom login directory runs without the parent's OAuth token
  // (CLAUDE_ACCOUNT_ENV_KEYS), so it never borrows the env sign-in.
  it("#9040: a custom login directory never borrows the parent's env sign-in", async () => {
    const token = "claude-env-signin-other-fixture";
    const configDir = normalize(join(tmpdir(), "omb-plan-usage-claude-envdir"));
    const fetchImpl = vi.fn<PlanFetch>();
    const report = await fetchPlanUsage([account("claude", { configDir })], {
      fetch: fetchImpl,
      now: () => NOW,
      credentials: fileCredentialReader({
        now: () => NOW,
        env: { HOME: tmpdir(), USERPROFILE: tmpdir(), CLAUDE_CONFIG_DIR: configDir, CLAUDE_CODE_OAUTH_TOKEN: token },
        readText: () => null,
      }),
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(report.providers).toEqual([
      expect.objectContaining({ driver: "claude", ok: false, state: "signed-out" }),
    ]);
  });

  it("asks the keychain only for the custom config dir service", async () => {
    const token = "claude-keychain-other-token";
    const configDir = normalize(join(tmpdir(), "omb-plan-usage-claude-other"));
    const suffixed = `Claude Code-credentials-${createHash("sha256").update(configDir).digest("hex").slice(0, 8)}`;
    const fetchImpl = vi.fn<PlanFetch>(async () => jsonResponse({
      five_hour: { utilization: 25, resets_at: "2026-09-26T12:00:00.000Z" },
      seven_day: { utilization: 40, resets_at: "2026-10-03T00:00:00.000Z" },
    }));
    const services: string[] = [];
    const report = await fetchPlanUsage([account("claude", { configDir })], {
      fetch: fetchImpl,
      now: () => NOW,
      credentials: fileCredentialReader({
        now: () => NOW,
        env: { HOME: tmpdir(), USERPROFILE: tmpdir() },
        readText: () => null,
        readClaudeKeychain: (service) => {
          services.push(service);
          return service === suffixed
            ? JSON.stringify({ claudeAiOauth: { accessToken: token } })
            : null;
        },
      }),
    });
    expect(services[0]).toBe(suffixed);
    expect(services).toEqual([suffixed]);
    expect(fetchImpl.mock.calls[0]?.[1].headers.Authorization).toBe(`Bearer ${token}`);
    expect(JSON.stringify(report)).not.toContain(token);
  });

  it("does not use the default Claude keychain login for a custom config dir", async () => {
    const defaultToken = "claude-keychain-default-token";
    const configDir = normalize(join(tmpdir(), "omb-plan-usage-claude-custom"));
    const suffixed = `Claude Code-credentials-${createHash("sha256").update(configDir).digest("hex").slice(0, 8)}`;
    const fetchImpl = vi.fn<PlanFetch>(async () => jsonResponse({}));
    const services: string[] = [];
    const report = await fetchPlanUsage([account("claude", { id: "work", name: "Work Claude", configDir })], {
      fetch: fetchImpl,
      now: () => NOW,
      credentials: fileCredentialReader({
        now: () => NOW,
        env: { HOME: tmpdir(), USERPROFILE: tmpdir() },
        readText: () => null,
        readClaudeKeychain: (service) => {
          services.push(service);
          return service === "Claude Code-credentials"
            ? JSON.stringify({ claudeAiOauth: { accessToken: defaultToken } })
            : null;
        },
      }),
    });
    expect(services).toEqual([suffixed]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(report.providers[0]).toMatchObject({ ok: false, error: "Not signed in", state: "signed-out" });
    expect(JSON.stringify(report)).not.toContain(defaultToken);
  });

  it("turns a 401 into signed-out without throwing and still returns the other provider", async () => {
    const fetchImpl = vi.fn<PlanFetch>(async (url) => {
      if (hostOf(url) === "api.anthropic.com") return jsonResponse(SECRET, 401);
      return jsonResponse({
        rate_limit: {
          primary_window: { used_percent: 10, limit_window_seconds: 18000, reset_at: 1_800_000_000 },
          secondary_window: { used_percent: 40, limit_window_seconds: 604800, reset_at: 1_800_000_000 },
        },
      });
    });
    const report = await fetchPlanUsage(
      [account("claude"), account("codex")],
      {
        fetch: fetchImpl,
        now: () => NOW,
        credentials: {
          read: (entry) => ({ token: SECRET, accountId: entry.driver === "codex" ? "acct-1" : null, expired: false }),
        },
      },
    );
    expect(report.providers.map((provider) => [provider.driver, provider.ok, provider.error])).toEqual([
      ["claude", false, "Not signed in"],
      ["codex", true, null],
    ]);
    expect(report.providers[1]?.fiveHour.remainingPercent).toBe(90);
    expect(report.providers[1]?.weekly.remainingPercent).toBe(60);
    const codexCall = fetchImpl.mock.calls.find((call) => hostOf(call[0]) === "chatgpt.com");
    expect(codexCall?.[1].headers["ChatGPT-Account-Id"]).toBe("acct-1");
    expect(codexCall?.[1].headers.Authorization).toBe(`Bearer ${SECRET}`);
    expect(JSON.stringify(report)).not.toContain(SECRET);
  });

  it("reads a Grok login map, skips expired entries, and ignores a settings failure", async () => {
    const fresh = "grok-fresh-fixture-token";
    const stale = "grok-stale-fixture-token";
    const fetchImpl = vi.fn<PlanFetch>(async (url) => {
      if (url.includes("format=credits")) {
        return jsonResponse({
          config: { creditUsagePercent: 8, currentPeriod: { type: "WEEK", end: "2026-10-03T00:00:00.000Z" } },
        });
      }
      if (url.endsWith("/v1/settings")) return jsonResponse("nope", 500);
      return jsonResponse({ config: { creditUsagePercent: 40, currentPeriod: { type: "MONTH", end: "2026-10-26T00:00:00.000Z" } } });
    });
    const report = await fetchPlanUsage([account("grok", { name: "Grok" })], {
      fetch: fetchImpl,
      now: () => NOW,
      credentials: fileCredentialReader({
        now: () => NOW,
        env: { HOME: tmpdir(), USERPROFILE: tmpdir() },
        readText: () => JSON.stringify({
          old: { key: stale, expires_at: NOW - 60_000 },
          current: { key: fresh, expires_at: NOW + 60_000 },
        }),
      }),
    });
    expect(fetchImpl.mock.calls[0]?.[1].headers.Authorization).toBe(`Bearer ${fresh}`);
    expect(fetchImpl.mock.calls[0]?.[1].headers["X-XAI-Token-Auth"]).toBe("xai-grok-cli");
    expect(report.providers[0]).toMatchObject({
      ok: true,
      error: null,
      plan: null,
      fiveHour: { available: false },
      weekly: { available: true, remainingPercent: 92, usedPercent: 8 },
    });
    expect(report.providers[0]?.extra[0]).toMatchObject({ label: "Monthly", remainingPercent: 60 });
    expect(JSON.stringify(report)).not.toContain(fresh);
    expect(JSON.stringify(report)).not.toContain(stale);
  });

  it("caches a report for 45 seconds unless refresh is set", async () => {
    const fetchImpl = vi.fn<PlanFetch>(async () => jsonResponse({
      five_hour: { utilization: 25, resets_at: "2026-09-26T12:00:00.000Z" },
      seven_day: { utilization: 40, resets_at: "2026-10-03T00:00:00.000Z" },
    }));
    const accounts = [account("claude")];
    const credentials = { read: () => ({ token: SECRET, accountId: null, expired: false }) };
    await loadPlanUsage({ accounts, now: NOW, fetch: fetchImpl, credentials });
    await loadPlanUsage({ accounts, now: NOW + 10_000, fetch: fetchImpl, credentials });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await loadPlanUsage({ accounts, refresh: true, now: NOW + 11_000, fetch: fetchImpl, credentials });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await loadPlanUsage({ accounts, now: NOW + 11_000 + 45_000, fetch: fetchImpl, credentials });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("does not share the cache when GROK_HOME changes", async () => {
    const fetchImpl = vi.fn<PlanFetch>(async () => jsonResponse({
      five_hour: { utilization: 25, resets_at: "2026-09-26T12:00:00.000Z" },
      seven_day: { utilization: 40, resets_at: "2026-10-03T00:00:00.000Z" },
    }));
    const credentials = { read: () => ({ token: SECRET, accountId: null, expired: false }) };
    await loadPlanUsage({
      accounts: [account("claude", { id: "same", environment: { GROK_HOME: "/tmp/one" } })],
      now: NOW,
      fetch: fetchImpl,
      credentials,
    });
    await loadPlanUsage({
      accounts: [account("claude", { id: "same", environment: { GROK_HOME: "/tmp/two" } })],
      now: NOW + 1_000,
      fetch: fetchImpl,
      credentials,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("lists configured Claude, Codex, and Grok accounts and skips other engines", () => {
    expect(planAccountsFromInstances({
      claude: { driver: "claudeAgent", displayName: "  Personal Claude  ", config: { configDir: "/tmp/claude" } },
      codex: { driver: "codex" },
      grok: { driver: "grokAgent", environment: { GROK_HOME: "/tmp/grok" } },
      cursor: { driver: "cursorAgent", displayName: "Cursor" },
      api: { driver: "grok", displayName: "Grok API" },
    })).toEqual([
      { id: "claude", name: "Personal Claude", driver: "claude", environment: {}, configDir: "/tmp/claude", instanceId: "claude", instanceIds: ["claude"] },
      { id: "codex", name: "Codex", driver: "codex", environment: {}, instanceId: "codex", instanceIds: ["codex"] },
      { id: "grok", name: "Grok", driver: "grok", environment: { GROK_HOME: "/tmp/grok" }, instanceId: "grok", instanceIds: ["grok"] },
    ]);
  });

  it("#0867: an instance folded on a shared login is listed on the row it folds into", () => {
    const rows = planAccountsFromInstances({
      "claude-opus": { driver: "claudeAgent", displayName: "Opus" },
      claude: { driver: "claudeAgent" },
      chatgpt: { driver: "codex", config: { authMode: "chatgpt-plan" } },
      codex: { driver: "codex" },
      work: { driver: "claudeAgent", config: { configDir: "/tmp/work-claude" } },
    });
    expect(rows.map((row) => [row.id, row.instanceId, row.instanceIds])).toEqual([
      ["claude", "claude", ["claude", "claude-opus"]],
      ["codex", "codex", ["codex"]],
      ["work", "work", ["work"]],
      ["chatgpt", "chatgpt", ["chatgpt"]],
    ]);
  });
});

describe("plan threshold alerts (J4)", () => {
  const row = (used: number, resetsAt = "2026-10-27T00:00:00Z") => ({
    id: "claude", name: "Claude", state: "windows",
    fiveHour: { available: false, usedPercent: null, remainingPercent: null, resetsAt: null },
    weekly: { available: true, usedPercent: used, remainingPercent: 100 - used, resetsAt },
  });
  const report = (used: number, resetsAt?: string) => ({ fetchedAt: "", providers: [row(used, resetsAt)] }) as never;
  beforeEach(() => clearPlanUsageAlerts());

  it("warns once at the line, again when spent, and again after the reset", () => {
    expect(newPlanUsageAlerts(report(79), "p")).toEqual([]);
    expect(newPlanUsageAlerts(report(82), "p")).toMatchObject([{ window: "weekly", level: "warn", usedPercent: 82 }]);
    expect(newPlanUsageAlerts(report(90), "p")).toEqual([]);
    expect(newPlanUsageAlerts(report(100), "p")).toMatchObject([{ level: "limit" }]);
    expect(newPlanUsageAlerts(report(85, "2026-11-03T00:00:00Z"), "p")).toHaveLength(1);
    expect(newPlanUsageAlerts(report(85, "2026-11-03T00:00:00Z"), "other")).toHaveLength(1);
  });

  it("uses the configured line", () => {
    expect(newPlanUsageAlerts(report(60), "p", 50)).toHaveLength(1);
    expect(planUsageAlertText({ providerId: "c", provider: "Claude", window: "weekly", level: "warn", usedPercent: 82, resetsAt: null }).title).toBe("Claude: 82% of your weekly limit used");
  });

  // 2026-11-02: a spent window is what the usage-limit failover holds the
  // engine on (its provider's own reset), never a guess.
  it("says until when a plan is spent: the latest reset of its windows at 100 %", () => {
    expect(spentPlanUntil(row(99) as never)).toBeNull();
    expect(spentPlanUntil(row(100) as never)).toBe(Date.parse("2026-10-27T00:00:00Z"));
    const both = { ...row(100, "2026-11-05T18:00:00Z"), fiveHour: { available: true, usedPercent: 100, remainingPercent: 0, resetsAt: "2026-11-02T18:00:00Z" } };
    expect(spentPlanUntil(both as never)).toBe(Date.parse("2026-11-05T18:00:00Z"));
    // A spent window with no reset, or a row that read no windows: Sagax cannot say until when.
    expect(spentPlanUntil({ ...row(100), weekly: { available: true, usedPercent: 100, remainingPercent: 0, resetsAt: null } } as never)).toBeNull();
    expect(spentPlanUntil({ ...row(100), state: "error" } as never)).toBeNull();
  });

  // 2026-11-02 (review): a weekly window at 100 % with Claude's extra usage still on is no spent plan: the engine
  // answers on its extra usage, and Sagax's quick pick must not skip it. Spent extra usage leaves the plan spent.
  it("never reads a plan as spent while its extra usage or credit is left", () => {
    const weekly = "2026-11-05T18:00:00Z";
    const claude = (extra: number) => {
      const windows = parseClaudeUsage({ seven_day: { utilization: 100, resets_at: weekly }, extra_usage: { is_enabled: true, utilization: extra } });
      return { ...row(100, weekly), ...windows, state: "windows" };
    };
    expect(claude(24).extra).toEqual([expect.objectContaining({ label: "Extra Usage", remainingPercent: 76 })]);
    expect(spentPlanUntil(claude(24) as never)).toBeNull();
    expect(spentPlanUntil(claude(100) as never)).toBe(Date.parse(weekly));
    // Extra usage turned off: Claude reports no line for it, and the spent window stands.
    const off = { ...row(100, weekly), ...parseClaudeUsage({ seven_day: { utilization: 100, resets_at: weekly }, extra_usage: { is_enabled: false, utilization: null } }), state: "windows" };
    expect(off.extra).toEqual([]);
    expect(spentPlanUntil(off as never)).toBe(Date.parse(weekly));
    // A credit balance left on a row (Grok's), whatever its windows say.
    const credits = { ...row(100, weekly), extra: [{ label: "Credits", usedPercent: 40, remainingPercent: 60, resetsAt: null }] };
    expect(spentPlanUntil(credits as never)).toBeNull();
    // Any other extra window at 100 % is no allowance.
    const oauth = { ...row(100, weekly), extra: [{ label: "Oauth Apps", usedPercent: 10, remainingPercent: 90, resetsAt: null }] };
    expect(spentPlanUntil(oauth as never)).toBe(Date.parse(weekly));
  });

  it("reports the fullest window used-percent for same-provider rotation (#2192)", () => {
    expect(planUsedPercent(row(42) as never)).toBe(42);
    expect(planUsedPercent({
      ...row(40),
      fiveHour: { available: true, usedPercent: 91, remainingPercent: 9, resetsAt: "2026-10-27T00:00:00Z" },
    } as never)).toBe(91);
    expect(planUsedPercent({ ...row(50), state: "error" } as never)).toBeNull();
  });
});

it.each(["scope_missing", "invalid_token"])("keeps a safe provider refusal for %s (#11713)", async (code) => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const message = "Read denied. " + SECRET + " alice@example.test https://example.test/read?q=privateQuery\ntoken=privateToken\nAuthorization: Bearer privateHeader\nX-Api-Key: privateKey";
    const report = await fetchPlanUsage([account("grok")], {
      fetch: async () => jsonResponse({ error: { code, message, extra: "privateExtra" } }, 403),
      credentials: { read: () => ({ token: SECRET, accountId: null, expired: false }) },
      now: () => NOW,
    });
    for (const output of [JSON.stringify(report), JSON.stringify(log.mock.calls)]) {
      expect(output.includes(SECRET) || /private|alice|example\.test|Authorization/i.test(output)).toBe(false);
      expect(output).toContain(code);
      expect(output).not.toContain("Read denied");
    }
    expect(report.providers[0]?.failure).toMatchObject({ kind: "http", status: 403, reconnect: code === "invalid_token" });
  } finally {
    log.mockRestore();
  }
});
