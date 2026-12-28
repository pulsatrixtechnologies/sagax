import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { BotRecord, GroupRecord } from "../store.ts";
import { createSidebarSectionsRoutes, sectionDeletion, type SidebarSectionsRouteDeps } from "./sidebar-sections.ts";
import { PASS, type RouteContext } from "./table.ts";

const auth = { kind: "loopback", trust: "owner", scopes: ["admin"] } as unknown as RequestAuth;
const bot = { id: "b1", name: "Ada", section: "Ops" } as BotRecord;

function deps(over: Partial<SidebarSectionsRouteDeps> = {}): SidebarSectionsRouteDeps {
  return {
    sections: () => ["Ops"],
    bot: (id) => (id === "b1" ? bot : undefined),
    assertTeamComputerChangeIdle: () => undefined,
    teamComputerForSection: () => undefined,
    sectionContent: () => ({}),
    sectionOccupied: () => false,
    deleteSection: (_section, _auth) => null,
    renameSection: (_section, _next, _auth) => null,
    updateTeamMembers: () => ({ ok: true, bots: [bot] }),
    setBotsSection: () => ({ ok: true, bots: [bot] }),
    wireBot: (row) => ({ id: row.id, wired: true }),
    ...over,
  };
}

function ctx(path: string, method: string, body: unknown = null, query = "") {
  const sent: Array<{ status: number; body: unknown }> = [];
  const context = {
    req: { headers: {} } as IncomingMessage,
    res: {} as ServerResponse,
    url: new URL(`http://x${path}${query}`),
    path,
    method,
    auth,
    json: ((_res: unknown, status: number, payload: unknown) => { sent.push({ status, body: payload }); }) as RouteContext["json"],
    readBody: (async () => body) as RouteContext["readBody"],
  } satisfies RouteContext;
  return { context, sent };
}

describe("createSidebarSectionsRoutes", () => {
  it("passes foreign paths", async () => {
    const route = createSidebarSectionsRoutes(deps());
    expect(await route(ctx("/api/bot-defaults", "GET").context)).toBe(PASS);
  });

  it("lists sections", async () => {
    const route = createSidebarSectionsRoutes(deps());
    const call = ctx("/api/sidebar-sections", "GET");
    await route(call.context);
    expect(call.sent).toEqual([{ status: 200, body: { sections: ["Ops"] } }]);
  });

  it("refuses delete while a team computer is assigned", async () => {
    const route = createSidebarSectionsRoutes(deps({
      teamComputerForSection: () => ({ id: "c1" }),
    }));
    const call = ctx("/api/sidebar-sections", "DELETE", null, "?section=Ops");
    await route(call.context);
    expect(call.sent[0]?.status).toBe(409);
  });

  it("renames a section", async () => {
    const renameSection = vi.fn(() => null);
    const onSectionRenamed = vi.fn();
    const route = createSidebarSectionsRoutes(deps({ renameSection, onSectionRenamed }));
    const call = ctx("/api/sidebar-sections", "PATCH", { name: "Studio" }, "?section=Ops");
    await route(call.context);
    expect(renameSection).toHaveBeenCalledWith("Ops", "Studio", auth);
    expect(onSectionRenamed).toHaveBeenCalledWith("Ops", "Studio", auth);
    expect(call.sent[0]?.status).toBe(200);
  });

  it("#2045: another person's same team name is not a 409 on create", async () => {
    const onSectionCreated = vi.fn();
    const route = createSidebarSectionsRoutes(deps({
      sections: () => ["Ops"],
      sectionsFor: () => [],
      onSectionCreated,
      setBotsSection: () => ({ ok: true, bots: [bot] }),
    }));
    const call = ctx("/api/sidebar-sections", "POST", { name: "Ops", botIds: ["b1"] });
    await route(call.context);
    expect(call.sent[0]?.status).toBe(200);
    expect(onSectionCreated).toHaveBeenCalled();
  });

  it("updates membership and wires bots", async () => {
    const assertTeamComputerChangeIdle = vi.fn();
    const route = createSidebarSectionsRoutes(deps({ assertTeamComputerChangeIdle }));
    const call = ctx("/api/sidebar-sections", "PUT", { addBotIds: ["b1"], removeBotIds: [] }, "?section=Ops");
    await route(call.context);
    expect(assertTeamComputerChangeIdle).toHaveBeenCalled();
    expect(call.sent[0]).toEqual({
      status: 200,
      body: { sections: ["Ops"], bots: [{ id: "b1", wired: true }] },
    });
  });

  it("creates a section", async () => {
    const route = createSidebarSectionsRoutes(deps());
    const bad = ctx("/api/sidebar-sections", "POST", { name: "", botIds: [] });
    await route(bad.context);
    expect(bad.sent[0]?.status).toBe(400);

    const ok = ctx("/api/sidebar-sections", "POST", { name: "New", botIds: ["b1"] });
    await route(ok.context);
    expect(ok.sent[0]?.status).toBe(200);
    expect((ok.sent[0]?.body as { section: string } | undefined)?.section).toBe("New");
  });
});

