// agentRoutineBody. Pure move from server/index.ts.
import { withRequiredComputer } from "../../shared/routine-readiness.ts";
import type { AgentRoutinePatch } from "../agent-api.ts";

/** An agent API routine patch as the Automations editor's body (PATCH and
 * POST /api/routines). requires is replaced wholesale by the route, so a
 * change of the computer need keeps the routine's skills and MCP needs. */
export function agentRoutineBody(patch: AgentRoutinePatch, requires: Parameters<typeof withRequiredComputer>[0]): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (patch.enabled !== undefined) body.enabled = patch.enabled;
  if (patch.name !== undefined) body.name = patch.name;
  if (patch.instructions !== undefined) body.prompt = patch.instructions;
  if (patch.schedule !== undefined) body.schedule = patch.schedule;
  if (patch.requiresComputer !== undefined) body.requires = withRequiredComputer(requires, patch.requiresComputer);
  if (patch.model !== undefined) body.model = patch.model;
  if (patch.subagentModel !== undefined) body.subagentModel = patch.subagentModel;
  if (patch.effort !== undefined) body.effort = patch.effort;
  if (patch.goal !== undefined) body.goal = patch.goal;
  return body;
}
