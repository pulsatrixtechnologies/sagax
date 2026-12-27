// Characterization of the B2 bots-content routes moved out of server/index.ts
// (#1388): bot skills, skills-library, and bot skills-library assignment.
// Auth gate already ran; fake deps cover PASS, refusals, and happy paths.
import { describe, expect, it, vi } from "vitest";

import { requiredScope, type RequestAuth } from "../auth/request-auth.ts";
import type { BotRecord } from "../store.ts";
import {
  createBotsContentRoutes,
  type BotsContentRouteDeps,
  type BotsContentStore,
} from "./bots-content.ts";
import { PASS, type RouteContext } from "./table.ts";
import { installLibrarySkill, readSkillLibraryIndex } from "../skills/skill-library.ts";

const bot = {
  id: "b1",
  name: "Ada",
  ownerUserId: "pr_owner",
  assignedSkills: ["order-audit"],
} as unknown as BotRecord;

const sessionOwner: RequestAuth = {
  kind: "session",
  via: "cookie",
  scopes: ["client"],
  session: {
    id: "s1",
    label: "web",
    scopes: ["client"],
    createdAt: 0,
    expiresAt: 0,
    lastUsedAt: 0,
    principalId: "pr_owner",
  } as never,
};

const sessionOther: RequestAuth = {
  ...sessionOwner,
  session: { ...sessionOwner.session!, principalId: "pr_other" } as never,
};

function storeStub(over: Partial<BotsContentStore> = {}): BotsContentStore {
  return {
    bots: [bot],
    bot: (id) => (id === "b1" ? bot : null),
    patchBot: vi.fn(() => bot),
    ...over,
  };
}

function baseDeps(over: Partial<BotsContentRouteDeps> = {}): BotsContentRouteDeps {
  return {
    store: storeStub(),
    identity: { kind: "solo" },
    skillsLibraryEnabled: () => true,
    botSkillsRefusal: () => null,
    sessionPrincipal: (auth) => (auth.kind === "session" ? auth.session.principalId ?? null : null),
    effectiveBotOwner: (b) => String(b.ownerUserId ?? ""),
    localPrincipalId: () => "pr_owner",
    samePerson: (a, b) => a === b,
    listBotSkills: () => [{ name: "private-one", description: "d", source: "local", enabled: false, warnings: [] } as never],
    listStagedSkillWrites: () => [],
    stagedSkillListing: (staged) => {
      const row = staged as unknown as Record<string, unknown>;
      const { files: _files, baseSha256: _base, baseAppliedStageId: _baseApplied, ...listing } = row;
      return listing;
    },
    githubCredentialsFor: () => [],
    computerOwner: () => true,
    callerCan: () => false,
    pluginSkillSource: () => null,
    ...over,
  };
}

function context(path: string, method = "GET", auth: RequestAuth = sessionOwner, body: unknown = {}, query = "") {
  const json = vi.fn();
  const readBody = vi.fn(async () => body);
  const res = {
    statusCode: 0,
    setHeader: vi.fn(),
    end: vi.fn(),
    headersSent: false,
    writableEnded: false,
  };
  return {
    json,
    res,
    ctx: {
      req: { headers: {} },
      res,
      url: new URL(`http://x${path}${query}`),
      path,
      method,
      auth,
      json,
      readBody,
    } as unknown as RouteContext,
  };
}

