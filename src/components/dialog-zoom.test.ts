import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// CSS zoom scales viewport units again. Check both the frame and any
// nested scrolling body, including variants that share the same frame.
it.each([
  "ViewerDialog.tsx", "SettingsModal.tsx", "SettingsPrimitives.tsx", "bot-profile/BotPageModal.tsx",
  "KeyboardShortcutsModal.tsx", "NewBotDialog.tsx", "TeamSettingsDialog.tsx", "AgentImport.tsx",
  "DotsProfileCard.tsx", "BotZipImport.tsx", "category-modal.ts", "PageShare.tsx", "RoutineCalendarPage.tsx",
])("%s accounts for page zoom when sizing dialogs", (component) => {
  const source = readFileSync(new URL(`./${component}`, import.meta.url), "utf8");
  const dialog = component === "SettingsPrimitives.tsx" ? source.slice(source.indexOf("export const SETTINGS_WINDOW =")) : source;
  const sizes = dialog.match(/(?:h|w)-\[[^\]]+\]/g) ?? [];
  expect(sizes.some(size => size.includes("--dialog-") || size.includes("--page-zoom"))).toBe(true);
  expect(sizes.filter(size => /\d+d?v[hw](?!\/var\(--page-zoom)/.test(size))).toEqual([]);
});

it("lets the zoomed Inbox tabs wrap before they reach the filter and Close buttons", () => {
  const sheet = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  expect(sheet).toMatch(/\[data-anchored-popover\].*role="region".*\{\s*max-width: calc\(var\(--dialog-width\)/);
  expect(sheet).toMatch(/\[data-inbox-tray-head\] \[role="tablist"\]\s*\{\s*flex-wrap: wrap;/);
});

// What is placed by hand from window measures reads the page zoom, one way
// for all (AnchoredMenu and the others are measured in zoom-placement).
it.each([
  "AnchoredMenu.tsx", "LinkHoverCard.tsx", "ModeMenu.tsx", "ModeMenuLevel.tsx", "SidebarPopoverMenu.tsx", "menu-look.tsx",
  "ModelPicker.tsx-parts/modelPickerActions.ts", "ModelPicker.tsx-parts/ModelPickerMenu.tsx",
])("%s converts window measures before it places anything", (component) => {
  const source = readFileSync(new URL(`./${component}`, import.meta.url), "utf8");
  expect(source).toMatch(/pageZoom\(\w+\)/);
});
