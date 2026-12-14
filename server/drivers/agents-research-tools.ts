// start_research: a kept report from several sources, made for the person
// who asked (deep research plan lot 2). Definition only; agents-call.ts
// carries the call to /api/internal/research, the same shape as
// sagax_web_search (server/routes/web-search-internal.ts). The description is
// the only instruction and no skill repeats it. It is short on purpose: the
// room catalogs have little room left under their budgets
// (agents-catalog-wire.test.ts), and no budget moves for this tool. The
// question's length is checked by the route (shared/research.ts).
import { RESEARCH_TOOL_NAME } from "../../shared/research.ts";

export const RESEARCH_TOOL_DEFINITION = {
  name: RESEARCH_TOOL_NAME,
  description:
    "Start a research report for the person: a private page in their Library, built from web sources. Not for a quick lookup. research_id continues one already started.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      question: { type: "string" },
      research_id: { type: "string" },
    },
    required: ["question"],
  },
} as const;

export const RESEARCH_TOOL_NAMES: ReadonlySet<string> = new Set([RESEARCH_TOOL_NAME]);
