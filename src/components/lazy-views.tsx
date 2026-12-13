import { lazyScreen } from "./lazy-screen";

// Both the main column and split panes must use the same deferred room.
export const GroupView = lazyScreen("GroupView", async () => (await import("./GroupView")).GroupView);
export const NoEngines = lazyScreen("NoEngines", async () => (await import("./NoEngines")).NoEngines);
