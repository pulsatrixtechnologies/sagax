// What an outside application may do for the person who authorized it (#9826).
//
// An application's credential is a session of that person
// (server/auth/sessions.ts), narrowed to one of their teams (its space) and
// to the actions they chose. It opens the agent tools below and no other
// route: resolveRequestAuth (request-auth.ts) refuses the rest, whatever the
// person may do there themselves. The route (server/routes/applications.ts)
// then holds each call to the space.
import { z } from "zod";

/** The actions a person can give, named as the agent tools' own scopes. */
export const APPLICATION_ACTIONS = ["agents.read", "agents.send"] as const;
export type ApplicationAction = (typeof APPLICATION_ACTIONS)[number];

export const applicationGrantSchema = z.object({
  /** A team of the person: its stable id on an organization server, its name
   * on a personal one, where teams have no id. */
  space: z.object({ id: z.string().min(1).max(64).optional(), name: z.string().min(1).max(60) }),
  actions: z.array(z.enum(APPLICATION_ACTIONS)).min(1).max(APPLICATION_ACTIONS.length),
});
export type ApplicationGrant = z.infer<typeof applicationGrantSchema>;
export type ApplicationSpace = ApplicationGrant["space"];

/** The tools an application reaches, each with the actions that open it (any
 * one of them). A tool missing here is refused to every application. Plain
 * names: importing agent-api.ts here would close an import loop (the test
 * checks them against its tools). */
export const APPLICATION_TOOLS: Readonly<Record<string, readonly ApplicationAction[]>> = {
  list_agents: APPLICATION_ACTIONS,
  get_agent: ["agents.read"],
  read_latest_page: ["agents.read"],
  read_transcript_page: ["agents.read"],
  send_prompt: ["agents.send"],
  // the answer to a prompt it sent; the route asks for the handle without agents.read
  await_turn: APPLICATION_ACTIONS,
};

const APPLICATION_ROUTE = /^\/api\/app\/agents\/([a-z_]+)$/;

/** The tool this request names on the application route, or null elsewhere. */
export function applicationTool(method: string, path: string): string | null {
  return method.toUpperCase() === "POST" ? APPLICATION_ROUTE.exec(path)?.[1] ?? null : null;
}

/** Whether this grant opens this request at all. */
export function applicationAllows(grant: ApplicationGrant, method: string, path: string): boolean {
  const tool = applicationTool(method, path);
  if (!tool || !Object.hasOwn(APPLICATION_TOOLS, tool)) return false;
  return APPLICATION_TOOLS[tool]!.some((action) => grant.actions.includes(action));
}
