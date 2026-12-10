// The artifact tools (agents-artifact-tools.ts) carried to the internal
// route (server/routes/artifacts.ts), which checks and stores. They live
// here rather than in agents-call.ts, which is at its size ratchet; callTool
// hands these names over and returns the answer as it stands.
import type { ToolCallContext, ToolCallResult } from "./agents-call-types.ts";
import type { Json } from "./agents-client.ts";
import { CLAUDE_ARTIFACT_TOOL_NAME } from "./agents-artifact-tools.ts";
import { callCardTool } from "./agents-call-cards.ts";
import { callClaudeArtifactTool } from "./agents-call-claude-artifact.ts";
import { artifactOnlyNeeds } from "../../shared/artifacts.ts";

export { ARTIFACT_TOOL_NAMES } from "./agents-artifact-tools.ts";

export async function callArtifactTool(name: string, args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  if (context.externalRuntime) return { text: `Unknown tool: ${name}`, isError: true };
  if (name === CLAUDE_ARTIFACT_TOOL_NAME) return callClaudeArtifactTool(args, context);
  // One creation path (D-20261209-036, D-20261210-009): what a bot saves is a
  // Sagax page. A call from an older tool list, a routine or a skill that
  // still names save_artifact makes the page propose_page makes, private
  // until the person shares or publishes it. What a page does not do yet
  // (shared/artifacts.ts artifactOnlyNeeds), and a conversation the page
  // path does not take (a room), stay with the artifact store below.
  if (name === "save_artifact" && artifactOnlyNeeds(args).length === 0) {
    const page = await callCardTool("propose_page", { title: args?.title, kind: "html", content: args?.html }, context);
    if (!page.isError) return page;
  }
  const { ok, body } = await context.client.apiResponse("/api/internal/artifacts", {
    method: "POST",
    body: JSON.stringify({ tool: name, args: args ?? {} }),
  });
  if (!ok) return { text: String(body.error ?? "The page could not be saved."), isError: true };
  if (name === "save_artifact") {
    const artifact = body.artifact as { id?: unknown; source?: unknown } | undefined;
    return {
      text: `Saved as page ${String(artifact?.id ?? "")}, private to this person: it is on its card in this conversation and with this bot's pages in the Library and My apps${artifact?.source ? "; Sagax refreshes it from its source on the interval, with no turn of yours" : ""}. It is not published and has no link. To change it later, call update_artifact with this id.`,
    };
  }
  if (name === "delete_artifact") return { text: "Deleted." };
  return { text: JSON.stringify(name === "list_artifacts" ? body.artifacts ?? [] : body.artifact ?? null) };
}
