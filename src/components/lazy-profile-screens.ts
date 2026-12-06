// The lazy screens My profile's view slots open, apart from lazy-screens.tsx so
// profile-view-slots.tsx reads them without importing the app's whole screen
// list, which loads MyProfileHost and so the slots again (#6203).
import { lazyScreen } from "./lazy-screen";

export const AchievementsScreen = lazyScreen("AchievementsScreen", async () => (await import("./achievements/AchievementsScreen")).AchievementsScreen);
export const RemoteSessionsAdminPage = lazyScreen("RemoteSessionsAdminPage", async () => (await import("./remote-session/RemoteSessionsAdminPage")).RemoteSessionsAdminPage);
export const RoutinesPage = lazyScreen("RoutinesPage", async () => (await import("./RoutinesPage")).RoutinesPage);
export const TeamMapPage = lazyScreen("TeamMapPage", async () => (await import("./TeamMapPage")).TeamMapPage);
