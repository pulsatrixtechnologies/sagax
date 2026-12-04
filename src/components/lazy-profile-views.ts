// The profile view slots and the screen registry share these loaders.
import { lazyScreen } from "./lazy-screen";

export const AchievementsScreen = lazyScreen("AchievementsScreen", async () => (await import("./achievements/AchievementsScreen")).AchievementsScreen);
export const RemoteSessionsAdminPage = lazyScreen("RemoteSessionsAdminPage", async () => (await import("./remote-session/RemoteSessionsAdminPage")).RemoteSessionsAdminPage);
export const RoutinesPage = lazyScreen("RoutinesPage", async () => (await import("./RoutinesPage")).RoutinesPage);
export const TeamMapPage = lazyScreen("TeamMapPage", async () => (await import("./TeamMapPage")).TeamMapPage);
