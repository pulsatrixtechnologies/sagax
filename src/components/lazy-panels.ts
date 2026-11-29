// Two panels the bot page embeds, deferred in a module of their own: the bot
// page may not import the screens barrel (lazy-screens), because that barrel
// defers PersonaEditorModal, which renders the bot page. Each stays its own
// chunk, fetched when the page opens it; the barrel re-exports these, so the
// rest of the app reads them from lazy-screens as before.
import { lazyScreen } from "./lazy-screen";

export const MemoryManagerPanel = lazyScreen("MemoryManagerPanel", async () => (await import("./memory-manager/MemoryManagerPanel")).MemoryManagerPanel);
export const PluginsPanel = lazyScreen("PluginsPanel", async () => (await import("./PluginsPanel")).PluginsPanel);
