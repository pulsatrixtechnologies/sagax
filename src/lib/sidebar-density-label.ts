// The name a person reads for each sidebar density: one wording for
// Settings > Appearance and for the account menu's Sidebar view (#7338).
import { t } from "./i18n";
import type { SidebarDensity } from "./sidebar-preferences";

export function sidebarDensityLabel(density: SidebarDensity): string {
  switch (density) {
    case "icons": return t("sidebar.density.iconsOnly");
    case "tight": return t("sidebar.density.tight");
    case "compact": return t("sidebar.density.compact");
    default: return t("sidebar.density.comfortable");
  }
}
