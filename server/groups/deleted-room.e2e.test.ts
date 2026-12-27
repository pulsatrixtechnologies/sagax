import { expect, it } from "vitest";
import type { FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { startOrgServer, type Auth } from "../testing/org-server-harness.ts";

it("keeps a deleted team room absent across restart and directory growth without deleting another team's room", async () => {
  const north = { id: "01J9S4TEAMN0000000000000NN", name: "North", manager: false };
  const south = { id: "01J9S4TEAMS0000000000000SS", name: "South", manager: false };
  const owner: FakeOidcUser = { sub: "01J9S4ADA0000000000000000A", name: "Ada", preferred_username: "ada", role: "admin", teams: [] };
  const member: FakeOidcUser = { sub: "01J9S4BEA0000000000000000B", name: "Bea", preferred_username: "bea", role: "employee", teams: [north] };
  const other: FakeOidcUser = { sub: "01J9S4CAL0000000000000000C", name: "Cal", preferred_username: "cal", role: "employee", teams: [south] };
  const newcomer: FakeOidcUser = { sub: "01J9S4DEE0000000000000000D", name: "Dee", preferred_username: "dee", role: "employee", teams: [north] };
  const server = await startOrgServer({ user: owner, directory: [owner, member, other] });
  const { idp, api, signIn } = server;
  try {
    idp.directoryTeams = [
      { id: north.id, name: north.name, managers: [], members: [member.sub] },
      { id: south.id, name: south.name, managers: [], members: [other.sub] },
    ];
    const admin = await signIn(owner);
    const first = await signIn(member);
    const second = await signIn(other);
    await expect.poll(async () => (await api("GET", "/api/org/directory", admin)).body.teams, { timeout: 20000 }).toHaveLength(2);
    const bot = await api("POST", "/api/bots", admin, { name: "Guide", instanceId: "grok" });
    expect(bot.status).toBe(201);
    async function create(team: string, name: string): Promise<string> {
      const result = await api("POST", "/api/groups", admin, {
        name, memberIds: [bot.body.bot.id], humanIds: [`team:${team}`],
        setup: { bulletin: "", defaultResponder: { kind: "everyone" } },
      });
      expect(result.status).toBe(201);
      return result.body.group.id;
    }
    const rooms = async (auth: Auth) => {
      const response = await api("GET", "/api/groups", auth);
      expect(response.status).toBe(200);
      return (response.body.groups as { id: string; name: string }[]).map(({ id, name }) => ({ id, name }));
    };
    const title = "Planning / Planification";
    const deleted = { id: await create(north.id, title), name: title };
    const kept = { id: await create(south.id, title), name: title };
    const control = { id: await create(north.id, "News / Nouvelles"), name: "News / Nouvelles" };
    const path = "/api/groups/" + deleted.id;
    expect(await rooms(first)).toContainEqual(deleted);
    expect((await api("DELETE", path, first)).status).toBe(403);
    expect(await rooms(first)).toContainEqual(deleted);
    expect((await api("DELETE", path, admin)).status).toBe(200);

    async function checkTeams() {
      expect(await rooms(first)).toEqual([control]);
      expect(await rooms(second)).toEqual([kept]);
      expect(await rooms(admin)).not.toContainEqual(deleted);
    }
    await checkTeams();
    await server.restart("SIGTERM");
    await checkTeams();

    idp.directoryPeople = [...idp.directoryPeople, idp.personOf(newcomer)];
    idp.directoryTeams = idp.directoryTeams.map(team => team.id === north.id
      ? { ...team, members: [...team.members, newcomer.sub] } : team);
    const joined = await signIn(newcomer);
    await expect.poll(async () => {
      const directory = (await api("GET", "/api/org/directory", admin)).body;
      const person = directory.people.find((row: { login: string }) => row.login === newcomer.preferred_username);
      return Boolean(person && directory.teams.find((team: { id: string }) => team.id === north.id)?.members.includes(person.principalId));
    }, { timeout: 20000 }).toBe(true);
    expect(await rooms(joined)).toEqual([control]);
    await checkTeams();
  } finally {
    await server.close();
  }
});
