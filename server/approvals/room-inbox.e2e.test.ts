import { expect, it } from "vitest";
import type { FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { startOrgServer } from "../testing/org-server-harness.ts";

it.skipIf(process.platform === "win32")("lists unread team messages only while the reader belongs to the room", async () => {
  const ada: FakeOidcUser = { sub: "01JAZROOMINBOXADA0000000AD", name: "Ada", preferred_username: "ada", role: "admin", teams: [] };
  const bea: FakeOidcUser = { sub: "01JAZROOMINBOXBEA0000000BE", name: "Bea", preferred_username: "bea", role: "employee", teams: [] };
  const server = await startOrgServer({ user: ada, directory: [ada, bea], prefix: "sagax-inbox-" });
  try {
    const reader = await server.signIn(bea);
    const writer = await server.signIn(ada);
    const directory = async () => (await server.api("GET", "/api/org/directory", writer)).body.people as { principalId: string }[];
    await expect.poll(directory).toHaveLength(2);
    const humanIds = (await directory()).map(person => person.principalId);
    const rooms: string[] = [];
    for (const name of ["North", "South"]) {
      const created = await server.api("POST", "/api/groups", writer, { name, memberIds: [], humanIds });
      expect(created.status).toBe(201);
      const id = created.body.group.id;
      rooms.push(id);
      const posted = await server.api("POST", `/api/groups/${id}/messages`, writer, { text: name });
      expect(posted.status).toBe(202);
    }
    const inbox = async () => (await server.api("GET", "/api/approvals", reader)).body;
    expect((await inbox()).messages?.map((row: { text: string }) => row.text).sort()).toEqual(["North", "South"]);
    expect((await server.api("GET", "/api/approvals?count=1", reader)).body.count).toBe(2);
    expect((await server.api("GET", "/api/approvals", writer)).body.count).toBe(0);
    expect((await server.api("POST", `/api/groups/${rooms[0]}/leave`, reader, {})).status).toBe(200);
    const remaining = (await inbox()).messages;
    expect(remaining).toMatchObject([{ text: "South" }]);
    const { threadId, messageId } = remaining[0];
    expect((await server.api("POST", `/api/threads/${threadId}/read`, reader, { messageId })).status).toBe(200);
    expect((await inbox()).count).toBe(0);
  } finally {
    await server.close();
  }
}, 90_000);
