const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** The last model call's place in the window. totalTokens when it is present. Otherwise the prompt plus the
 * answer. Input already includes the cache, and output already includes reasoning, so neither is added again.
 * Nothing when a count is missing or not a whole number. */
export function codexContextReading(last: { totalTokens?: unknown; inputTokens?: unknown; outputTokens?: unknown } | null | undefined): { contextTokens?: number } {
  if (!last) return {};
  const total = last.totalTokens;
  const input = last.inputTokens;
  const output = last.outputTokens;
  const context = count(total) ? total : count(input) && count(output) ? input + output : undefined;
  return count(context) ? { contextTokens: context } : {};
}
