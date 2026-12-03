// #4151 / M-20261130-140: the bot panel's head is a 64px mascot drawn as large
// as its box, 8px under the top bar, name and title stacked (the name wraps),
// then the Activity / Library switch under the name. The whole head is
// centred by default, or on the left edge when the person chose it in
// Settings > Appearance > Sidebar (src/lib/bot-panel-head-align.ts,
// D-20261203-018); BotSettingsDialog.name-line.dom.test.ts draws both.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { BOT_PANEL_AVATAR_SIZE } from "./BotSettingsDialog";

const here = dirname(fileURLToPath(import.meta.url));
const panelSource = readFileSync(join(here, "BotSettingsDialog.tsx"), "utf8");
const cardSource = readFileSync(join(here, "BotProfileAvatarCard.tsx"), "utf8");
const headingSource = readFileSync(join(here, "bot-settings", "BotNameTitleStack.tsx"), "utf8");

describe("bot panel head at the reference's measures (#4151)", () => {
  it("draws a 64px mascot that fills its box", () => {
    expect(BOT_PANEL_AVATAR_SIZE).toBe(64);
    expect(panelSource).toMatch(/size=\{BOT_PANEL_AVATAR_SIZE\}\s+fillBox/);
    expect(cardSource).toMatch(/fillBox=\{fillBox\}/);
  });

  it("overlaps the mascot on the colour banner's lower edge (M-20261130-140)", () => {
    // the panel's 64px mascot keeps its 12px of jump room, whichever side it sits on
    expect(cardSource).toMatch(/align === "left" \? "justify-start" : "justify-center", size >= 80 \? "pt-5" : "pt-3"/);
    expect(BOT_PANEL_AVATAR_SIZE).toBeLessThan(80);
    expect(panelSource).toMatch(/data-bot-panel-banner-block=""/);
    expect(panelSource).toMatch(/heightClass="h-\[96px\]"/);
    expect(panelSource).toMatch(/data-bot-panel-head="" data-bot-panel-head-align=\{headAlign\} className=\{cn\("-mt-8 flex/);
  });

  it("puts the stacked name under the mascot and the switch under the name (#5985)", () => {
    expect(panelSource).toMatch(/<BotNameTitleStack\s+className="mt-\[9px\]"/);
    expect(panelSource).not.toMatch(/<BotNameTitleStack\s+oneLine/);
    expect(headingSource).toMatch(/"mt-5 flex w-full min-w-0 max-w-full flex-col"/);
    expect(panelSource).toMatch(/data-bot-panel-tabs="" className=\{cn\("flex px-3 pb-2\.5 pt-4 max-lg:px-2"/);
  });

  it("aligns the mascot, the name stack and the switch together: centred unless the person chose Left (D-20261203-018)", () => {
    // one choice, read once, handed to each part of the head
    expect(panelSource).toMatch(/const headAlign = useBotPanelHeadAlign\(\);/);
    expect(panelSource).toMatch(/className=\{cn\("-mt-8 flex shrink-0 flex-col px-3 max-lg:px-2", headAlign === "left" \? "items-start" : "items-center"\)\}/);
    expect(panelSource).toMatch(/fillBox\s+align=\{headAlign\}/);
    expect(panelSource).toMatch(/<BotNameTitleStack\s+className="mt-\[9px\]"\s+align=\{headAlign\}/);
    expect(panelSource).toMatch(/pt-4 max-lg:px-2", headAlign === "left" \? "justify-start" : "justify-center", showCompact && "invisible"\)/);
    // each part is centred when nothing asks for the left edge
    expect(cardSource).toMatch(/align = "center",/);
    expect(headingSource).toMatch(/align = "center",/);
    expect(headingSource).toMatch(/align === "left" \? "items-start text-left" : "items-center text-center"/);
    expect(headingSource).toMatch(/align === "left" \? "justify-start" : "justify-center"/);
  });
});