describe("bots-content foreign paths", () => {
  it("passes messages, profile, plugins, zip, rules, and workspace", async () => {
    const handler = createBotsContentRoutes(baseDeps());
    expect(await handler(context("/api/bots/b1/messages").ctx)).toBe(PASS);
    expect(await handler(context("/api/bots/b1/profile").ctx)).toBe(PASS);
    expect(await handler(context("/api/bots/b1/plugins").ctx)).toBe(PASS);
    expect(await handler(context("/api/bots/b1/zip").ctx)).toBe(PASS);
    expect(await handler(context("/api/bots/b1/rules").ctx)).toBe(PASS);
    expect(await handler(context("/api/bots/b1/workspace").ctx)).toBe(PASS);
    expect(await handler(context("/api/bots/b1/skills/s1/share", "POST").ctx)).toBe(PASS);
  });

  it("points unscoped skill reads to the bot route", async () => {
    const handler = createBotsContentRoutes(baseDeps());
    expect(requiredScope("GET", "/api/skills", { orgDirectory: true })).toBe("client");
    const { ctx, json } = context("/api/skills", "GET");
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 400, {
      error: expect.stringContaining("/api/bots/:botId/skills"),
    });
    expect(await handler(context("/api/skills", "POST").ctx)).toBe(PASS);
  });

  it("passes when the method is wrong for an owned path", async () => {
    const handler = createBotsContentRoutes(baseDeps());
    expect(await handler(context("/api/skills-library", "DELETE").ctx)).toBe(PASS);
    expect(await handler(context("/api/bots/b1/skill-template", "GET").ctx)).toBe(PASS);
  });
});

describe("bots-content auth refusals", () => {
  it("refuses bot skill changes when botSkillsRefusal says so", async () => {
    const handler = createBotsContentRoutes(baseDeps({
      identity: { kind: "perspicax" },
      botSkillsRefusal: () => ({
        status: 403,
        body: { error: "Only the bot's owner, or someone who manages it, can change its skills.", code: "skills_owner_only" },
      }),
    }));
    const { ctx, json } = context("/api/bots/b1/skills", "POST", sessionOther, { source: "acme/tools" });
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 403, expect.objectContaining({ code: "skills_owner_only" }));
  });

  it("refuses library mutation when neither computer owner nor skills.library", async () => {
    const handler = createBotsContentRoutes(baseDeps({
      identity: { kind: "perspicax" },
      computerOwner: () => false,
      callerCan: () => false,
    }));
    const { ctx, json } = context("/api/skills-library/order-audit/review", "POST", sessionOther, { action: "accept" });
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 403, expect.objectContaining({}));
  });

  it("returns 404 when skills library is disabled", async () => {
    const handler = createBotsContentRoutes(baseDeps({ skillsLibraryEnabled: () => false }));
    const { ctx, json } = context("/api/skills-library", "GET");
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 404, { error: "skills library is not enabled" });
  });

  it("returns 404 for an unknown bot on skills GET", async () => {
    const handler = createBotsContentRoutes(baseDeps({
      store: storeStub({ bot: () => null }),
    }));
    const { ctx, json } = context("/api/bots/missing/skills", "GET");
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 404, { error: "no such bot" });
  });
});

describe("bots-content happy paths", () => {
  it("lists legacy bot skills when the library feature is off", async () => {
    const handler = createBotsContentRoutes(baseDeps({ skillsLibraryEnabled: () => false }));
    const { ctx, json } = context("/api/bots/b1/skills", "GET");
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 200, expect.objectContaining({
      skills: [expect.objectContaining({ name: "private-one" })],
      staged: [],
    }));
  });

  it("refuses skill-template body that is not a skill", async () => {
    const handler = createBotsContentRoutes(baseDeps());
    const { ctx, json } = context("/api/bots/b1/skill-template", "POST", sessionOwner, {
      name: "follow-up",
      source: "conversation",
      text: "not a skill",
      enabled: false,
    });
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 400, expect.objectContaining({ error: expect.any(String) }));
  });
});

describe("#4504: update fields and what the organization requires", () => {
  it("lists each bot skill with its update fields", async () => {
    const handler = createBotsContentRoutes(baseDeps({
      skillsLibraryEnabled: () => false,
      skillUpdateFields: (place, skill) => ({ updateKey: `skill:${place.scope}:${place.target}:${skill.name}` }),
    }));
    const { ctx, json } = context("/api/bots/b1/skills", "GET");
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.anything(), 200, expect.objectContaining({
      skills: [expect.objectContaining({ name: "private-one", updateKey: "skill:bot:b1:private-one" })],
    }));
  });

  it("a skill an organization package put on the bot (offered, preset) stays removable", async () => {
    const handler = createBotsContentRoutes(baseDeps());
    const { ctx, json } = context("/api/bots/b1/skills/house-rules", "DELETE");
    await handler(ctx);
    expect(json).not.toHaveBeenCalledWith(expect.anything(), 409, expect.anything());
  });
});

