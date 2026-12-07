type HookOutput = { hookSpecificOutput?: { hookEventName: string; additionalContext: string }; followup_message?: string; decision?: "block"; reason?: string };
export function extractSessionReplies(value: unknown): { id: string; text: string }[];
export function runSessionHook(engine: string, data: Record<string, unknown>, endpoint: { port: number; token: string }): Promise<HookOutput>;
