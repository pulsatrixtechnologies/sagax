// The page store tools carried to the internal route (server/routes/
// artifacts.ts), which checks and stores in the page registry
// (server/pages/page-source-store.ts). They live here rather than in
// agents-call.ts, which is at its size ratchet; callTool hands these names
// over and returns the answer as it stands.
//
// One model, the page (D-20261209-036, D-20261210-009, M-20261210-003):
//   - propose_page makes or revises a page through the page card route; with
//     a source, an interval or a pause, or on a page that refreshes itself
//     (an art_ id), through the page store; in a room, where the page card
//     is refused, through the page store too (the room's own visibility);
//   - list_pages and delete_page: this bot's pages for this conversation's
//     person, never another person's;
//   - save_artifact, update_artifact, list_artifacts and delete_artifact are
//     no longer listed and still answer, with pages.
import type { ToolCallContext, ToolCallResult } from "./agents-call-types.ts";
import type { Json } from "./agents-client.ts";
import { CLAUDE_ARTIFACT_TOOL_NAME } from "./agents-artifact-tools.ts";
import { callCardTool } from "./agents-call-cards.ts";
import { callClaudeArtifactTool } from "./agents-call-claude-artifact.ts";
import { artifactOnlyNeeds, isArtifactId, PAGES_ROOM_REFUSAL } from "../../shared/artifacts.ts";

export { ARTIFACT_TOOL_NAMES } from "./agents-artifact-tools.ts";

type StoreTool = "save_artifact" | "update_artifact" | "list_pages" | "delete_page";

async function viaStore(tool: StoreTool, args: Record<string, unknown>, context: ToolCallContext): Promise<ToolCallResult> {
  const { ok, body } = await context.client.apiResponse("/api/internal/artifacts", {
    method: "POST",
    body: JSON.stringify({ tool, args }),
  });
  if (!ok) return { text: String(body.error ?? "The page could not be saved."), isError: true };
  if (tool === "list_pages") return { text: JSON.stringify(body.pages ?? []) };
  if (tool === "delete_page") return { text: "Deleted." };
  const page = body.artifact as { id?: unknown; source?: unknown } | undefined;
  const id = String(page?.id ?? "");
  const refresh = page?.source ? "; Sagax refreshes it from its source on the interval, with no turn of yours" : "";
  return {
    text: `Saved as page ${id}, private to this person: it is on its card in this conversation and with this bot's pages in the Library and My apps${refresh}. It is not published and has no link. To change it, call propose_page with page_id "${id}" (content, source, interval_seconds, paused).`,
  };
}

/** propose_page's fields as the page store takes them. */
function storeFields(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (args.title !== undefined) out.title = args.title;
  if (args.content !== undefined) out.html = args.content;
  for (const key of ["source", "interval_seconds", "paused", "favorite", "popped", "bounds"]) if (args[key] !== undefined) out[key] = args[key];
  return out;
}

async function proposePage(args: Record<string, unknown>, context: ToolCallContext): Promise<ToolCallResult> {
  const pageId = typeof args.page_id === "string" ? args.page_id.trim() : "";
  const refreshes = (args.source ?? null) !== null || (args.interval_seconds ?? null) !== null || typeof args.paused === "boolean";
  if (isArtifactId(pageId)) return viaStore("update_artifact", { artifact_id: pageId, ...storeFields(args) }, context);
  if (refreshes) {
    if (args.kind !== undefined && args.kind !== "html") return { text: "kind: a page that refreshes itself is html.", isError: true };
    if (typeof args.content !== "string") return { text: "content: a page that refreshes itself takes its whole document here.", isError: true };
    if (pageId) return { text: "page_id: a source goes on a new page (leave page_id out) or on a page that already refreshes itself.", isError: true };
    return viaStore("save_artifact", storeFields(args), context);
  }
  const page = await callCardTool("propose_page", args, context);
  // a room refuses the page card: the page is kept by the page store, for
  // the person who asked, with the room's own visibility
  if (page.isError && page.text === PAGES_ROOM_REFUSAL && !pageId && (args.kind ?? "html") === "html" && typeof args.content === "string") {
    return viaStore("save_artifact", storeFields(args), context);
  }
  return page;
}

export async function callArtifactTool(name: string, args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  if (context.externalRuntime) return { text: `Unknown tool: ${name}`, isError: true };
  if (name === CLAUDE_ARTIFACT_TOOL_NAME) return callClaudeArtifactTool(args, context);
  const given = (args ?? {}) as Record<string, unknown>;
  if (name === "propose_page") return proposePage(given, context);
  if (name === "list_pages" || name === "list_artifacts") return viaStore("list_pages", {}, context);
  if (name === "delete_page" || name === "delete_artifact") return viaStore("delete_page", { page_id: given.page_id ?? given.artifact_id }, context);
  if (name === "update_artifact") return viaStore("update_artifact", given, context);
  // save_artifact from an engine with an older list, a routine or a skill:
  // a plain call makes the page propose_page makes; one that asks for a
  // source, a pin or a window, or whose document reads the data bridge, is
  // a page of the page store
  if (artifactOnlyNeeds(given).length === 0) {
    const page = await callCardTool("propose_page", { title: given.title, kind: "html", content: given.html }, context);
    if (!page.isError) return page;
  }
  return viaStore("save_artifact", given, context);
}
