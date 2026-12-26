import { expect, it } from "vitest";
import { startOrgServer } from "../testing/org-server-harness.ts";

it("only an admin can read enabled product counts from the sealed event log", async () => {
  const owner = { sub: "insights-admin", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
  const member = { sub: "insights-member", email: "sam@example.test", name: "Sam", preferred_username: "sam", role: "employee" } as const;
  const server = await startOrgServer({ user: owner, directory: [owner, member], prefix: "insights-read-" });
  try {
    const admin = await server.signIn(owner);
    const client = await server.signIn(member);
    const read = (query = "") => server.api("GET", "/api/insights" + query, admin);
    const enable = async (productInsights: boolean) => {
      expect((await server.api("PUT", "/api/config", admin, { features: { productInsights } })).status).toBe(200);
    };
    expect((await read()).status).toBe(404);
    await enable(true);
    expect((await server.api("GET", "/api/insights", client)).status).toBe(403);
    expect((await read("?groupBy=user")).status).toBe(400);
    expect((await read("?userId=someone")).status).toBe(400);
    expect((await read("?groupBy=day&groupBy=bot")).status).toBe(400);
    expect((await read()).body).toEqual({ groupBy: "product", rows: [] });
    const events = Array(6).fill({ n: "feature.used", d: { name: "voice" } });
    expect((await server.api("POST", "/api/insights/events", client, { events })).status).toBe(200);
    expect((await read("?groupBy=feature")).body).toEqual({
      groupBy: "feature", rows: [{ key: "voice", event: "feature.used", count: "fewer than 5" }],
    });
    await enable(false);
    expect((await read()).status).toBe(404);
  } finally {
    await server.close();
  }
}, 240_000);
