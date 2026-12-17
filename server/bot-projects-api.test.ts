import { savedRoster } from "./testing/saved-roster.ts";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchVerificationServer, type VerificationServer } from "../scripts/control-omb.ts";

describe("organizational folders through an isolated HTTP fixture", () => {
  let fixture: VerificationServer;
  let models: string[];
  const evidence: unknown[] = [];
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${fixture.info.url}${path}`, {
      method,
      headers: { "content-type": "application/json", origin: fixture.info.url },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = { status: response.status, body: await response.json() as any };
    evidence.push({ method, path, body, result });
    return result;
  };
  const selection = (model: string) => ({ instanceId: "claude", model });
  const getBot = async (botId: string) => (await api("GET", "/api/bots?messages=30")).body.bots.find((bot: any) => bot.id === botId);
  const persistedBot = (botId: string) => JSON.parse(savedRoster(fixture.info.dataDir)).find((bot: any) => bot.id === botId);

  beforeAll(async () => {
    fixture = await launchVerificationServer();
    const wrapper = join(fixture.info.dataDir, "project-fixture.mjs");
    writeFileSync(wrapper, [
      "#!/usr/bin/env node",
      'process.env.FAKE_CLAUDE_MODE = "hang";',
      `await import(${JSON.stringify(pathToFileURL(join(process.cwd(), "server/testing/fake-claude-cli.ts")).href)});`,
    ].join("\n"), { mode: 0o700 });
    expect((await api("PATCH", "/api/instances/claude", { cli: wrapper })).status).toBe(200);
    const catalog = (await api("GET", "/api/instances")).body.instances.find((instance: any) => instance.instanceId === "claude");
    models = catalog.models.options.map((model: any) => model.id);
    expect(models.length).toBeGreaterThanOrEqual(2);
  });

  afterAll(async () => {
    if (!fixture) return;
    const evidencePath = `${fixture.info.logPath}.projects.json`;
    writeFileSync(evidencePath, JSON.stringify({ fixture: fixture.info, requests: evidence }, null, 2));
    console.info(JSON.stringify({ ...fixture.info, evidencePath }));
    await fixture.close();
  });

  it("moves a live thread between folders without changing its model or deleting history", async () => {
    const bot = (await api("POST", "/api/bots", { name: "Project fixture", modelSelection: selection(models[0]) })).body.bot;
    const originalThread = bot.threadId;
    const created = await api("POST", `/api/bots/${bot.id}/projects`, { name: "  Website  ", emoji: "🖥️" });
    expect(created.status).toBe(201);
    expect(created.body.project).toEqual({ id: expect.any(String), name: "Website", emoji: "🖥️" });
    const projectId = created.body.project.id;
    const other = (await api("POST", `/api/bots/${bot.id}/projects`, { name: "Research", emoji: "🔬" })).body.project;
    const first = (await api("POST", `/api/bots/${bot.id}/tasks`, { title: "Landing page", projectId })).body.task;
    expect(first).toMatchObject({ projectId, modelSelection: selection(models[0]) });
    expect((await api("PATCH", `/api/bots/${bot.id}/tasks/${first.threadId}`, { modelSelection: selection(models[1]) })).status).toBe(200);
    expect(first.cwd).toBeUndefined();
    expect((await api("POST", `/api/bots/${bot.id}/messages`, { threadId: first.threadId, text: "Keep this project's conversation" })).status).toBe(202);
    await expect.poll(() => existsSync(join(fixture.info.dataDir, "fake-claude-dump.json"))).toBe(true);
    expect((await getBot(bot.id)).tasks.find((task: any) => task.threadId === first.threadId).busy).toBe(true);
    expect((await api("PATCH", `/api/bots/${bot.id}/projects/${projectId}`, { name: "Site" })).status).toBe(200);
    const moved = await api("PATCH", `/api/bots/${bot.id}/tasks/${first.threadId}`, { projectId: other.id });
    expect(moved.status).toBe(200);
    expect(moved.body.task).toMatchObject({ projectId: other.id, modelSelection: selection(models[1]), busy: true });
    expect(moved.body.bot.modelSelection).toEqual(selection(models[0]));
    const ungrouped = await api("DELETE", `/api/bots/${bot.id}/projects/${other.id}`);
    expect(ungrouped.status).toBe(200);
    const retained = ungrouped.body.bot.tasks.find((task: any) => task.threadId === first.threadId);
    expect(retained.projectId).toBeUndefined();
    expect(retained.modelSelection).toEqual(selection(models[1]));
    expect(retained.busy).toBe(true);
    expect(ungrouped.body.bot.projects).toEqual([{ id: projectId, name: "Site", emoji: "🖥️" }]);
    expect(ungrouped.body.bot.messages.some((message: any) => message.text === "Keep this project's conversation")).toBe(true);
    const next = (await api("POST", `/api/bots/${bot.id}/tasks`, { title: "Next task", projectId })).body.task;
    expect(next.modelSelection).toEqual(selection(models[0]));
    expect(next.cwd).toBeUndefined();
    expect((await api("PATCH", `/api/bots/${bot.id}/projects/${projectId}`, { modelSelection: null })).status).toBe(400);
    expect((await api("POST", `/api/bots/${bot.id}/interrupt`, { threadId: first.threadId })).status).toBe(200);
    await expect.poll(async () => (await getBot(bot.id)).busy).toBe(false);
    expect((await getBot(bot.id)).tasks.some((task: any) => task.threadId === originalThread)).toBe(true);
  });

  it("creates empty folders, saves and clears emoji, and persists their chosen order", async () => {
    const bot = (await api("POST", "/api/bots", { name: "Folder metadata" })).body.bot;
    const before = await getBot(bot.id);
    const plain = (await api("POST", `/api/bots/${bot.id}/projects`, { name: "Plain", emoji: null })).body.project;
    const emoji = (await api("POST", `/api/bots/${bot.id}/projects`, { name: "Emoji", emoji: "👩🏽‍💻" })).body.project;
    const flag = (await api("POST", `/api/bots/${bot.id}/projects`, { name: "Flag", emoji: "🇮🇳" })).body.project;
    expect(plain).not.toHaveProperty("emoji");
    expect(emoji.emoji).toBe("👩🏽‍💻");
    expect(flag.emoji).toBe("🇮🇳");
    let fresh = await getBot(bot.id);
    expect(fresh.tasks).toEqual(before.tasks);
    expect(fresh.threadId).toBe(before.threadId);
    expect(fresh.messages).toEqual(before.messages);
    expect(persistedBot(bot.id).projects).toEqual([plain, emoji, flag]);

    const order = [flag.id, plain.id, emoji.id];
    const reordered = await api("PATCH", `/api/bots/${bot.id}/projects/order`, { projectIds: order });
    expect(reordered.status).toBe(200);
    expect(reordered.body.projects).toEqual([flag, plain, emoji]);
    expect(reordered.body.bot.projects).toEqual(reordered.body.projects);
    fresh = await getBot(bot.id);
    expect(fresh.projects).toEqual([flag, plain, emoji]);
    expect(persistedBot(bot.id).projects).toEqual(fresh.projects);

    const changed = await api("PATCH", `/api/bots/${bot.id}/projects/${emoji.id}`, { emoji: "👍🏽" });
    expect(changed.status).toBe(200);
    expect(changed.body.project).toEqual({ ...emoji, emoji: "👍🏽" });
    expect((await getBot(bot.id)).projects[2].emoji).toBe("👍🏽");
    expect(persistedBot(bot.id).projects[2].emoji).toBe("👍🏽");
    const cleared = await api("PATCH", `/api/bots/${bot.id}/projects/${emoji.id}`, { emoji: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.project).toEqual({ id: emoji.id, name: emoji.name });
    fresh = await getBot(bot.id);
    expect(fresh.projects.map((project: any) => project.id)).toEqual(order);
    expect(fresh.projects[2]).not.toHaveProperty("emoji");
    expect(fresh.projects[0].emoji).toBe("🇮🇳");
    expect(persistedBot(bot.id).projects).toEqual(fresh.projects);
    expect(fresh.tasks).toEqual(before.tasks);
    expect(fresh.threadId).toBe(before.threadId);
  });

  it("rejects incomplete, duplicate, foreign and malformed reorder requests and invalid emoji", async () => {
    const owner = (await api("POST", "/api/bots", { name: "Order owner" })).body.bot;
    const sibling = (await api("POST", "/api/bots", { name: "Order sibling" })).body.bot;
    expect((await api("PATCH", `/api/bots/${owner.id}/projects/order`, { projectIds: [] })).body.projects).toEqual([]);
    const first = (await api("POST", `/api/bots/${owner.id}/projects`, { name: "First", emoji: "📁" })).body.project;
    const second = (await api("POST", `/api/bots/${owner.id}/projects`, { name: "Second", emoji: "⭐" })).body.project;
    const foreign = (await api("POST", `/api/bots/${sibling.id}/projects`, { name: "Foreign" })).body.project;
    for (const projectIds of [[], [first.id], [first.id, first.id], [first.id, foreign.id], [first.id, "missing"], [first.id, second.id, foreign.id], "wrong-type", [first.id, 2]]) {
      expect((await api("PATCH", `/api/bots/${owner.id}/projects/order`, { projectIds })).status).toBe(400);
    }
    for (const body of [null, [], {}, { projectIds: [first.id, second.id], name: "Unsupported" }]) {
      expect((await api("PATCH", `/api/bots/${owner.id}/projects/order`, body)).status).toBe(400);
    }
    expect((await api("PATCH", "/api/bots/missing-bot/projects/order", { projectIds: [] })).status).toBe(404);
    for (const emoji of ["", "folder", "📁📁", "📁\n", "1", "🏽", "🇮", "x".repeat(65), 1, {}]) {
      expect((await api("POST", `/api/bots/${owner.id}/projects`, { name: "Invalid", emoji })).status).toBe(400);
      expect((await api("PATCH", `/api/bots/${owner.id}/projects/${first.id}`, { name: "Should not change", emoji })).status).toBe(400);
    }
    expect((await api("PATCH", `/api/bots/${sibling.id}/projects/${first.id}`, { emoji: "❤️" })).status).toBe(404);
    expect((await getBot(owner.id)).projects).toEqual([first, second]);
    expect(persistedBot(owner.id).projects).toEqual([first, second]);
  });

  it("validates metadata and prevents project references crossing bot ownership", async () => {
    const owner = (await api("POST", "/api/bots", { name: "Owner" })).body.bot;
    const sibling = (await api("POST", "/api/bots", { name: "Sibling" })).body.bot;
    const project = (await api("POST", `/api/bots/${owner.id}/projects`, { name: "Private group" })).body.project;
    expect((await api("POST", `/api/bots/${owner.id}/projects`, { name: " " })).status).toBe(400);
    expect((await api("POST", `/api/bots/${owner.id}/projects`, { name: "x".repeat(81) })).status).toBe(400);
    expect((await api("POST", `/api/bots/${owner.id}/projects`, { name: "No folder", cwd: "/tmp" })).status).toBe(400);
    expect((await api("POST", `/api/bots/${owner.id}/projects`, { name: "No model defaults", modelSelection: selection(models[0]) })).status).toBe(400);
    expect((await api("PATCH", `/api/bots/${owner.id}/projects/${project.id}`, { modelSelection: selection(models[0]) })).status).toBe(400);
    expect((await api("PATCH", `/api/bots/${owner.id}/projects/${project.id}`, { modelSelection: selection("not-in-catalog"), requireAvailableModel: true })).status).toBe(400);
    expect((await api("POST", `/api/bots/${sibling.id}/tasks`, { projectId: project.id })).status).toBe(400);
    expect((await api("PATCH", `/api/bots/${sibling.id}/tasks/${sibling.threadId}`, { projectId: project.id })).status).toBe(400);
    expect((await api("DELETE", `/api/bots/${sibling.id}/projects/${project.id}`)).status).toBe(404);
    expect((await api("PATCH", `/api/bots/${sibling.id}/projects/${project.id}`, { name: "Wrong owner" })).status).toBe(404);
    expect((await getBot(owner.id)).projects).toEqual([project]);
  });

  // M-20261216-012: a folder edit can carry a project sub-object; a plain
  // folder never grows one, and everything still travels on the bot record.
  it("stores a project sub-object on a folder edit and clears it back to a plain label", async () => {
    const bot = (await api("POST", "/api/bots", { name: "Project record" })).body.bot;
    const plain = (await api("POST", `/api/bots/${bot.id}/projects`, { name: "Plain" })).body.project;
    expect(plain).not.toHaveProperty("project");
    const edited = await api("PATCH", `/api/bots/${bot.id}/projects/${plain.id}`, { project: { description: "  Site work  ", place: { where: "this_computer" } } });
    expect(edited.status).toBe(200);
    expect(edited.body.project).toEqual({ id: plain.id, name: "Plain", project: { description: "Site work", place: { where: "this_computer" }, updatedAt: expect.any(Number) } });
    expect(persistedBot(bot.id).projects[0].project.description).toBe("Site work");
    expect((await api("POST", `/api/bots/${bot.id}/tasks`, { title: "In the project", projectId: plain.id })).status).toBe(201);
    expect((await getBot(bot.id)).tasks.some((task: any) => task.projectId === plain.id)).toBe(true);
    const cleared = await api("PATCH", `/api/bots/${bot.id}/projects/${plain.id}`, { project: { description: null, place: null } });
    expect(cleared.status).toBe(200);
    expect(cleared.body.project).not.toHaveProperty("project");
    expect((await getBot(bot.id)).projects[0]).not.toHaveProperty("project");
    expect(persistedBot(bot.id).projects[0]).not.toHaveProperty("project");
  });

  it("rejects an invalid place, an unreachable folder, a project at create, and on a conversation's folders", async () => {
    const bot = (await api("POST", "/api/bots", { name: "Project validation" })).body.bot;
    const folder = (await api("POST", `/api/bots/${bot.id}/projects`, { name: "Nimbus" })).body.project;
    for (const body of [
      { project: { place: { where: "moon" } } },
      { project: { place: { where: "this_computer", folder: "/definitely/not/a/folder" } } },
      { project: { description: "x".repeat(301) } },
      { project: { files: 3 } },
      { project: "cloud" },
      { name: "Renamed", project: { place: { where: "bogus" } } },
    ]) {
      expect((await api("PATCH", `/api/bots/${bot.id}/projects/${folder.id}`, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await api("POST", `/api/bots/${bot.id}/projects`, { name: "No project at create", project: { description: "x" } })).status).toBe(400);
    expect((await getBot(bot.id)).projects[0]).not.toHaveProperty("project");
  });

  // M-20261216-012, plan lot P2: New project keeps a project made with Auto,
  // its instructions and files live in projects/<id>/ and their summary
  // rides the folder record; deleting the project takes them with it.
  it("keeps a project's instructions and files, summarised on the folder, and removes them with it", async () => {
    const bot = (await api("POST", "/api/bots", { name: "Project content" })).body.bot;
    const folder = (await api("POST", `/api/bots/${bot.id}/projects`, { name: "Nimbus", emoji: "🌀" })).body.project;
    const auto = await api("PATCH", `/api/bots/${bot.id}/projects/${folder.id}`, { project: { place: { where: "auto" } } });
    expect(auto.status).toBe(200);
    expect(auto.body.project.project).toMatchObject({ place: { where: "auto" } });

    const saved = await api("PUT", `/api/bots/${bot.id}/projects/${folder.id}/instructions`, { text: "# Nimbus\n- Answer in French." });
    expect(saved.status).toBe(200);
    expect(saved.body.instructions).toMatchObject({ bytes: 28, lines: 2, over: false });
    expect(saved.body.project.project.instructions).toEqual({ bytes: 28, updatedAt: expect.any(Number) });
    expect((await api("PUT", `/api/bots/${bot.id}/projects/${folder.id}/instructions`, { text: "x".repeat(12_001) })).status).toBe(413);
    expect((await api("PUT", `/api/bots/${bot.id}/projects/${folder.id}/instructions`, { text: 3 })).status).toBe(400);

    const upload = await fetch(`${fixture.info.url}/api/bots/${bot.id}/projects/${folder.id}/files?name=brief.md`, { method: "POST", headers: { origin: fixture.info.url, "content-type": "application/octet-stream" }, body: "Nimbus brief" });
    expect(upload.status).toBe(201);
    expect(((await upload.json()) as any).project.project.files).toBe(1);
    expect((await getBot(bot.id)).projects[0].project).toMatchObject({ files: 1, instructions: { bytes: 28 } });
    const content = await api("GET", `/api/bots/${bot.id}/projects/${folder.id}/content`);
    expect(content.body.files.map((file: any) => [file.name, file.path])).toEqual([["brief.md", `projects/${folder.id}/files/brief.md`]]);
    expect((await api("POST", `/api/bots/${bot.id}/projects/${folder.id}/files?name=..%2Fescape`)).status).toBe(400);
    const removed = await api("DELETE", `/api/bots/${bot.id}/projects/${folder.id}/files?name=brief.md`);
    expect(removed.status).toBe(200);
    expect(removed.body.project.project).not.toHaveProperty("files");

    const projectDir = join(fixture.info.dataDir, "workspaces", bot.id, "projects", folder.id);
    expect(existsSync(join(projectDir, "INSTRUCTIONS.md"))).toBe(true);
    expect((await api("DELETE", `/api/bots/${bot.id}/projects/${folder.id}`)).status).toBe(200);
    expect(existsSync(projectDir)).toBe(false);
    expect((await api("GET", `/api/bots/${bot.id}/projects/${folder.id}/content`)).status).toBe(404);
  });
});
