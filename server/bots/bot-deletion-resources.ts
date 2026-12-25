import { removeProjectFolders } from "../computer/project-folder.ts";
import { DATA_DIR } from "../config.ts";
import { dataEngine } from "../data/deps.ts";
import { forgetDataScopes } from "../data/scope.ts";
import type { DataSheetRegistry } from "../data/sheet.ts";

interface BotResources {
  forgetTemporaryBrowser(id: string, pendingSession?: string): Promise<boolean | void>;
  dataSheets: Pick<DataSheetRegistry, "delete">;
}

/** The same bot-owned resources go after a normal deletion or a restart. */
export async function finishBotResourceDeletion(host: BotResources, botId: string, temporaryBrowser?: string): Promise<boolean | Error> {
  const browser = temporaryBrowser === undefined
    ? await host.forgetTemporaryBrowser(botId)
    : await host.forgetTemporaryBrowser(botId, temporaryBrowser);
  host.dataSheets.delete(botId);
  forgetDataScopes(botId);
  removeProjectFolders(DATA_DIR, botId);
  try {
    // Removing files and closing already-open handles does not load the engine.
    await dataEngine.deleteBot(botId);
    return browser === false ? new Error("the temporary browser could not be erased") : true;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}
