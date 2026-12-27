import { mkdtempSync, rmSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { requiredScope, type RequestAuth } from "../auth/request-auth.ts";
import { IcloudCalendars } from "../calendar/icloud-connection.ts";
import { PersonConnections, PersonConnectionsError } from "../people/person-connections.ts";
import { policyFor } from "../tools/tool-policy.ts";
import { createIcloudCalendarRoutes } from "./icloud-calendar.ts";
import { PASS, type RouteContext } from "./table.ts";

const ICLOUD_CALENDAR_PATH = "/api/me/icloud-calendar";
const ICLOUD_CREDENTIALS_PATH = "/api/me/icloud-calendar/credentials";
const PASSWORD = "aaaa-bbbb-cccc-dddd";
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-icloud-route-"));
  dirs.push(dir);
  const connections = new PersonConnections(dir, () => ({ kind: "key", key: Buffer.alloc(32, 7) }));
  const calendars = new IcloudCalendars({
    connections, active: () => true, now: () => 42,
    check: async (account) => { if (account.password !== PASSWORD) throw new PersonConnectionsError("refused", "icloud_refused", 400); },
  });
  const route = createIcloudCalendarRoutes({ calendars, person: (auth) => auth.kind === "session" ? auth.session.principalId ?? null : null });
  return async (person: string | null, method: string, body?: unknown, path = method === "PUT" ? ICLOUD_CREDENTIALS_PATH : ICLOUD_CALENDAR_PATH) => {
    let answer: { status: number; body: unknown } | undefined;
    const out = await route({
      req: { headers: {} } as RouteContext["req"],
      res: { setHeader: () => undefined } as unknown as ServerResponse,
      url: new URL(`http://local${path}`), path, method,
      auth: { kind: "session", via: "cookie", scopes: ["client"], session: { id: "s", ...(person ? { principalId: person } : {}) } } as unknown as RequestAuth,
      json: ((_res, status, value) => { answer = { status, body: value }; }) as RouteContext["json"],
      readBody: async () => body,
    });
    return out === PASS ? PASS : answer!;
  };
}

describe("the person's own iCloud calendar route", () => {
  it("connects two people, revokes one, and the other stays connected", async () => {
    const call = setup();
    expect(await call("pr_ada", "GET")).toEqual({ status: 200, body: { connected: false } });
    expect(await call("pr_ada", "PUT", { appleId: " ada@example.com ", password: ` ${PASSWORD} ` })).toEqual({ status: 200, body: { connected: true, appleId: "ada@example.com", connectedAt: 42 } });
    expect(await call("pr_bea", "PUT", { appleId: "bea@example.com", password: PASSWORD })).toMatchObject({ status: 200 });
    expect(await call("pr_ada", "DELETE")).toEqual({ status: 200, body: { connected: false } });
    expect(await call("pr_ada", "GET")).toEqual({ status: 200, body: { connected: false } });
    expect(await call("pr_bea", "GET")).toEqual({ status: 200, body: { connected: true, appleId: "bea@example.com", connectedAt: 42 } });
  });

  it("never answers with the password", async () => {
    const call = setup();
    const saved = await call("pr_ada", "PUT", { appleId: "ada@example.com", password: PASSWORD });
    expect(JSON.stringify([saved, await call("pr_ada", "GET")])).not.toContain(PASSWORD);
  });

  it("answers a refused account and a bad body with a code, and takes no person from the body", async () => {
    const call = setup();
    expect(await call("pr_ada", "PUT", { appleId: "ada@example.com", password: "nope" })).toMatchObject({ status: 400, body: { code: "icloud_refused" } });
    for (const body of [undefined, {}, { appleId: "ada@example.com" }, { appleId: "", password: "x" }, { appleId: "a:b@example.com", password: "x" }, { appleId: "ada@example.com", password: "a\nb" }, { appleId: "ada@example.com", password: PASSWORD, principalId: "pr_bea" }]) {
      expect(await call("pr_ada", "PUT", body), JSON.stringify(body)).toMatchObject({ status: 400, body: { code: "invalid_body" } });
    }
    expect(await call("pr_bea", "GET")).toEqual({ status: 200, body: { connected: false } });
  });

  it("refuses a caller that is nobody and passes other paths on", async () => {
    const call = setup();
    expect(await call(null, "GET")).toMatchObject({ status: 403, body: { code: "person_required" } });
    expect(await call("pr_ada", "GET", undefined, "/api/me/other")).toBe(PASS);
    expect(await call("pr_ada", "POST")).toMatchObject({ status: 405 });
  });

  it.each([["GET", ICLOUD_CALENDAR_PATH], ["DELETE", ICLOUD_CALENDAR_PATH], ["PUT", ICLOUD_CREDENTIALS_PATH]])("is a member's own on an organization server, no admin: %s %s", (method, path) => {
    expect(requiredScope(method, path, { orgDirectory: true, orgPairing: true })).toBe("client");
  });

  it("keeps the password out of bots' tool calls, and lets a person's bot read the state or revoke", () => {
    expect(policyFor("PUT", ICLOUD_CREDENTIALS_PATH)).toMatchObject({ matched: true, defaultEnabled: false });
    expect(policyFor("DELETE", ICLOUD_CALENDAR_PATH)).toMatchObject({ matched: true, tier: "write", defaultEnabled: true });
    expect(policyFor("GET", ICLOUD_CALENDAR_PATH)).toMatchObject({ matched: true, tier: "read" });
  });
});
