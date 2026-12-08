import { lazyScreen } from "./lazy-screen";

// The routine editor lives in the Routines page's module, which only the
// Routines, Webhooks and Team map views reach: a bot panel, a group panel,
// the New bot dialog or the remote desktop panel that opens one must not
// import it statically, or the launch would parse the whole Routines page
// before its first paint. Each loads it as its own chunk when it opens it.
export const RoutineEditor = lazyScreen("RoutineEditor", async () => (await import("./RoutinesPage")).RoutineEditor);

// A routine's page in the side panel (its own header, its Runs tab and the
// bar under them) is part of the same module. Same reason as the editor.
export const RoutinePanelPage = lazyScreen("RoutinePanelPage", async () => (await import("./bot-settings/RoutinePanelPage")).RoutinePanelPage);