// #9826: an application's credential opens the agent tools its person chose
// and nothing else, however it is presented.
import type { IncomingMessage } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isAgentToolName } from "../agent-api.ts";
import { APPLICATION_ACTIONS, APPLICATION_TOOLS, type ApplicationAction } from "./application-access.ts";
import { CLIENT_ALLOW, resolveRequestAuth } from "./request-auth.ts";
import { SESSION_TTL_MS, SessionRegistry } from "./sessions.ts";

const PERSON = "pr_ada";
let dir = "";
let file = "";
let now = 1_800_000_000_000;
let sessions: SessionRegistry;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "application-access-"));
  file = join(dir, "sessions.json");
  now = 1_800_000_000_000;
  sessions = new SessionRegistry({ file, now: () => now });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const issue = (actions: ApplicationAction[] = [...APPLICATION_ACTIONS], registry = sessions) =>
  registry.issueApplication({ name: "Nimbus", principalId: PERSON, grant: { space: { name: "Support" }, actions } });

const ask = (method: string, path: string, headers: Record<string, string>, registry = sessions) => resolveRequestAuth(
  { method, headers: { host: "127.0.0.1:8799", ...headers }, socket: { remoteAddress: "127.0.0.1" } } as unknown as IncomingMessage,
  { sessions: registry, cookieName: "c", streamPath: "/api/events", url: new URL(path, "http://x"), features: { orgDirectory: true, orgPairing: true, sharedComputers: true }, permits: () => true },
);
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

describe("an application's credential at the request gate", () => {
  it("names only tools the agent API has", () => {
    expect(Object.keys(APPLICATION_TOOLS).filter((tool) => !isAgentToolName(tool))).toEqual([]);
  });

  it("opens the tools of its actions", () => {
    const { token } = issue();
    for (const tool of ["list_agents", "get_agent", "read_latest_page", "read_transcript_page", "send_prompt", "await_turn"]) {
      expect(ask("POST", `/api/app/agents/${tool}`, bearer(token)).auth, tool).toMatchObject({ kind: "session", scopes: ["client"] });
    }
  });

  it("is refused a tool of an action it was not given, and every tool applications do not have", () => {
    const reads = issue(["agents.read"]).token;
    const sends = issue(["agents.send"]).token;
    expect(ask("POST", "/api/app/agents/send_prompt", bearer(reads))).toMatchObject({ auth: null, status: 403, code: "application_scope" });
    for (const tool of ["get_agent", "read_latest_page", "read_transcript_page"]) {
      expect(ask("POST", `/api/app/agents/${tool}`, bearer(sends)), tool).toMatchObject({ auth: null, status: 403, code: "application_scope" });
    }
    for (const tool of ["create_agent", "delete_agent", "update_agent_settings", "update_routine", "find_agents", "constructor", "__proto__"]) {
      expect(ask("POST", `/api/app/agents/${tool}`, bearer(issue().token)), tool).toMatchObject({ auth: null, status: 403 });
    }
  });

  it("is refused on the person's own routes, the administrator's and the bots'", () => {
    const { token } = issue();
    for (const [method, path] of [
      ["GET", "/api/bots"], ["POST", "/api/bots/b-1/messages"], ["GET", "/api/events"], ["GET", "/api/auth/session"], ["POST", "/api/auth/stream-ticket"],
      ["GET", "/api/me/sessions"], ["DELETE", "/api/me/sessions/s-1"], ["POST", "/api/me/applications"], ["PATCH", "/api/config"], ["GET", "/api/usage"],
      ["GET", "/api/health"], ["POST", "/api/internal/agent-api/list_agents"], ["GET", "/api/app/agents/list_agents"], ["POST", "/api/app/agents/list_agents/x"],
    ] as const) expect(ask(method, path, bearer(token)), `${method} ${path}`).toMatchObject({ auth: null, status: 403, code: "application_scope" });
    // whatever route a person's session is given later
    expect(CLIENT_ALLOW.filter((rule) => rule.path.test("/api/app/agents/list_agents"))).toHaveLength(1);
  });

  it("is no browser cookie and no one else's session check", () => {
    const { token } = issue();
    expect(ask("POST", "/api/app/agents/list_agents", { cookie: `c=${token}` })).toMatchObject({ auth: null, status: 401 });
    expect(sessions.authenticate(token)).toBeNull();
  });

  it("is refused once revoked, expired, altered or guessed, on this machine too", () => {
    const { token, session } = issue();
    expect(ask("POST", "/api/app/agents/list_agents", bearer(`${token}x`))).toMatchObject({ auth: null, status: 401, code: "session_unknown" });
    expect(ask("POST", "/api/app/agents/list_agents", bearer(`sgx_sess_${session.id}`))).toMatchObject({ auth: null, status: 401, code: "session_unknown" });
    expect(sessions.revoke(session.id)).toBe(true);
    expect(ask("POST", "/api/app/agents/list_agents", bearer(token))).toMatchObject({ auth: null, status: 401, code: "session_revoked" });
    const later = issue();
    now += SESSION_TTL_MS + 1;
    expect(ask("POST", "/api/app/agents/list_agents", bearer(later.token))).toMatchObject({ auth: null, status: 401, code: "session_expired" });
  });
});

