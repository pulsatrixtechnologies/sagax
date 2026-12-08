// The message bar on a shared bot (review of #6748, issue #6747): the mode
// menu there saves this person's choice, not the owner's. The composer must
// derive the personal-settings flag the same way the bot's card does
// (viewerLocalBotSettings), show the bot with the person's override applied,
// and hand both to every model picker it mounts.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (name: string) => readFileSync(join(import.meta.dirname, name), "utf8");

describe("the message bar keeps a shared bot's model and mode personal", () => {
  it("ComposerShell derives the viewer's own settings and shows them", () => {
    const shell = read("ComposerShell.tsx");
    expect(shell).toMatch(/viewerLocalBotSettings\(config, bot\)/);
    expect(shell).toMatch(/useViewerBotOverride\(bot\?\.id \?\? "", viewerLocal\)/);
    expect(shell).toMatch(/botWithViewerSettings\(bot, viewerOverride\)/);
  });

  it("every model picker of the bar receives the shown bot and the flag", () => {
    const shell = read("ComposerShell.tsx");
    const bar = read("ComposerActionBar.tsx");
    // the bar's chip and the + menu's Model row both mount on the shown bot
    expect(shell).toContain("<ModelPicker inComposer key={`lead-${bot.threadId}`} bot={pickerBot}");
    expect(shell.match(/<ComposerFoldedModelRow bot=\{pickerBot\}/g)?.length).toBeGreaterThan(0);
    expect(shell).toMatch(/<ComposerActionBar\s+bot=\{pickerBot\}\s+viewerLocal=\{viewerLocal\}/);
    expect(bar).toMatch(/<ModelPicker inComposer key=\{bot\.threadId\} bot=\{bot\} threadId=\{threadId\}\s+viewerLocal=\{viewerLocal\}/);
  });
});