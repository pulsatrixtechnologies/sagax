import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { json, readBody } from "../harness/http.ts";
import { requiredScope, type RequestAuth } from "../auth/request-auth.ts";
import type { ThreadFile } from "../threads/thread-files.ts";
import { createPersonLibraryRoutes, personLibraryGroups, roomsInCommon, type PersonLibraryBot, type PersonLibraryRoom } from "./person-library.ts";
import { dispatchRoutes } from "./table.ts";

const servers: Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done)))); });

const ROOMS: PersonLibraryRoom[] = [
  { id: "ops", name: "Operations", threadId: "t-ops", humanIds: ["pr_me", "pr_ada"] },
  { id: "dm", name: "Me, Ada", threadId: "t-dm", humanIds: ["pr_me", "pr_ada"], peopleDm: true },
  { id: "theirs", name: "Ada and Bob", threadId: "t-theirs", humanIds: ["pr_ada", "pr_bob"] },
  { id: "mine", name: "Me alone", threadId: "t-mine", humanIds: ["pr_me"] },
  { id: "hidden", name: "Left room", threadId: "t-hidden", humanIds: ["pr_me", "pr_ada"] },
  { id: "old", name: "Archived", threadId: "t-old", humanIds: ["pr_me", "pr_ada"], archivedAt: 1 },
  { id: "ada-bot", name: "Ada and her bot", threadId: "t-ada-bot", humanIds: ["pr_ada"], dm: true },
  { id: "ada-dm-bob", name: "Ada, Bob", threadId: "t-ada-dm-bob", humanIds: ["pr_ada", "pr_bob"], peopleDm: true },
];

const file = (threadId: string, at: number, name: string): ThreadFile => ({
  id: threadId.replace(/[^a-f0-9]/g, "a").padEnd(24, "0").slice(0, 24), messageId: "m", source: "upload", path: `/x/${name}`, name, at, size: 1, available: true,
});

const FILES: Record<string, ThreadFile[]> = {
  "t-ops": [file("t-ops", 3, "plan.pdf")],
  "t-ops-2": [file("t-ops-2", 5, "notes.txt")],
  "t-dm": [file("t-dm", 4, "photo.png")],
  "t-theirs": [file("t-theirs", 9, "secret.pdf")],
  "t-mine": [file("t-mine", 9, "mine.pdf")],
  "t-hidden": [file("t-hidden", 9, "hidden.pdf")],
  "t-old": [file("t-old", 9, "old.pdf")],
  "t-ada-bot": [file("t-ada-bot", 9, "ada-private.pdf")],
  "t-ada-dm-bob": [file("t-ada-dm-bob", 9, "ada-bob.pdf")],
};

const member = (who: string): RequestAuth => ({
  kind: "session", via: "bearer", scopes: ["client"],
  session: { id: who, label: who, scopes: ["client"], createdAt: 0, expiresAt: 0, lastUsedAt: 0, principalId: who } as never,
});

