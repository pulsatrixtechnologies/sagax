// What an ordinary member receives about a colleague through the routes a colleague's profile page reads
// (D-20261207-003: "rien de neuf demandé au serveur"). The page (src/components/my-profile/ColleagueProfilePage.tsx)
// reads exactly what the person panel reads, and each route below answers a member with these fields and no other:
//
//   identity      GET /api/org/directory           principalId, name, login, avatarUrl, email, label, role, disabled,
//                                                  service, teams [{ id, manager }] (manageUrl: admins only)
//   presence      GET /api/org/presence            principalId, state, lastSeenAt (a hidden person: offline, no time)
//   label         GET /api/people/labels           { <principalId>: label }
//   achievements  GET /api/achievements/public     points, level, title, unlocked [{ id, points, unlockedAt }]
//                                                  (no record, no streak, no settings; a private card: absent)
//                                                  card { banner, showcase, avatar }: the person's banner (the
//                                                  bot's banner fields), their showcase (unlocked achievement
//                                                  ids, a bot and an app only when this colleague already sees
//                                                  them) and their animated avatar while their switch is on
//                                                  (my profile v2: D-20261207-032, M-20261207-034,
//                                                  D-20261207-033); never the mascot look, the switch or sound
//   library       GET /api/people/:id/library      files of the rooms both are in and the viewer reads
//   bots          GET /api/bots (the app's list)   a colleague's bot only when the member may use it, without its
//                                                  audience (visibility)
//
// A field added to one of these answers fails here: widening what a colleague sees is the owner's call.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createAchievementStore } from "../achievements/achievements.ts";
import type { ProfileCardAccess } from "../achievements/profile-card.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { memberBot } from "../bots/bot-visibility.ts";
import { createPerspicaxOrgRoutes } from "../perspicax/perspicax-org-routes.ts";
import { seesBotForViewer } from "../rooms/channel-visibility.ts";
import { createAchievementRoutes } from "../routes/achievements.ts";
import { createPersonLabelRoutes } from "../routes/person-labels.ts";
import { createPersonLibraryRoutes, type PersonLibraryRoom } from "../routes/person-library.ts";
import { createPresenceRoutes } from "../routes/presence.ts";
import type { RouteContext, RouteHandler } from "../routes/table.ts";
import type { ThreadFile } from "../threads/thread-files.ts";

const SAM = "pr_sam";
const ADA = "pr_ada";
const BOB = "pr_bob";

const member = (who: string): RequestAuth => ({
  kind: "session", via: "cookie", scopes: ["client"],
  session: { id: `s-${who}`, label: who, scopes: ["client"], createdAt: 1, lastSeenAt: 1, principalId: who } as never,
});
const principalOf = (auth: RequestAuth) => (auth.kind === "session" ? (auth.session as { principalId?: string }).principalId : undefined);

async function call(routes: RouteHandler, url: string, auth: RequestAuth = member(SAM)): Promise<{ status?: number; body: any }> {
  const out: { status?: number; body?: unknown } = {};
  const parsed = new URL(url, "http://127.0.0.1");
  await routes({
    req: {}, res: { setHeader: () => {} }, url: parsed, path: parsed.pathname, method: "GET", auth,
    json: (_res: unknown, status: number, body: unknown) => { out.status = status; out.body = body; },
    readBody: async () => ({}),
  } as unknown as RouteContext);
  return { status: out.status, body: out.body };
}

