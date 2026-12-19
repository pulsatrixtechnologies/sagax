// progress_update (server/progress-registry.ts, #5655): the bots' window on
// their durable progress registry. Definition only; agents-call.ts carries a
// call to /api/internal/progress. Every word here is sent to the model on
// every turn: keep it short.
export const PROGRESS_TOOL_DEFINITIONS = [
  {
    name: "progress_update",
    description:
      "Your durable progress registry for this thread: objective, steps, facts, next step. It is in your prompt every turn and survives compaction and session renewal. read shows it; write sets the fields you pass (goal; steps replaces the list; fact/unfact add/remove one; next); clear removes it. Keep it current as you work.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        action: { type: "string", enum: ["read", "write", "clear"] },
        goal: { type: "string", maxLength: 500 },
        steps: {
          type: "array",
          maxItems: 30,
          items: {
            type: "object",
            additionalProperties: false,
            properties: { text: { type: "string", maxLength: 240 }, status: { type: "string", enum: ["pending", "done", "blocked"] } },
            required: ["text", "status"],
          },
        },
        fact: { type: "string", maxLength: 240 },
        unfact: { type: "string", maxLength: 240 },
        next: { type: "string", maxLength: 240 },
      },
      required: ["action"],
    },
  },
] as const;

export const PROGRESS_TOOL_NAMES: ReadonlySet<string> = new Set(PROGRESS_TOOL_DEFINITIONS.map((tool) => tool.name));