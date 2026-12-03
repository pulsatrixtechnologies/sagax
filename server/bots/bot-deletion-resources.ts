import { dataEngine } from "../data/deps.ts";
import { forgetDataScopes } from "../data/scope.ts";
import type { DataSheetRegistry } from "../data/sheet.ts";

interface BotResources {
  forgetTemporaryBrowser(id: string): Promise<void>;
  dataSheets: Pick<DataSheetRegistry, "delete">;
}

/** The same bot-owned resources go after a normal deletion or a restart. */
export async function finishBotResourceDeletion(host: BotResources, botId: string): Promise<boolean> {
  await host.forgetTemporaryBrowser(botId);
  host.dataSheets.delete(botId);
  forgetDataScopes(botId);
  try {
    // Removing files and closing already-open handles does not load the engine.
    await dataEngine.deleteBot(botId);
    return true;
  } catch (error) {
    console.warn(`data: could not delete ${botId}'s database; the bot deletion will be retried`, error);
    return false;
  }
}
