// Applications a person lets act for them (#9826).
//
//   POST /api/me/applications       authorize one: its name, a team, the actions
//   POST /api/app/agents/{tool}     the application itself, with its credential
//
// The credential is a session of the person (server/auth/application-access.ts),
// so it is listed and revoked with their other sessions: GET /api/me/sessions,
// DELETE /api/me/sessions/:id.
import { z } from "zod";

import { BAD_HANDLE_CODE, type AgentApiAnswer } from "../agent-api.ts";
import { APPLICATION_ACTIONS, applicationTool, type ApplicationGrant, type ApplicationSpace } from "../auth/application-access.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { PublicSession, SessionRecord } from "../auth/sessions.ts";
import { agentCallerLabel } from "../../shared/agent-conversation.ts";
import { PASS, type RouteHandler } from "./table.ts";

const authorizeSchema = z.object({
  name: z.string().trim().min(1).max(80),
  space: z.string().trim().min(1).max(60),
  actions: z.array(z.enum(APPLICATION_ACTIONS)).min(1).max(APPLICATION_ACTIONS.length),
}).strict();

export interface ApplicationCaller {
  principalId: string;
  id: string;
  name: string;
}

export interface ApplicationRouteDeps {
  sessions: {
    issueApplication(input: { name: string; principalId: string; grant: ApplicationGrant; from?: SessionRecord }): { token: string; session: PublicSession };
    isLive(sessionId: string): boolean;
  };
  /** The person asking, or null when the request names nobody known here. */
  personOf(auth: RequestAuth): string | null;
  /** The person's own team with this name. */
  ownSpace(principalId: string, name: string): ApplicationSpace | null;
  /** Whether this bot is the person's own and sits in this space now. */
  inSpace(principalId: string, space: ApplicationSpace, agentId: string): boolean;
  /** One agent tool, as the person (server/agent-api.ts). The request gate
   * already held the tool to the actions this application was given. */
  call(caller: ApplicationCaller, tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<AgentApiAnswer>;
  onAuthorized(auth: RequestAuth, session: PublicSession): void;
}

const refusal = (code: string, message: string) => ({ error: message, code, message });
const OUT_OF_SPACE = refusal("unknown_agent", "No agent with that id is reachable. Its id must come from list_agents.");

export function createApplicationRoutes(deps: ApplicationRouteDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }) => {
    if (path === "/api/me/applications" && method === "POST") {
      // A copy of the person's session (a bot's act, an AI client's call) lasts a minute and gives no lasting access.
      const principalId = auth.kind === "session" && auth.session.ephemeral ? null : deps.personOf(auth);
      if (!principalId) return json(res, 403, refusal("person_required", "Sign in to authorize an application."));
      const parsed = authorizeSchema.safeParse(await readBody(req));
      if (!parsed.success) {
        return json(res, 400, refusal("bad_request", `Send a name, the space (one of your teams) and the actions (${APPLICATION_ACTIONS.join(", ")}).`));
      }
      const space = deps.ownSpace(principalId, parsed.data.space);
      if (!space) return json(res, 404, refusal("unknown_space", "No such team"));
      const issued = deps.sessions.issueApplication({
        name: agentCallerLabel(parsed.data.name),
        principalId,
        grant: { space, actions: [...new Set(parsed.data.actions)] },
        ...(auth.kind === "session" ? { from: auth.session } : {}),
      });
      deps.onAuthorized(auth, issued.session);
      res.setHeader("cache-control", "no-store");
      return json(res, 201, issued);
    }

    const tool = applicationTool(method, path);
    if (!tool) return PASS;
    const session = auth.kind === "session" ? auth.session : null;
    const grant = session?.application;
    if (!session?.principalId || !grant) return json(res, 403, refusal("application_required", "This route is for an application a person authorized."));
    const { principalId } = session;
    const body: unknown = await readBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, refusal("bad_request", "Send the tool's arguments as a JSON object."));
    const args = body as Record<string, unknown>;
    const inSpace = (id: unknown) => typeof id === "string" && deps.inSpace(principalId, grant.space, id);
    const reads = grant.actions.includes("agents.read");
    const listing = tool === "list_agents";
    if (!listing && !inSpace(args.agent_id)) return json(res, 404, OUT_OF_SPACE);
    if (tool === "send_prompt" && (args.bridge_thread_id || (args.thread_id && !reads))) {
      return json(res, 403, refusal("application_scope", "This application may only write in conversations it opens."));
    }
    if (tool === "await_turn" && !args.handle && !reads) {
      return json(res, 403, refusal("application_scope", "This application may only wait on a prompt it sent: pass its handle."));
    }
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    const answer = await deps.call({ principalId, id: session.id, name: session.label }, tool, args, gone.signal);
    // A call can wait on a turn: what changed meanwhile holds for its answer.
    if (!deps.sessions.isLive(session.id)) {
      return json(res, 401, { error: "unauthorized: this session has expired or was revoked", code: "session_revoked" });
    }
    if (listing) {
      const agents = Array.isArray(answer.body.agents) ? answer.body.agents as { id?: unknown }[] : null;
      return json(res, answer.status, agents ? { agents: agents.filter((agent) => inSpace(agent.id)) } : answer.body);
    }
    if (!inSpace(args.agent_id)) return json(res, 404, OUT_OF_SPACE);
    if (!reads && answer.body.recovered_from === BAD_HANDLE_CODE.other_caller) {
      return json(res, 403, refusal("application_scope", "This application may only wait on a prompt it sent: pass its handle."));
    }
    return json(res, answer.status, answer.body);
  };
}
