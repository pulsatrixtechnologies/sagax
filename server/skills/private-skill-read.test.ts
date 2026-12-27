import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { PersonCapabilities } from "../people/person-connections.ts";
import { createInternalMemoryRoutes, type InternalMemoryDeps } from "../routes/internal-memory.ts";
import type { InternalRouteContext } from "../routes/internal-route.ts";
import { readWorkspaceText } from "../workspace/workspace-files.ts";
import { PersonalSkills } from "./personal-skills.ts";
import { installLibrarySkill, setLibrarySkillReviewState, updateLibrarySkill } from "./skill-library.ts";

const guide = (version: string) => `---\nname: packing\ndescription: Check parcels\n---\nÉtiquette ${version}. Use the computer to print.\n`;
const path = "capability-skills/me/skills/packing/";
const mount = "/workspace/sagax-capability-skills/me/skills/packing/";

function fixture() {
  const data = mkdtempSync(join(tmpdir(), "private-guide-"));
  onTestFinished(() => rmSync(data, { recursive: true, force: true }));
  const skills = new PersonalSkills(data, new PersonCapabilities(data, () => ({ kind: "key", key: Buffer.alloc(32, 17) })));
  const root = skills.root("ada");
  expect(installLibrarySkill({ root, name: "packing", instructions: guide("A"), source: "local-import", reviewState: "approved",
    files: [{ path: "notes.md", content: "Check weight." }] })).toMatchObject({ name: "packing" });
  skills.reference("ada", null, "packing");
  let person = "ada";
  let shadowed = false;
  const folders = vi.fn(() => []);
  const route = createInternalMemoryRoutes({
    confinedWrites: { carries: () => undefined, waits: () => false, ask: () => { throw new Error("an ordinary turn asks nothing"); } },
    bot: () => ({ id: "demo" }), isPerspicax: () => true, turnSpeaker: () => person,
    skillsLibraryEnabled: () => true, personalSkillsRoot: (id: string) => skills.root(id),
    personalSkillInputs: (_bot: unknown, id: string) => skills.list(id).map(skill => ({ ...skill, shadowed })),
    turnPluginFolders: folders, readWorkspaceText, markWorkspaceUse: () => {},
    // workspace_read asks whose conversation it is (projects/, M-20261216-012)
    taskByThread: () => undefined, botOwner: () => "ada",
  } as unknown as InternalMemoryDeps);
  async function read(file = path + "SKILL.md") {
    const url = new URL("http://local/api/internal/workspace/read");
    url.searchParams.set("path", file);
    let result: unknown;
    await route({ path: url.pathname, method: "GET", url, capability: { botId: "demo", threadId: "chat" },
      json: (_res: unknown, status: number, body: unknown) => { result = { status, body }; },
    } as unknown as InternalRouteContext);
    return result;
  }
  return { read, folders, root, skills, switchPerson: () => { person = "bea"; }, shadow: () => { shadowed = true; } };
}

it("reads the current server package without consulting the disconnected computer", async () => {
  const { read, folders, root } = fixture();
  expect(await read()).toMatchObject({ body: { text: guide("A") } });
  expect(await read(path + "notes.md")).toMatchObject({ body: { text: "Check weight." } });
  expect(updateLibrarySkill("packing", { text: guide("B"), warnings: [] }, root)).toHaveProperty("skill");
  expect(await read(mount + "SKILL.md")).toMatchObject({ body: { text: guide("B") } });
  expect(folders).not.toHaveBeenCalled();
});

it.each(["disabled", "revoked", "other person", "shadowed", "changed package", "unlisted file"])("returns a missing file for %s", async (reason) => {
  const f = fixture();
  if (reason === "disabled") setLibrarySkillReviewState("packing", "disabled", f.root);
  if (reason === "revoked") f.skills.reference("ada", "packing", null);
  if (reason === "other person") f.switchPerson();
  if (reason === "shadowed") f.shadow();
  if (reason === "changed package") writeFileSync(join(f.root, "skills/packing/notes.md"), "changed");
  if (reason === "unlisted file") writeFileSync(join(f.root, "skills/packing/extra.md"), "extra");
  for (const alias of [path, mount, "./" + path]) {
    expect(await f.read(alias + (reason === "unlisted file" ? "extra.md" : "SKILL.md"))).toMatchObject({ status: 200, body: { exists: false, text: "" } });
  }
});
