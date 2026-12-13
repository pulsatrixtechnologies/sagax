export type ToolTestOutcome = "passed" | "noCall" | "unused" | "timeout" | "unavailable";
export interface ToolTestResult {
  outcome: ToolTestOutcome;
  at: number;
  word?: string;
}
export type ToolTestState = ToolTestResult | { outcome: "running"; at: number; word?: string };
export type ToolTests = Record<string, ToolTestState>;

export function toolTestKey(provider: string, model: string) {
  return JSON.stringify([provider, model]);
}

export function savedToolTests(value: unknown): Record<string, ToolTestResult> {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(Object.entries(value).flatMap(([key, result]) => {
    if (!key.startsWith("[") || !result || !Number.isFinite(result.at)
      || !["passed", "noCall", "unused", "timeout", "unavailable"].includes(result.outcome)) return [];
    const { at, outcome, word } = result;
    return [[key, { at, outcome, ...(typeof word === "string" ? { word } : {}) }]];
  }));
}