async function serve(auth: RequestAuth, files: (id: string, caller: RequestAuth) => Promise<ThreadFile[]> = async (id) => FILES[id] ?? [], bots: PersonLibraryBot[] = []): Promise<string> {
  const routes = [createPersonLibraryRoutes<PersonLibraryRoom>({
    viewerId: (caller) => (caller.kind === "session" ? (caller.session as { principalId?: string }).principalId : undefined),
    groups: () => personLibraryGroups(ROOMS, bots, "pr_local"),
    visible: (group) => group.id !== "hidden",
    threadsOf: (group) => (group.id === "ops" ? ["t-ops", "t-ops-2"] : [group.threadId]),
    files,
  })];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (!await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody })) json(res, 404, { from: "inline" });
    } catch (error) { json(res, 500, { error: String(error) }); }
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("person library route", () => {
  it("passes the actual reader to the files of each shared room", async () => {
    const viewer = member("pr_me");
    const files = vi.fn(async () => []);
    const base = await serve(viewer, files);
    await fetch(base + "/api/people/pr_ada/library");
    expect(files).toHaveBeenCalledWith("t-ops", viewer);
  });

  it("is member scope", () => {
    expect(requiredScope("GET", "/api/people/pr_ada/library")).toBe("client");
  });

  it("lists the files of the rooms both people are in that the viewer reads, newest first, each with its conversation", async () => {
    const base = await serve(member("pr_me"));
    const body = await (await fetch(`${base}/api/people/pr_ada/library`)).json() as { files: Array<{ name: string; threadId: string; groupName: string }> };
    expect(body.files.map((entry) => entry.name)).toEqual(["notes.txt", "photo.png", "plan.pdf"]);
    expect(body.files.map((entry) => entry.threadId)).toEqual(["t-ops-2", "t-dm", "t-ops"]);
    expect(body.files[1]!.groupName).toBe("Me, Ada");
  });

  it("keeps person isolation: never a room of theirs the viewer is not in, a hidden or archived room", async () => {
    const base = await serve(member("pr_me"));
    const body = await (await fetch(`${base}/api/people/pr_ada/library`)).json() as { files: Array<{ name: string }> };
    const names = body.files.map((entry) => entry.name);
    for (const name of ["secret.pdf", "mine.pdf", "hidden.pdf", "old.pdf"]) expect(names).not.toContain(name);
    const bob = await (await fetch(`${base}/api/people/pr_bob/library`)).json() as { files: unknown[] };
    expect(bob.files).toEqual([]);
  });

  it("#3096: someone with no room in common with that person gets an empty list, never their private files", async () => {
    const base = await serve(member("pr_eve"));
    for (const person of ["pr_ada", "pr_bob", "PR_ADA"]) {
      const body = await (await fetch(`${base}/api/people/${person}/library`)).json() as { files: unknown[] };
      expect(body.files).toEqual([]);
    }
    // Ada's own bot direct and her direct conversation with Bob stay hers, even for a viewer who shares a room with her
    const mine = await (await fetch(`${await serve(member("pr_me"))}/api/people/pr_ada/library`)).json() as { files: Array<{ name: string }> };
    expect(mine.files.map((entry) => entry.name)).not.toContain("ada-private.pdf");
    expect(mine.files.map((entry) => entry.name)).not.toContain("ada-bob.pdf");
  });

  it("answers an empty list to a caller without a person, and for yourself", async () => {
    const anonymous = await serve({ kind: "loopback", trust: "service" } as never);
    expect((await (await fetch(`${anonymous}/api/people/pr_ada/library`)).json() as { files: unknown[] }).files).toEqual([]);
    expect(roomsInCommon(ROOMS, "pr_me", "PR_ME", () => true)).toEqual([]);
  });

  it("the caller's own id lists their rooms and their bots, never another person's file", async () => {
    const own: Record<string, ThreadFile[]> = {
      ...FILES,
      "t-nimbus": [file("t-nimbus", 8, "nimbus.pdf")],
      "t-nimbus-task": [file("t-nimbus-task", 7, "task.pdf")],
      "t-ada-owned": [file("t-ada-owned", 6, "ada-owned.pdf")],
    };
    const bots: PersonLibraryBot[] = [
      { id: "nimbus", name: "Nimbus", threadId: "t-open", mainThreadId: "t-nimbus", ownerUserId: "pr_me", tasks: [{ threadId: "t-nimbus-task" }] },
      { id: "ada-owned", name: "Ada bot", threadId: "t-ada-owned", ownerUserId: "PR_ADA" },
      { id: "orphan", name: "Orphan", threadId: "t-orphan", ownerUserId: "" },
    ];
    const seen: string[] = [];
    const base = await serve(member("pr_me"), async (id) => { seen.push(id); return own[id] ?? []; }, bots);
    const body = await (await fetch(`${base}/api/people/PR_ME/library`)).json() as { files: Array<{ name: string; threadId: string; groupId: string }> };
    expect(body.files.map((entry) => entry.name)).toEqual(["mine.pdf", "nimbus.pdf", "task.pdf", "notes.txt", "photo.png", "plan.pdf"]);
    expect(body.files.find((entry) => entry.name === "nimbus.pdf")?.groupId).toBe("nimbus");
    expect(body.files.find((entry) => entry.name === "task.pdf")?.threadId).toBe("t-nimbus-task");
    for (const name of ["secret.pdf", "hidden.pdf", "old.pdf", "ada-private.pdf", "ada-bob.pdf", "ada-owned.pdf"]) {
      expect(body.files.map((entry) => entry.name)).not.toContain(name);
    }
    for (const thread of ["t-theirs", "t-hidden", "t-old", "t-ada-bot", "t-ada-dm-bob", "t-ada-owned", "t-orphan"]) {
      expect(seen).not.toContain(thread);
    }
    // A colleague's id stays the shared rooms, even when the caller's bots are in the same list.
    const shared = await (await fetch(`${base}/api/people/pr_ada/library`)).json() as { files: Array<{ name: string }> };
    expect(shared.files.map((entry) => entry.name)).toEqual(["notes.txt", "photo.png", "plan.pdf"]);
    // Ada asking for herself gets her bot conversation and her rooms, not Me's private file or Me's bot.
    const ada = await serve(member("pr_ada"), async (id) => own[id] ?? [], bots);
    const hers = await (await fetch(`${ada}/api/people/pr_ada/library`)).json() as { files: Array<{ name: string }> };
    const herNames = hers.files.map((entry) => entry.name);
    expect(herNames).toContain("ada-private.pdf");
    expect(herNames).toContain("ada-owned.pdf");
    expect(herNames).toContain("ada-bob.pdf");
    expect(herNames).toContain("secret.pdf");
    expect(herNames).not.toContain("mine.pdf");
    expect(herNames).not.toContain("nimbus.pdf");
    expect(herNames).not.toContain("hidden.pdf");
  });
});