describe("renaming a library skill", () => {
  const skill = (name: string) => `---\nname: ${name}\ndescription: Plans a trip.\n---\n\nList the stops.\n`;

  it("finishes a rename that stopped once the library had the new name: every bot follows it when the app starts again", async () => {
    installLibrarySkill({ name: "trip-plan", instructions: skill("trip-plan"), source: "local-import", reviewState: "approved" });
    const bots = [{ id: "b1", name: "Ada", assignedSkills: ["trip-plan", "order-audit"] }, { id: "b2", name: "Nimbus", assignedSkills: ["trip-plan"] }] as unknown as BotRecord[];
    let diskFull = true;
    const store = storeStub({
      bots,
      bot: (id) => bots.find((entry) => entry.id === id) ?? null,
      patchBot: (id, patch) => {
        if (diskFull) throw new Error("no space left");
        return Object.assign(bots.find((entry) => entry.id === id)!, patch);
      },
    });
    const rename = context("/api/skills-library/trip-plan", "PUT", sessionOwner, { name: "journey-plan", description: "Plans a trip.", instructions: "List the stops." });
    await expect(createBotsContentRoutes(baseDeps({ store }))(rename.ctx)).rejects.toThrow("no space left");
    expect(Object.keys(readSkillLibraryIndex())).toEqual(["journey-plan"]);
    expect(bots.map((entry) => entry.assignedSkills)).toEqual([["trip-plan", "order-audit"], ["trip-plan"]]);

    diskFull = false;
    createBotsContentRoutes(baseDeps({ store }));
    expect(bots.map((entry) => entry.assignedSkills), "no bot keeps the name the library no longer has").toEqual([["journey-plan", "order-audit"], ["journey-plan"]]);
    const patched = vi.fn();
    createBotsContentRoutes(baseDeps({ store: { ...store, patchBot: patched } }));
    expect(patched, "finished once").not.toHaveBeenCalled();
  });
});

describe("formatted skills and personal links", () => {
  it("gets names from each allowed session, never the submitted skill", async () => {
    const handler = createBotsContentRoutes(baseDeps({ skillAuthor: id => id === "pr_owner" ? "Ada" : "Lin" }));
    const path = "/api/bots/b1/skills/travel";
    const add = context("/api/bots/b1/skill-template", "POST", sessionOwner, {
      name: "travel", text: "---\nname: travel\ndescription: Plan a trip\n---\nStart here.\n",
      description: "Plan a trip", enabled: true, source: "written:bot settings",
    });
    await handler(add.ctx);
    expect(add.json).toHaveBeenCalledWith(add.res, 201, expect.anything());
    const edit = context(path, "PUT", sessionOther, { name: "travel", description: "Plan a trip", instructions: "Next stop." });
    await handler(edit.ctx);
    const history = context(path + "/history");
    await handler(history.ctx);
    expect(history.json).toHaveBeenCalledWith(history.res, 200, { versions: [
      expect.objectContaining({ authorName: "Lin", by: "person" }),
      expect.objectContaining({ authorName: "Ada", by: "person", before: null }),
    ] });
    await handler(context(path, "DELETE").ctx);
  });

  it("does not copy another person's private skill into the caller's collection", async () => {
    const handler = createBotsContentRoutes(baseDeps({ identity: { kind: "perspicax" }, personalSkills: {} as never }));
    const req = context("/api/bots/b1/skills/travel", "PATCH", sessionOther, { personalLink: "private" });
    await handler(req.ctx);
    expect(req.json).toHaveBeenCalledWith(req.res, 403, expect.anything());
  });
});