describe("remove empty teams", () => {
  it("checks the current membership, computer and viewer before every deletion", async () => {
    const names = new Set(["A", "B", "Busy", "Computer", "Later"]);
    const onSectionRemoved = vi.fn();
    const route = createSidebarSectionsRoutes(deps({
      sectionsFor: () => [...names],
      sectionOccupied: name => name === "Busy",
      teamComputerForSection: name => name === "Computer",
      deleteSection: name => { names.delete(name); return null; },
      onSectionRemoved,
    }));
    const call = ctx("/api/sidebar-sections", "DELETE", { sections: ["A", "Busy", "Computer", "Other", "B", "A"] }, "?empty=1");
    await route(call.context);
    expect(call.sent).toMatchObject([{ status: 200, body: { occupancy: { Computer: { computer: true }, Busy: { members: true } }, removed: ["A", "B"], sections: ["Busy", "Computer", "Later"] } }]);
    expect(onSectionRemoved.mock.calls).toEqual([["A", auth], ["B", auth]]);
  });

  it("requires explicit targets", async () => {
    const call = ctx("/api/sidebar-sections", "DELETE", { sections: [] }, "?empty=1");
    await createSidebarSectionsRoutes(deps())(call.context);
    expect(call.sent[0]?.status).toBe(400);
  });
});

it("protects archived bots, rooms and unattended hosts even if absent from the displayed map", () => {
  const { sectionOccupied } = sectionDeletion({
    store: {
      bots: [{ ...bot, archivedAt: 1 } as BotRecord],
      groups: [{ section: "Room" } as GroupRecord],
      deleteSection: vi.fn(), deleteSectionForOwner: vi.fn(),
    },
    sectionChannels: null,
    localPrincipalId: () => "owner",
    ownedBy: () => true,
    teamComputers: { forSection: () => undefined },
    remoteHostTeams: { forPrincipal: owner => new Map([
      ["host", { hostId: "host", section: "Desk", assignedAt: 1, principalId: owner }],
    ]) },
  });
  for (const name of ["Ops", "Room", "Desk"]) expect(sectionOccupied(name, auth)).toBe(true);
  expect(sectionOccupied("Free", auth)).toBe(false);
});

it("keeps teams with instructions, memory or settings even when submitted directly", async () => {
  const names = ["Brief", "Notes", "Tuned", "Free"];
  const route = createSidebarSectionsRoutes(deps({
    sections: () => names,
    sectionContent: name => ({ instructions: name === "Brief", memory: name === "Notes", settings: name === "Tuned" }),
  }));
  const call = ctx("/api/sidebar-sections", "DELETE", { sections: names }, "?empty=1");
  await route(call.context);
  expect(call.sent[0]?.body).toMatchObject({ removed: ["Free"] });
});

it("previews only visible teams without looking up another owner's content", async () => {
  const sectionContent = vi.fn(() => ({ memory: true }));
  const route = createSidebarSectionsRoutes(deps({
    sectionsFor: () => ["Shared", "Mine"],
    sectionOccupied: name => name === "Shared",
    sectionContent,
  }));
  const call = ctx("/api/sidebar-sections", "GET", null, "?empty=1");
  await route(call.context);
  expect(sectionContent.mock.calls).toEqual([["Mine", auth]]);
  expect(call.sent[0]?.body).toEqual({
    sections: ["Shared", "Mine"],
    occupancy: { Shared: { members: true }, Mine: { computer: false, memory: true } },
  });
});
