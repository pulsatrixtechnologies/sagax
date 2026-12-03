import { describe, expect, it } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import type { SessionRecord } from "../auth/sessions.ts";
import { PASS, type RouteContext } from "./table.ts";
import { createProfileSummaryRoutes, PROFILE_SUMMARY_PATH } from "./profile-summary.ts";

const session = (id: string): RequestAuth => ({
  kind: "session",
  via: "cookie",
  scopes: ["client"],
  session: { id, label: id, scopes: ["client"], createdAt: 1, lastSeenAt: 1 } as SessionRecord,
});
const alice = session("alice");
const bob = session("bob");
const service: RequestAuth = { kind: "loopback", scopes: ["client"], trust: "service" };

const memories: Record<string, Array<{ status: "accepted" | "proposed"; name?: string }>> = {
  alice: [{ status: "accepted" }, { status: "accepted" }, { status: "proposed" }],
  bob: [{ status: "accepted" }],
};
const devices: Record<string, Array<{ name: string; kind: "computer" | "phone"; lastSeenAt: number; token?: string; address?: string }>> = {
  alice: [
    { name: "Alice laptop", kind: "computer", lastSeenAt: 20, token: "secret-a", address: "10.0.0.1" },
    { name: "Alice phone", kind: "phone", lastSeenAt: 10 },
  ],
  bob: [{ name: "Bob desk", kind: "computer", lastSeenAt: 5 }],
};
const who = (auth: RequestAuth) => (auth.kind === "session" ? auth.session.id : "");

function setup(organization = false) {
  const route = createProfileSummaryRoutes({
    organization: () => organization,
    memory: (auth) => memories[who(auth)] ?? [],
    devices: (auth) => devices[who(auth)] ?? [],
  });
  return async (auth: RequestAuth | null, { method = "GET", path = PROFILE_SUMMARY_PATH } = {}) => {
    const out: { status?: number; body?: unknown } = {};
    const res = { setHeader: () => {}, headersSent: false, writableEnded: false };
    const ctx = {
      req: {}, res, url: new URL(`http://127.0.0.1${path}`), path, method, auth,
      json: (_res: unknown, status: number, value: unknown) => { out.status = status; out.body = value; },
      readBody: async () => undefined,
    } as unknown as RouteContext;
    const result = await route(ctx);
    return { ...out, passed: result === PASS };
  };
}

describe("profile summary route", () => {
  it("answers the counts and, without an organization, the computers and phones by name and last seen", async () => {
    const out = await setup()(alice);
    expect(out.status).toBe(200);
    expect(out.body).toEqual({
      memory: { notes: 2, proposals: 1, pinned: null },
      computers: { devices: [
        { name: "Alice laptop", kind: "computer", lastSeenAt: 20 },
        { name: "Alice phone", kind: "phone", lastSeenAt: 10 },
      ] },
    });
    expect(JSON.stringify(out.body)).not.toMatch(/secret-a|10\.0\.0\.1|token|address/);
  });

  it("gives a second person their own summary, never the first one's", async () => {
    const call = setup();
    const second = await call(bob);
    expect(second.body).toEqual({
      memory: { notes: 1, proposals: 0, pinned: null },
      computers: { devices: [{ name: "Bob desk", kind: "computer", lastSeenAt: 5 }] },
    });
    expect(JSON.stringify(second.body)).not.toContain("Alice");
    expect(JSON.stringify((await call(alice)).body)).not.toContain("Bob");
  });

  it("leaves the computers out on an organization server", async () => {
    const out = await setup(true)(alice);
    expect(out.body).toMatchObject({ memory: { notes: 2, proposals: 1 }, computers: null });
  });

  it("refuses an unsigned request and a service", async () => {
    const call = setup();
    expect((await call(null)).status).toBe(403);
    expect((await call(service)).status).toBe(403);
  });

  it("is read only and leaves other paths alone", async () => {
    const call = setup();
    expect((await call(alice, { method: "POST" })).status).toBe(405);
    expect((await call(alice, { path: "/api/me/other" })).passed).toBe(true);
  });
});
