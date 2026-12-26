// What must not outlive its owner or leave its conversation (#9624): the saved
// project copies at account erasure and bot removal, and a confidential one.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { finishBotResourceDeletion } from "../bots/bot-deletion-resources.ts";
import { DATA_DIR } from "../config.ts";
import { createErasePersonDataNow } from "../index-leaves/erasePersonDataNow.ts";
import { runWithProjectFolder } from "../routes/internal-environments-project-folder.ts";
import { PROJECT_FOLDERS_DIR, projectFolderDir } from "./project-folder.ts";

const saved = (person: string, botId: string, suffix = "") => {
  const dir = `${projectFolderDir(DATA_DIR, person, botId)}${suffix}`;
  mkdirSync(join(dir, "blobs"), { recursive: true });
  writeFileSync(join(dir, "state.json"), "{}");
  return dir;
};

/** A server where the erased person owns no bot and no thread. */
function host() {
  const quiet: any = new Proxy(function () {}, { get: (_, key) => key === "then" ? undefined : quiet, apply: () => undefined });
  const over = (known: Record<string, unknown>): any => new Proxy(known, { get: (target, key) => (key as string) in target ? target[key as string] : quiet });
  const stores = over({ dataDir: DATA_DIR, templateLinks: { list: () => [] } });
  return over({ DATA_DIR, store: { bots: [], tasks: () => [] }, sessions: { list: () => [] }, principals: { byId: () => undefined, erase: () => {}, eraseMergedInto: () => {} }, userSandbox: undefined, personStores: () => stores, personalBrowserProfileIds: () => [], personToolServers: () => [] });
}

describe("saved project folder copies", () => {
  it("are erased with the person's account, on every bot, their set-aside ones too", async () => {
    const theirs = [saved("p-ada", "shared-bot"), saved("p-ada", "shared-bot", "-1700000000000"), saved("p-ada", "other-bot")];
    const kept = saved("p-grace", "shared-bot");
    await createErasePersonDataNow(host)("P-Ada ");
    expect(theirs.filter((dir) => existsSync(dir))).toEqual([]);
    expect(existsSync(kept)).toBe(true);
  });

  it("go with their bot", async () => {
    saved("ada@acme.test", "gone-bot");
    await finishBotResourceDeletion({ forgetTemporaryBrowser: async () => true, dataSheets: new Set() } as never, "gone-bot");
    expect(existsSync(join(DATA_DIR, PROJECT_FOLDERS_DIR, "gone-bot"))).toBe(false);
  });

  it("are never made or followed from a confidential conversation", async () => {
    saved("ada@acme.test", "quiet-bot");
    const deps = { isConfidentialThread: () => true, isPerspicax: () => false, dataDir: () => DATA_DIR } as never;
    const call = (action: string) => runWithProjectFolder(deps, { botId: "quiet-bot", threadId: "t", generation: "g" } as never, {
      principal: "ada@acme.test", operation: { computer_id: "c", action, folder_id: "f" },
      request: async () => { throw new Error("a computer was read"); }, active: () => true, beforeWrite: async () => {}, run: async () => "ran",
    });
    await expect(call("project_folder")).rejects.toMatchObject({ status: 403 });
    await expect(call("list_files")).resolves.toBe("ran");
  });
});
