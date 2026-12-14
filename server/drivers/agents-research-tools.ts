// start_research: a kept report from several sources, made for the person of
// this conversation (deep research plan lot 2). Definition only;
// agents-call.ts carries the call to /api/internal/research, the same shape as
// sagax_web_search (server/routes/web-search-internal.ts). The tool
// description is the only instruction; no skill repeats it. A quick lookup
// stays sagax_web_search or the engine's own search.
import { RESEARCH_QUESTION_MAX, RESEARCH_TOOL_NAME } from "../../shared/research.ts";

export const RESEARCH_TOOL_DEFINITION = {
  name: RESEARCH_TOOL_NAME,
  description:
    "Start a deep research for the person: a kept report from several sources, written into a private Sagax page, kept after a restart and found in the Library as any page. Use it when they ask for a kept report on a subject; a quick lookup stays your own search or the web search tool this catalog shows. The research keeps going after your turn ends; tell the person it started.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      question: { type: "string", maxLength: RESEARCH_QUESTION_MAX, description: "What the report is about, as the person asked it." },
      page_id: { type: "string", description: "The run id, to go further on the same subject: the same report page gains a version." },
    },
    required: ["question"],
  },
} as const;

export const RESEARCH_TOOL_NAMES: ReadonlySet<string> = new Set([RESEARCH_TOOL_NAME]);