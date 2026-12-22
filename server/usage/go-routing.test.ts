import { expect, it, vi } from "vitest";
import { createAutoEnginesFor } from "../index-leaves/autoEnginesFor.ts";
import { modeEnginesNow } from "../index-leaves/modeEnginesNow.ts";
import { createNotePlanLimits } from "../index-leaves/notePlanLimits.ts";
import { createLimitFailoverHost, type LimitFailoverHostDeps } from "./limit-failover-host.ts";
import { LimitFailoverStore } from "./limit-failover.ts";
import { parseOpenCodeGoUsage } from "./opencode-usage.ts";
import { newPlanUsageAlerts, planUsedPercent, spentPlanUntil } from "./plan-usage-alerts.ts";
import type { PlanUsageReport } from "./plan-usage-types.ts";

it.each(["rolling", "weekly", "monthly"])("only holds Go models for a spent %s allowance", (window) => {
  const instanceId = "demo";
  const go = "opencode-go/alpha";
  const other = ["opencode/beta", "openrouter/gamma"];
  const instance = {
    instanceId, driverKind: "opencodeGo", enabled: true, adapter: { capabilities: {} },
    models: { default: go, options: [...[go, ...other].map(id => ({ id })), { id: "local/delta", local: true }] },
  };
  const host = {
    spentPlans: new Map<string, number>(), planUsedPercents: new Map<string, number>(),
    spentPlanUntil, planUsedPercent, accountMeter: { notePlan: vi.fn() },
    IDENTITY: { kind: "solo" }, approvalModeFor: () => "ask",
    registry: { get: () => instance, instances: () => [instance] },
    personalProviderInstances: { visible: () => true }, providerInstancesChanging: new Set<string>(),
    policyModelRefusal: () => false, consoleEngineAllowed: () => true, orgEngineTurnRefusal: () => false,
    autoPayerKey: () => "server", modelSwitchesFor: () => ({}), effectiveBotOwner: () => "ada",
    engineDisplayName: () => "Demo", autoCatalogLookup: () => true,
  };
  const autoEnginesFor = createAutoEnginesFor(() => host);
  const bot = { modelSelection: { instanceId, fast: { instanceId, model: go } } };
  const limitFailover = createLimitFailoverHost({
    store: new LimitFailoverStore({ file: null, now: Date.now }),
    now: Date.now, config: () => undefined,
    planLimitUntil: (payer: string, id: string) => host.spentPlans.get(`${payer}\0${id}`) ?? null,
  } as unknown as LimitFailoverHostDeps);
  const pick = () => modeEnginesNow({ ...host, autoEnginesFor, limitFailover }, bot, {}, false, true).modeOpen[0];
  const note = createNotePlanLimits(() => host);
  let resetsAt: string | null = new Date(Date.now() + 60000).toISOString();
  const report = (percent: number): PlanUsageReport => ({
    fetchedAt: new Date().toISOString(), providers: [{
      id: "opencode", name: "OpenCode Go", driver: "opencode", instanceId, ok: true,
      error: null, state: "windows", access: "subscription", failure: null,
      ...parseOpenCodeGoUsage({ go: { [window]: { percent, resetsAt } } })!,
    }],
  });
  note(report(100), "server");
  expect(spentPlanUntil(report(100).providers[0])).toBeNull();
  expect(planUsedPercent(report(100).providers[0])).toBeNull();
  expect(limitFailover.autoExcluded("server", [instance], "quick").size).toBe(0);
  expect(host.planUsedPercents.size).toBe(0);
  expect(host.accountMeter.notePlan).not.toHaveBeenCalled();
  expect(newPlanUsageAlerts(report(100), "server")).toEqual([]);
  const engine = pick();
  expect(engine.models.options).toEqual(other.map(id => ({ id })));
  expect(engine.models.default).not.toBe(go);
  expect(engine.fast).toBeUndefined();
  expect(engine.unranked).toMatchObject([{ id: "local/delta" }]);
  note(report(20), "server");
  expect(pick().fast.id).toBe(go);
  resetsAt = new Date(Date.now() - 1000).toISOString();
  note(report(100), "server");
  expect(pick().fast.id).toBe(go);
  resetsAt = null;
  note(report(100), "server");
  expect(pick().fast).toBeUndefined();
});
