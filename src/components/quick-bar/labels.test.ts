import { expect, it } from "vitest";
import en from "../../locales/en.json";
import fr from "../../locales/fr.json";
import pt from "../../locales/pt-br.json";

it("translates the bar and its hints in every maintained catalog and names the app on quit", () => {
  const keys = [...Object.keys(en).filter(key => key.startsWith("quickBar.")),
    "common.close", "floatingBots.menu.switch", "desktopViewer.keyTab", "desktopViewer.keyEscape"];
  for (const catalog of [en, fr, pt]) {
    for (const key of keys) expect(catalog).toHaveProperty([key]);
    expect(catalog).toHaveProperty(["quickBar.quit"], expect.stringContaining("{app}"));
  }
});