describe("#9759: one bot's switch of a shared skill", () => {
  const text = (name: string) => `---\nname: ${name}\ndescription: Check orders.\n---\nReview orders.\n`;
  const patch = async (deps: Partial<BotsContentRouteDeps>, name: string, enabled: boolean) => {
    const req = context(`/api/bots/b1/skills/${name}`, "PATCH", sessionOwner, { enabled });
    await createBotsContentRoutes(baseDeps(deps))(req.ctx);
    return req.json.mock.calls[0]!.slice(1) as [number, Record<string, unknown>];
  };

  it("does not turn on a learned skill the person declined", async () => {
    const { listSkills, rejectStagedSkillWrite, stageSkillWrite } = await import("../skills/skills.ts");
    const staged = stageSkillWrite("b1", { action: "create", files: [{ path: "SKILL.md", content: text("declined-steps") }], source: "conversation" });
    if ("error" in staged) throw new Error(staged.error);
    expect(rejectStagedSkillWrite("b1", staged.id)).toEqual({ rejected: true });
    expect((await patch({}, "declined-steps", true))[0]).toBe(404);
    expect(listSkills("b1").some((skill) => skill.name === "declined-steps")).toBe(false);
  });

  it("leaves an unattached library skill alone while the engine loads one of that name, and ignores the library when it is off", async () => {
    const { deleteLibrarySkill } = await import("../skills/skill-library.ts");
    expect(installLibrarySkill({ name: "weekly-check", instructions: text("weekly-check"), source: "local", reviewState: "approved" })).not.toHaveProperty("error");
    try {
      const store = storeStub();
      const native = { ...baseDeps().listBotSkills(bot)[0]!, name: "weekly-check", origin: "native" as const };
      expect((await patch({ store, listNativeBotSkills: () => [native] }, "weekly-check", true))[0]).toBe(200);
      expect((await patch({ store, skillsLibraryEnabled: () => false }, "weekly-check", true))[0]).toBe(404);
      expect(store.patchBot).not.toHaveBeenCalled();
      expect((await patch({ store }, "weekly-check", true))[0]).toBe(200);
      expect(store.patchBot).toHaveBeenCalledWith("b1", { assignedSkills: ["order-audit", "weekly-check"] });
    } finally {
      deleteLibrarySkill("weekly-check");
    }
  });

  it("turns off the engine's skill of the same name too, then puts both back as they were", async () => {
    const { deleteLibrarySkill, setLibrarySkillReviewState } = await import("../skills/skill-library.ts");
    const { isNativeSkillEnabled, setNativeSkillEnabled } = await import("../skills/native-skill-choices.ts");
    const name = "same-name";
    expect(installLibrarySkill({ name, instructions: text(name), source: "local", reviewState: "approved" })).not.toHaveProperty("error");
    const row = { ...bot, assignedSkills: [name] } as BotRecord;
    const store = storeStub({ bots: [row], bot: () => row, patchBot: (_id, change) => Object.assign(row, change) });
    const natives = () => [name, "engine-only"].map((one) => ({ ...baseDeps().listBotSkills(bot)[0]!, name: one, origin: "native" as const, enabled: isNativeSkillEnabled("b1", one) }));
    const set = (enabled: boolean, one = name) => patch({ store, listNativeBotSkills: natives }, one, enabled);
    const state = () => [row.assignedSkills!.includes(name), isNativeSkillEnabled("b1", name)];
    try {
      for (const engineOn of [true, false]) {
        setNativeSkillEnabled("b1", name, engineOn);
        expect((await set(false))[0]).toBe(200);
        expect(state()).toEqual([false, false]);
        // said twice, and another engine skill switched in between: still remembered
        expect((await set(false))[0]).toBe(200);
        await set(false, "engine-only");
        await set(true, "engine-only");
        expect((await set(true))[0]).toBe(200);
        expect(state()).toEqual([true, engineOn]);
      }
      // no longer approved meanwhile: it stays off
      expect((await set(false))[0]).toBe(200);
      setLibrarySkillReviewState(name, "disabled");
      expect((await set(true))[0]).toBe(409);
      expect(state()).toEqual([false, false]);
      // gone from the library: only the engine's own is left to switch
      deleteLibrarySkill(name);
      expect((await set(true))[0]).toBe(200);
      expect(state()).toEqual([false, true]);
    } finally {
      deleteLibrarySkill(name);
      for (const one of [name, "engine-only"]) setNativeSkillEnabled("b1", one, true);
    }
  });
});