const keysOf = (rows: object[]) => [...new Set(rows.flatMap((row) => Object.keys(row)))].sort();

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("a colleague's profile page reads nothing a member does not already receive (D-20261207-003)", () => {
  it("identity: the directory gives a member the person's public fields only", async () => {
    const routes = createPerspicaxOrgRoutes({
      issuer: "https://id.example.test/",
      orgName: "Example",
      directory: () => ({
        people: () => [
          { sub: "u-ada", login: "ada", name: "Ada Example", email: "ada@example.test", role: "employee", status: "active", phone: "+1 555 0100", locale: "fr" },
          { sub: "u-sam", login: "sam", name: "Sam Rivera", email: "sam@example.test", role: "employee", status: "active" },
        ],
        state: () => ({ state: "ok" }),
        serverId: () => undefined,
      }) as never,
      // the principal carries more than the directory may hand out
      bySubject: (_iss, sub) => (sub === "u-ada"
        ? { id: ADA, subject: "u-ada", avatar: "v1", label: "Design lead", teams: [{ id: "t1", manager: true }], email: "ada@example.test", scopes: ["admin"], sessions: ["s-ada"], connections: [{ provider: "x" }] }
        : { id: SAM, teams: [] }) as never,
      viewerRole: () => "member",
      settings: () => ({ orgKeyConfigured: false, allowFullAccess: true, memberEnvironmentAutonomy: true, memberAutoApproval: true }),
      pendingAdminApprovals: () => [],
      teams: () => [{ id: "t1", name: "Support", managers: [ADA], members: [] }],
      viewer: () => ({ principalId: SAM, orgRole: "member", managedTeamIds: [] }),
    });
    const { status, body } = await call(routes, "/api/org/directory");
    expect(status).toBe(200);
    const ada = (body.people as Array<Record<string, unknown>>).find((person) => person.principalId === ADA)!;
    expect(Object.keys(ada).sort()).toEqual(["avatarUrl", "disabled", "email", "label", "login", "name", "principalId", "role", "teams"]);
    expect(ada.teams).toEqual([{ id: "t1", manager: true }]);
    expect(keysOf(body.people)).toEqual(["avatarUrl", "disabled", "email", "label", "login", "name", "principalId", "role", "teams"]);
    expect(JSON.stringify(body)).not.toMatch(/phone|scopes|sessions|connections|manageUrl|s-ada/);
  });

  it("presence: a colleague's state and last seen time, and a hidden one reads as offline with no time", async () => {
    let hidden = false;
    const routes = createPresenceRoutes({
      organization: () => true,
      viewer: (auth) => ({ ok: true, id: principalOf(auth)!, sessionId: "s" }),
      people: () => [ADA, SAM],
      view: (id) => ({ principalId: id, state: "online", lastSeenAt: 1_000 }),
      hidden: (id) => hidden && id === ADA,
      heartbeat: (id) => ({ principalId: id, state: "online", lastSeenAt: 1 }),
    });
    const open = await call(routes, "/api/org/presence");
    const ada = (open.body.people as Array<Record<string, unknown>>).find((row) => row.principalId === ADA)!;
    expect(Object.keys(ada).sort()).toEqual(["lastSeenAt", "principalId", "state"]);
    hidden = true;
    const shut = await call(routes, "/api/org/presence");
    expect((shut.body.people as Array<Record<string, unknown>>).find((row) => row.principalId === ADA)).toEqual({ principalId: ADA, state: "offline", lastSeenAt: null });
  });

  it("label: the labels map, nothing else", async () => {
    const routes = createPersonLabelRoutes({
      caller: (auth) => ({ principalId: principalOf(auth) ?? null, admin: false, managedTeamIds: [] }),
      person: () => null,
      labels: () => ({ [ADA]: "Design lead" }),
      save: () => true,
      changed: () => {},
    });
    const { body } = await call(routes, "/api/people/labels");
    expect(body).toEqual({ labels: { [ADA]: "Design lead" } });
  });

  it("achievements: the public card only (points, level, title, unlocked ids and times); a private card is absent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-colleague-card-"));
    dirs.push(dir);
    const store = createAchievementStore({ dataDir: dir, persistDelayMs: 0 });
    store.record(ADA, [{ type: "message.sent" }], "server");
    store.updateSettings(ADA, { title: "rookie" });
    store.record(BOB, [{ type: "message.sent" }], "server");
    store.updateSettings(BOB, { public: false });
    const routes = createAchievementRoutes({ store, person: principalOf as (auth: RequestAuth) => string | null, unlocked: () => {} });
    const { body } = await call(routes, `/api/achievements/public?ids=${ADA},${BOB}`);
    expect(Object.keys(body)).toEqual(["points"]);
    expect(Object.keys(body.points)).toEqual([ADA]);
    expect(Object.keys(body.points[ADA]).sort()).toEqual(["level", "points", "title", "unlocked"]);
    expect(keysOf(body.points[ADA].unlocked)).toEqual(["id", "points", "unlockedAt"]);
    expect(JSON.stringify(body)).not.toMatch(/streak|settings|items|recent|rewards/);
  });

  it("achievements: a person's card adds its banner, showcase and animated avatar, narrowed to what the colleague already sees (D-20261207-032, M-20261207-034, D-20261207-033)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-colleague-card-"));
    dirs.push(dir);
    const store = createAchievementStore({ dataDir: dir, persistDelayMs: 0 });
    store.record(ADA, [{ type: "message.sent" }], "server");
    store.updateCard(ADA, {
      banner: { bannerUrl: "/api/attachments/wide.png", bannerPreset: "dots", bannerZoom: 2, bannerFocusX: 0.3, bannerFocusY: 0.6, bannerEffects: { grain: true } },
      showcase: { achievements: ["first-words"], botId: "nimbus", pageId: "page_app01" },
      avatar: { animatedUrl: "/api/attachments/moves.gif", mascotLook: { character: "owl" } },
    });
    store.updateSettings(ADA, { sound: false });
    // Sam sees Ada's app, not her bot
    const card: ProfileCardAccess = {
      ownsBot: () => true, ownsPage: () => true,
      seesBot: (viewer) => viewer === ADA,
      seesPage: (viewer) => viewer === ADA || viewer === SAM,
      images: { stored: () => true, reads: () => true },
    };
    const routes = createAchievementRoutes({ store, person: principalOf as (auth: RequestAuth) => string | null, unlocked: () => {}, card });
    const { body } = await call(routes, `/api/achievements/public?ids=${ADA}`);
    expect(Object.keys(body.points[ADA]).sort()).toEqual(["card", "level", "points", "unlocked"]);
    const shown = body.points[ADA].card;
    expect(Object.keys(shown).sort()).toEqual(["avatar", "banner", "showcase"]);
    expect(Object.keys(shown.banner).sort()).toEqual(["bannerEffects", "bannerFocusX", "bannerFocusY", "bannerPreset", "bannerUrl", "bannerZoom"]);
    expect(shown.showcase).toEqual({ achievements: ["first-words"], pageId: "page_app01" });
    expect(shown.avatar).toEqual({ animatedUrl: "/api/attachments/moves.gif" });
    expect(JSON.stringify(body)).not.toMatch(/mascotLook|"animate"|sound|nimbus|streak|settings|items|recent|rewards/);
  });

  it("library: only the files of the rooms both people are in, each with its room", async () => {
    const rooms: PersonLibraryRoom[] = [
      { id: "both", name: "Design review", threadId: "t-both", humanIds: [SAM, ADA] },
      { id: "theirs", name: "Ada and Bob", threadId: "t-theirs", humanIds: [ADA, BOB] },
      { id: "ada-bot", name: "Ada's bot", threadId: "t-ada-bot", humanIds: [ADA], dm: true },
    ];
    const file = (id: string, name: string): ThreadFile => ({ id, messageId: "m", source: "upload", path: `/x/${name}`, name, at: 1, size: 1, available: true });
    const files: Record<string, ThreadFile[]> = { "t-both": [file("a1", "notes.md")], "t-theirs": [file("b1", "theirs.pdf")], "t-ada-bot": [file("c1", "private.pdf")] };
    const routes = createPersonLibraryRoutes<PersonLibraryRoom>({
      viewerId: principalOf,
      groups: () => rooms,
      visible: (group, viewer) => (group.humanIds ?? []).includes(viewer),
      threadsOf: (group) => [group.threadId],
      files: async (threadId) => files[threadId] ?? [],
    });
    const { body } = await call(routes, `/api/people/${ADA}/library`);
    expect((body.files as ThreadFile[]).map((row) => row.name)).toEqual(["notes.md"]);
    expect(keysOf(body.files)).toEqual(["at", "available", "groupId", "groupName", "id", "messageId", "name", "path", "size", "source", "threadId"]);
  });

  it("bots: a colleague's private bot never reaches a member; a shared one comes without its audience", () => {
    const viewer = { principalId: SAM, orgAdmin: false, teams: [], disabled: false };
    const sees = (grants: Array<{ target: string; level: "use"; by: string; at: number }>) => seesBotForViewer({ viewerId: SAM, ownerUserId: ADA, directGrants: [], inChannels: [], viewer, grants, channelsOpenBot: false });
    expect(sees([])).toBe(false);
    expect(sees([{ target: `user:${SAM}`, level: "use", by: ADA, at: 1 }])).toBe(true);
    const shared = memberBot({ id: "nimbus", name: "Nimbus", ownerUserId: ADA, visibility: { people: [SAM, BOB] } }, { everything: false, bot: () => true } as never);
    expect(shared).not.toHaveProperty("visibility");
  });
});
