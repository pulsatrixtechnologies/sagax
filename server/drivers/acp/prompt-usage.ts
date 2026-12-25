/** Token usage an agent reports once a prompt resolves, shared by the chat turn
 * (turn-prompt.ts) and the background one-shot call (background-text.ts).
 * opencode 1.18.25 keeps only the uncached share in inputTokens and reports
 * cache reads beside it (omitted when 0); some agents count them inside
 * inputTokens. totalTokens tells the two wire shapes apart. */
export interface ReportedTokenUsage {
  input?: number;
  output?: number;
  cachedRead?: number;
  total?: number;
}

export interface PromptTokenTotals {
  input: number;
  output: number;
  /** The cached part of `input`, absent when the agent reported no cache read. */
  cachedInput?: number;
}

export function promptUsageTotals(reported: ReportedTokenUsage): PromptTokenTotals {
  const input = reported.input ?? 0;
  const output = reported.output ?? 0;
  const cachedRead = typeof reported.cachedRead === "number" && reported.cachedRead > 0
    ? reported.cachedRead
    : null;
  const exclusive = cachedRead !== null
    && (typeof reported.total !== "number" || reported.total >= input + output + cachedRead);
  return {
    input: cachedRead !== null && exclusive ? input + cachedRead : input,
    output,
    // Cache writes stay out of `input`, exactly as in the Claude driver, and
    // an absent cache count emits no cachedInput key: absent is not zero.
    ...(cachedRead !== null
      ? { cachedInput: exclusive ? cachedRead : Math.min(cachedRead, input) }
      : {}),
  };
}