it("keeps legacy row order and ignores hidden assignments when the library is off", async () => {
  const { INDEX_MAX_SKILLS } = await import("../skills/skills.ts");
  const { deleteLibrarySkill } = await import("../skills/skill-library.ts");
  const rows = ["zulu", "alpha"].map(name => ({ ...baseDeps().listBotSkills(bot)[0]!, name }));
  const handler = createBotsContentRoutes(baseDeps({ skillsLibraryEnabled: () => false, listBotSkills: () => rows }));
  const instructions = "---\nname: order-audit\ndescription: Check orders.\n---\nReview orders.\n";
  expect(installLibrarySkill({ name: "order-audit", instructions, source: "local", reviewState: "approved" })).not.toHaveProperty("error");
  try {
    const req = context("/api/bots/b1/skills", "GET", sessionOwner, {}, "?overview=1");
    await handler(req.ctx);
    // Each row also carries the open conversation's use count, zero here.
    // Both visible rows are disabled. The saved assignment is inert while the library is off.
    expect(req.json.mock.calls[0]?.[2]).toEqual({ skills: rows.map(row => ({ ...row, uses: 0 })), remaining: INDEX_MAX_SKILLS, staged: [] });
  } finally {
    deleteLibrarySkill("order-audit");
  }
});

it("refuses a solo personal link without a session or local person before accessing the library", async () => {
  const root = vi.fn();
  const handler = createBotsContentRoutes(baseDeps({ localPrincipalId: () => "", personalSkills: { root } as never }));
  const req = context("/api/bots/b1/skills/travel", "PATCH", { kind: "loopback", scopes: [] }, { personalLink: "private" });
  await handler(req.ctx);
  expect(req.json).toHaveBeenCalledWith(req.res, 403, expect.anything());
  expect(root).not.toHaveBeenCalled();
});

it("shows each name once with private skills first without the library", async () => {
  const own = baseDeps().listBotSkills(bot)[0]!;
  const native = { ...own, origin: "native" as const, name: "weekly" };
  const handler = createBotsContentRoutes(baseDeps({
    skillsLibraryEnabled: () => false,
    listNativeBotSkills: () => [{ ...native, name: own.name }, native, { ...native, source: "other" }],
  }));
  const req = context("/api/bots/b1/skills", "GET", sessionOwner, {}, "?overview=1");
  await handler(req.ctx);
  // Each row also carries the open conversation's use count, zero here.
  expect(req.json.mock.calls[0]?.[2].skills).toEqual([own, native].map(row => ({ ...row, uses: 0 })));
});

it("counts enabled personal skills even when they fill more than the old prompt index", async () => {
  const { INDEX_MAX_SKILLS } = await import("../skills/skills.ts");
  const personal = Array.from({ length: INDEX_MAX_SKILLS * 2 }, (_, i) => ({
    name: `weekly-${i}`, enabled: i === 0, disableModelInvocation: i === 1,
  }));
  personal[1]!.enabled = true;
  const handler = createBotsContentRoutes(baseDeps({
    personalSkills: { list: () => personal, root: () => "unused-personal-library" } as never,
  }));
  async function remaining() {
    const req = context("/api/bots/b1/skills");
    await handler(req.ctx);
    return req.json.mock.calls[0]?.[2].remaining;
  }
  expect.soft(await remaining()).toBe(INDEX_MAX_SKILLS - 1);
  for (const skill of personal) skill.enabled = true;
  expect.soft(await remaining()).toBe(0);
});

