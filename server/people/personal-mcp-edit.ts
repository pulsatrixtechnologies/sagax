// What an Edit of a person's own MCP server keeps from the saved one: the form
// never receives a secret back, so a token, a header or an environment left out
// is the one already saved.
import type { PersonalMcpServer } from "./person-connections.ts";

export function editedPersonalMcpBody(previous: PersonalMcpServer, name: string, body: unknown): Record<string, unknown> {
  const next = { ...(body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {}) };
  if (typeof next.name !== "string" || !next.name) next.name = name;
  if (previous.kind === "stdio") {
    if (typeof next.command === "string" && (!next.env || Object.keys(next.env as object).length === 0)) next.env = previous.env;
    return next;
  }
  // a client that does not know the chosen path keeps it with the address (#9928)
  if (previous.via && next.via === undefined && next.url === previous.url) next.via = previous.via;
  if (next.auth === "token" && !next.token && previous.token) next.token = previous.token;
  if (next.auth === "token" && next.headerName === undefined && previous.headerName) next.headerName = previous.headerName;
  return next;
}
