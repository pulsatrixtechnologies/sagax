import { randomUUID } from "node:crypto";
import { resolveHarness } from "../models/resolve-harness.ts";
import type { ProviderCatalog } from "../../shared/provider-catalog.ts";
import { modelOffer } from "../../shared/offered-models.ts";
import { toolTestKey, type ToolTests, type ToolTestState, type ToolTestOutcome } from "../../shared/model-tool-test.ts";
import { providerFailure, testModelTools } from "../models/model-tool-test.ts";
import type { PersonSettingsStore } from "../people/person-settings.ts";
import type { ProviderInstance, TurnAccessInput } from "../contracts.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { PASS, type RouteHandler } from "./table.ts";

interface Dependencies {
  owner(auth: RequestAuth): string | null;
  settings: PersonSettingsStore;
  organization: boolean;
  catalog(auth: RequestAuth): Promise<ProviderCatalog>;
  engine(id: string): ProviderInstance | undefined;
  disabled(): readonly string[];
  defaults(owner: string): Record<string, string>;
  account(owner: string, thread: string, driver: string, model: string, current: string, pool: string[]): string | undefined;
  access(owner: string, thread: string, engine: ProviderInstance, model: string): Promise<TurnAccessInput | undefined>;
  run<T>(owner: string, model: string, driver: string, work: () => Promise<T>): Promise<T>;
  cleanup(thread: string): void;
}

export function createModelToolTests(deps: Dependencies): RouteHandler {
  const active = new Map<string, ToolTests>();
  return async ({ req, res, path, method, auth, json, readBody }) => {
    if (path !== "/api/me/models/tool-tests" || (method !== "GET" && method !== "POST")) return PASS;
    res.setHeader("cache-control", "no-store");
    const owner = deps.owner(auth);
    if (!owner) return json(res, 403, { error: "Sign in to test a model." });
    const status = () => ({ ...deps.settings.get(owner).toolTests, ...active.get(owner) });
    if (method === "GET") return json(res, 200, status());
    if (!String(req.headers["content-type"]).toLowerCase().startsWith("application/json")) return json(res, 415, {});
    const body = await readBody(req).catch(() => null) as { provider?: string; model?: string; instances?: unknown } | null;
    if (typeof body?.provider !== "string" || typeof body.model !== "string") return json(res, 400, {});
    const { provider, model } = body;
    const key = toolTestKey(provider, model);
    const catalog = await deps.catalog(auth);
    const row = catalog.providers.find(p => p.id === provider)?.models.find(m => m.id === model);
    const switches = { org: [...deps.disabled()], mine: null };
    if (!row) return json(res, 404, {});
    // The row may omit a disconnected account. Its list can only narrow
    // the viewer's live catalog, never supply an engine or model of its own.
    const ready = Array.isArray(body.instances) ? new Set(body.instances) : null;
    const candidates = row.engines.filter(e => (!ready || ready.has(e.instanceId))
      && modelOffer(switches, e.instanceId, e.model) !== "adminOff" && deps.engine(e.instanceId)?.enabled);
    const selection = candidates[0];
    if (!selection) return json(res, 404, {});
    const resolved = resolveHarness({ catalog, selection, place: deps.organization ? "organization" : "solo", defaults: deps.defaults(owner) });
    const selected = resolved.ok ? resolved.selection : selection;
    const home = candidates.find(e => e.instanceId === selected.instanceId && e.model === selected.model) ?? selection;
    const running = active.get(owner) ?? {};
    if (running[key]) return json(res, 200, status());
    const threadId = randomUUID();
    const pool = candidates.filter(e => e.harness === home.harness && e.model === home.model).map(e => e.instanceId);
    const account = pool.length > 1 ? deps.account(owner, threadId, home.harness, home.model, home.instanceId, pool) : undefined;
    const engine = deps.engine(account && pool.includes(account) ? account : home.instanceId);
    if (!engine?.enabled) return json(res, 404, {});
    active.set(owner, running);
    const state: ToolTestState = { outcome: "running", at: Date.now() };
    running[key] = state;
    let outcome: ToolTestOutcome;
    try {
      const access = await deps.access(owner, threadId, engine, home.model);
      outcome = await deps.run(owner, home.model, engine.driverKind, () =>
        testModelTools(engine.adapter, { threadId, principalId: owner, model: home.model, access },
          word => { state.word = word; }));
    } catch (error) {
      outcome = providerFailure(error);
    } finally {
      deps.cleanup(threadId);
      delete running[key];
      if (!Object.keys(running).length) active.delete(owner);
    }
    deps.settings.setToolTest(owner, key, { ...state, at: Date.now(), outcome });
    return json(res, 200, status());
  };
}