it("counts successful skill reads once per call on the bot row, excluding setup and edits", async () => {
  const read = { name: "workspace_read", input: "skills/private-one/SKILL.md", ok: true };
  const store = storeStub({
    bot: () => ({ ...bot, threadId: "story" }),
    activePath: () => [read, { ...read, input: "skill-library/private-one/SKILL.md" },
      { ...read, ok: false }, { ...read, setup: true }, { ...read, name: "Write" }]
      .map(tool => ({ kind: "activity", tool })),
  });
  const { ctx, json } = context("/api/bots/b1/skills");
  await createBotsContentRoutes(baseDeps({ store, skillsLibraryEnabled: () => false }))(ctx);
  expect(json.mock.calls[0]![2].skills[0].uses).toBe(2);
});

it("returns only the requested conversation's used skills and rejects foreign threads", async () => {
  const store = storeStub({
    taskByThread: (_, id) => id === "story" ? {} : undefined,
    activePath: () => ["notes", "report", "notes"].map(input => ({ kind: "activity", tool: { name: "Skill", input, ok: true } })),
  });
  const route = createBotsContentRoutes(baseDeps({ store }));
  for (const id of ["story", "foreign"]) {
    const { ctx, json } = context("/api/bots/b1/skills", "GET", sessionOwner, {}, "?usage=1&threadId=" + id);
    await route(ctx);
    if (id === "story") expect(json.mock.calls[0]![2]).toEqual({ usage: { notes: 2, report: 1 } });
    else expect(json.mock.calls[0]![1]).toBe(404);
  }
});

it("counts the linked personal row returned by the legacy listing", async () => {
  const { INDEX_MAX_SKILLS } = await import("../skills/skills.ts");
  const personal = { ...baseDeps().listBotSkills(bot)[0]!, name: "weekly", origin: "me", enabled: true };
  const handler = createBotsContentRoutes(baseDeps({
    skillsLibraryEnabled: () => false,
    listBotSkills: () => [personal],
  }));
  const req = context("/api/bots/b1/skills", "GET", sessionOwner, {}, "?overview=1");
  await handler(req.ctx);
  expect(req.json.mock.calls[0]?.[2]).toMatchObject({ skills: [personal], remaining: INDEX_MAX_SKILLS - 1 });
});

it("sorts linked personal skills by last use and counts them in the library overview", async () => {
  const { INDEX_MAX_SKILLS } = await import("../skills/skills.ts");
  const { recordUses } = await import("../skills/skill-usage.ts");
  const { resetWorkspaceUsageCache } = await import("../workspace/workspace-usage.ts");
  const personal = ["alpha", "weekly"].map(name => ({ name, enabled: true }));
  const handler = createBotsContentRoutes(baseDeps({
    personalSkills: { list: () => personal, root: () => "unused-personal-library" } as never,
  }));
  try {
    recordUses(bot.id, ["weekly"], () => "me");
    const req = context("/api/bots/b1/skills");
    await handler(req.ctx);
    expect(req.json.mock.calls[0]?.[2]).toMatchObject({
      skills: [{ name: "weekly", origin: "me" }, { name: "alpha", origin: "me" }],
      remaining: INDEX_MAX_SKILLS - 2,
    });
  } finally {
    resetWorkspaceUsageCache();
  }
});

