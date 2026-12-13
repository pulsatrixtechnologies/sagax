import type { PlanAccount, PlanInstance } from "./plan-usage-types.ts";

export function directPlanRow(entry: PlanInstance): PlanAccount {
  return {
    id: entry.id,
    name: entry.displayName || "ChatGPT plan",
    driver: entry.driver,
    environment: {},
    instanceId: entry.id,
    instanceIds: [entry.id],
    directPlan: true,
  };
}

export function apiKeyRow(entry: PlanInstance, product: string): PlanAccount {
  return {
    id: entry.id,
    name: `${product} (API key)`,
    driver: entry.driver,
    environment: {},
    instanceId: entry.id,
    instanceIds: [entry.id],
    access: "api-key",
  };
}
