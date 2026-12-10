// [D-20261209-043, D-20261209-044] #7089: a person's own page actions are a
// member route. Before the class existed a member's session was refused at
// the gate (403, "this session lacks the admin scope") and the handler never
// ran; the handler's own checks (owner, current published version, consent,
// bot act copy) are unchanged and decide after the gate.
import type { IncomingMessage } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pageActionsFixture } from "../../scripts/capture/fixtures/page-actions/fixture.ts";
import { requiredScope, resolveRequestAuth } from "./request-auth.ts";
import { SessionRegistry } from "./sessions.ts";

const MODES = ["read", "run", "status"] as const;
const ORG = { orgDirectory: true, orgPairing: true };
let dir = "";
const fixtures: ReturnType<typeof pageActionsFixture>[] = [];
afterEach(() => { fixtures.splice(0).forEach((f) => f.close()); if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });

function gate(scopes: ("client" | "admin")[] | null, path: string) {
  dir = mkdtempSync(join(tmpdir(), "page-action-scope-"));
  const sessions = new SessionRegistry({ file: join(dir, "sessions.json") });
  const headers: Record<string, string> = { host: "bots.example.com" };
  if (scopes) headers.authorization = `Bearer ${sessions.issue({ label: "browser", scopes }).token}`;
  const req = { method: "POST", headers, socket: { remoteAddress: "127.0.0.1" } } as unknown as IncomingMessage;
  return resolveRequestAuth(req, { sessions, cookieName: "c", streamPath: "/api/events", url: new URL(path, "http://x"), features: ORG });
}

describe("page action routes are member routes", () => {
  it.each(MODES)("classes POST /api/pages/:id/actions/%s as client, and no other method", (mode) => {
    expect(requiredScope("POST", `/api/pages/p-1/actions/${mode}`, ORG)).toBe("client");
    expect(requiredScope("POST", `/api/pages/p-1/actions/${mode}`, {})).toBe("client");
    expect(requiredScope("GET", `/api/pages/p-1/actions/${mode}`, ORG)).toBe("admin");
    expect(requiredScope("POST", "/api/pages/p-1/actions/other", ORG)).toBe("admin");
  });

  it.each(MODES)("lets a member's session through the gate on %s, and still refuses a signed-out request", (mode) => {
    const path = `/api/pages/p-1/actions/${mode}`;
    expect(gate(["client"], path)).toMatchObject({ error: "", auth: { kind: "session" } });
    expect(gate(null, path).auth).toBeNull();
  });

  it("the handler's own checks decide after the gate: owner reaches each route, others get what they got", async () => {
    const f = pageActionsFixture(true);
    fixtures.push(f);
    const base = `/api/pages/${f.id}/actions`;
    const body = { name: "renameTicket", rowId: 42, values: { summary: "New title" }, expected: { summary: "Imprimante du deuxième étage" }, requestId: "rename-ticket-0001", click: true };
    const call = (mode: string, person: string, botAct = false, payload: unknown = mode === "run" ? body : mode === "status" ? { requestId: body.requestId } : { name: body.name, rowId: 42 }) =>
      f.request(`${base}/${mode}?version=1`, { method: "POST", body: payload, person, botAct });
    f.rule("allow");
    expect(await call("read", "person-a")).toMatchObject({ status: 200, body: { ok: true } });
    expect(await call("run", "person-a")).toMatchObject({ status: 200, body: { state: "accepted" } });
    expect(await call("status", "person-a")).toMatchObject({ status: 200, body: { state: "accepted" } });
    // another member, a viewer of a shared page, a bot's act copy: the same refusal as before
    f.pages.update(f.id, { access: "org" });
    for (const mode of MODES) {
      expect(await call(mode, "person-b")).toMatchObject({ status: 403, body: { code: "not_allowed" } });
      expect(await call(mode, "person-a", true)).toMatchObject({ status: 403, body: { code: "not_allowed" } });
    }
  });
});