describe("an application's credential in the session registry", () => {
  it("is listed with what it was given and never stands for the person", () => {
    const { token, session } = issue(["agents.read"]);
    expect(sessions.list()).toEqual([expect.objectContaining({ id: session.id, label: "Nimbus", application: { space: { name: "Support" }, actions: ["agents.read"] } })]);
    expect(JSON.stringify(sessions.list())).not.toContain(token);
    expect(sessions.forPrincipal(PERSON)).toEqual([]);
    expect(sessions.liveWhere(() => true)).toEqual([]);
    expect(sessions.delegate(session.id)).toBeNull();
  });

  it("survives a restart, revoked or not, and is kept apart from the sessions an older version reads", () => {
    const kept = issue();
    const dropped = issue();
    sessions.revoke(dropped.session.id);
    const stored = JSON.parse(readFileSync(file, "utf8")) as { sessions: unknown[]; applications: unknown[] };
    expect(stored.sessions).toEqual([]);
    expect(stored.applications).toHaveLength(1);
    expect(JSON.stringify(stored)).not.toContain(kept.token);
    sessions.close();
    const again = new SessionRegistry({ file, now: () => now });
    expect(ask("POST", "/api/app/agents/list_agents", bearer(kept.token), again).auth).not.toBeNull();
    expect(ask("GET", "/api/bots", bearer(kept.token), again)).toMatchObject({ auth: null, status: 403 });
    expect(ask("POST", "/api/app/agents/list_agents", bearer(dropped.token), again)).toMatchObject({ auth: null, status: 401, code: "session_revoked" });
  });

  it("never comes back as a full session when its stored grant is damaged", () => {
    const { token } = issue();
    sessions.close();
    const stored = JSON.parse(readFileSync(file, "utf8")) as { applications: Record<string, unknown>[] };
    delete stored.applications[0]!.application;
    writeFileSync(file, JSON.stringify(stored));
    const again = new SessionRegistry({ file, now: () => now });
    expect(ask("GET", "/api/bots", bearer(token), again)).toMatchObject({ auth: null, status: 401 });
  });

  it("ends with its person's sessions, and with the sign-in list its person came from", () => {
    const first = issue();
    sessions.revokeWhere((session) => session.principalId === PERSON);
    expect(sessions.isLive(first.session.id)).toBe(false);

    let allowed = true;
    const listed = new SessionRegistry({ file: join(dir, "listed.json"), now: () => now, emailScopes: () => (allowed ? ["client"] : null) });
    const person = listed.issue({ label: "browser", scopes: ["client"], email: "ada@example.com", principalId: PERSON });
    const from = listed.byId(person.session.id)!;
    const second = listed.issueApplication({ name: "Nimbus", principalId: PERSON, grant: { space: { name: "Support" }, actions: ["agents.read"] }, from });
    expect(ask("POST", "/api/app/agents/list_agents", bearer(second.token), listed).auth).not.toBeNull();
    allowed = false;
    expect(ask("POST", "/api/app/agents/list_agents", bearer(second.token), listed)).toMatchObject({ auth: null, status: 401, code: "session_revoked" });
  });
});
