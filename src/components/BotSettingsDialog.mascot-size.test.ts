// #4151 / M-20261130-140: the bot panel's head is a 64px mascot drawn as large
// as its box, 8px under the top bar, name and title stacked (the name wraps),
// then the Activity / Library switch under the name.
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
    expect(cardSource).toMatch(/size >= 80 \? "justify-center pt-5" : "justify-start pt-3"/);
    expect(BOT_PANEL_AVATAR_SIZE).toBeLessThan(80);
    expect(panelSource).toMatch(/data-bot-panel-banner-block=""/);
    expect(panelSource).toMatch(/heightClass="h-\[96px\]"/);
    expect(panelSource).toMatch(/data-bot-panel-head="" className="-mt-8 flex/);
  });

  it("puts the stacked name under the mascot and the switch under the name, left-aligned (#5985)", () => {
    expect(panelSource).toMatch(/<BotNameTitleStack\s+className="mt-\[9px\]"/);
    expect(panelSource).not.toMatch(/<BotNameTitleStack\s+oneLine/);
    expect(panelSource).toMatch(/data-bot-panel-head="" className="-mt-8 flex shrink-0 flex-col items-start/);
    expect(headingSource).toMatch(/mt-5 flex w-full min-w-0 max-w-full flex-col items-start text-left/);
    expect(panelSource).toMatch(/data-bot-panel-tabs="" className=\{cn\("flex justify-start px-3 pb-2\.5 pt-4/);
  });
});