describe("#10561: recovering an orphaned skill folder through the route", () => {
  it("lists an orphan with either library setting and archives it", async () => {
    const { existsSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { workspaceDir } = await import("../workspace/workspace.ts");
    const orphansDir = join(workspaceDir(bot.id), "skills");
    mkdirSync(join(orphansDir, "alpha"), { recursive: true });
    writeFileSync(join(orphansDir, "alpha", "SKILL.md"), "---\nname: alpha\ndescription: A skill the person wrote by hand.\n---\n\nDo the thing.\n", "utf8");
    const handler = createBotsContentRoutes(baseDeps());
    try {
      for (const enabled of [true, false]) {
        const list = createBotsContentRoutes(baseDeps({ skillsLibraryEnabled: () => enabled }));
        const request = context("/api/bots/b1/skills", "GET", sessionOwner);
        await list(request.ctx);
        expect(request.json, `library enabled: ${enabled}`).toHaveBeenCalledWith(expect.anything(), 200, expect.objectContaining({
          orphans: expect.arrayContaining([{ name: "alpha", hasSkillMd: true, fileCount: 1, unsafe: false }]),
        }));
      }
      const { ctx, json } = context("/api/bots/b1/skills/orphans/alpha/recover", "POST", sessionOwner, { action: "archive" });
      expect(await handler(ctx), "the route answers, it is not passed on").not.toBe(PASS);
      expect(json).toHaveBeenCalledWith(json.mock.calls[0]![0], 200, expect.objectContaining({ archived: true }));
      expect(existsSync(join(orphansDir, "alpha"))).toBe(false);
    } finally {
      rmSync(join(orphansDir, "alpha"), { recursive: true, force: true });
    }
  });

  it("refuses a person who is neither owner nor manager and leaves the folder untouched", async () => {
    const { mkdirSync, rmSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { workspaceDir } = await import("../workspace/workspace.ts");
    const folder = join(workspaceDir(bot.id), "skills", "beta");
    mkdirSync(folder, { recursive: true });
    const handler = createBotsContentRoutes(baseDeps({
      identity: { kind: "perspicax" },
      botSkillsRefusal: () => ({ status: 403, body: { code: "skills_owner_only" } }),
    }));
    try {
      const { ctx, json } = context("/api/bots/b1/skills/orphans/beta/recover", "POST", sessionOther, { action: "archive" });
      await handler(ctx);
      expect(json).toHaveBeenCalledWith(expect.anything(), 403, expect.objectContaining({ code: "skills_owner_only" }));
      expect(statSync(folder).isDirectory()).toBe(true);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("answers 404 for another bot's folder and never touches it", async () => {
    const { mkdirSync, rmSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { workspaceDir } = await import("../workspace/workspace.ts");
    const otherId = "b2";
    const otherBot = { ...bot, id: otherId } as unknown as BotRecord;
    const store = storeStub({ bots: [bot, otherBot], bot: (id) => (id === bot.id ? bot : id === otherId ? otherBot : null) });
    const folder = join(workspaceDir(otherId), "skills", "gamma");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "SKILL.md"), "---\nname: gamma\ndescription: Someone else's folder.\n---\n\nDo not touch.\n", "utf8");
    const handler = createBotsContentRoutes(baseDeps({ store }));
    try {
      const { ctx, json } = context("/api/bots/b1/skills/orphans/gamma/recover", "POST", sessionOwner, { action: "archive" });
      await handler(ctx);
      expect(json.mock.calls[0]?.[1]).toBe(404);
      expect(json.mock.calls.filter((call) => call[1] === 200), "never archived").toHaveLength(0);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

it("counts a personal skill read once when both fields contain its recorded path", async () => {
  const { skillUsagePath } = await import("../skills/skill-usage.ts");
  const path = skillUsagePath("weekly", "me");
  const store = storeStub({
    taskByThread: () => ({}),
    activePath: () => [{ kind: "activity", tool: { name: "workspace_read", input: path, summary: path, ok: true } }],
  });
  const req = context("/api/bots/b1/skills", "GET", sessionOwner, {}, "?usage=1&threadId=story");
  await createBotsContentRoutes(baseDeps({ store }))(req.ctx);
  expect(req.json.mock.calls[0]?.[2]).toEqual({ usage: { weekly: 1 } });
});
