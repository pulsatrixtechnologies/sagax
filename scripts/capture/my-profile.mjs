#!/usr/bin/env node
/**
 * Headless screenshots of My profile's galleries (src/gallery/my-profile-*.html), to be placed beside the approved
 * mock-up's captures (version 12): every shot at 1280, 700 and 390 px wide, in a dark (pulsatrix) and a light
 * (daylight) skin, in English and French. Each gallery lists its shots below; a page lot adds its own gallery there.
 * Every shot is also checked: no horizontal scroll of the page, and an open menu stays inside the window (8px from
 * its edges) and inside the frame's column; the findings go to checks.json beside the images, and the script exits
 * non-zero when one fails. Headless Chrome only (Playwright, channel chrome): no window opens.
 * A shot's `click` presses one or more controls as a person would; `wait` is what it must show (a shot
 * that never shows it is a finding); `height` is the window's height for that one shot; `full` fits the window to the frame content.
 * A menu's `visibleFields` must be inside its visible area before any scrolling.
 * Usage: node scripts/capture/my-profile.mjs [--out DIR] [--port N] [--prefix after] [--gallery blocks] [--shot NAME[,NAME…]]
 *   (SAGAX_VERIFY_BROWSER_CHROME=<chromium> to use an installed browser instead of Chrome)
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const outDir = resolve(arg("--out") ?? join(root, "docs", "screenshots", "my-profile"));
const port = Number(arg("--port") ?? 5294);
const prefix = arg("--prefix") ?? "after";
const only = arg("--gallery");
const onlyShots = arg("--shot")?.split(",");
const skins = [{ id: "pulsatrix", label: "dark" }, { id: "daylight", label: "light" }];
const langs = ["en", "fr"];
const viewports = [{ width: 1280, height: 900 }, { width: 700, height: 900 }, { width: 390, height: 844 }];

/** Each gallery: its page, what it is ready on, and its shots (a query, and a menu that must be open). */
const GALLERIES = {
  blocks: {
    page: "my-profile-blocks.html",
    ready: "[data-profile-frame]",
    shots: [
      { name: "blocks", query: "view=blocks" },
      { name: "blocks-menu-toolbar", query: "view=blocks&menu=toolbar", menu: "[data-gallery-menu] > [role=menu]" },
      { name: "blocks-menu-row", query: "view=blocks", click: "[data-gallery-row-more]", menu: "[data-anchored-menu]" },
      { name: "blocks-menu-primary", query: "view=blocks&menu=primary", menu: "[data-gallery-new] > [role=menu]" },
      { name: "blocks-empty", query: "view=empty" },
      { name: "blocks-banner", query: "view=banner" },
    ],
  },
  achievements: {
    page: "achievements-screen.html",
    ready: "[data-achievements-header][data-page-look=profile]",
    shots: [
      { name: "journal-summary", query: "profile=1", wait: "[data-achievement-summary]", full: true },
      { name: "journal-column", query: "profile=1", click: "[data-achievement-rail-toggle]", wait: "[data-achievement-rail]:not([hidden])", full: true },
      { name: "journal-subcategory", query: "profile=1", click: ["[data-achievement-rail-toggle]", "[data-achievement-category='productivity']", "[data-achievement-group='productivity.routines']"], wait: "[data-achievement='on-schedule']", full: true },
      { name: "journal-tiers", query: "profile=1", click: ["[data-achievement-rail-toggle]", "[data-achievement-category='tiers']"], wait: "[data-achievement='platinum']", full: true },
      { name: "journal-progress", query: "profile=1", click: ["[data-achievement-rail-toggle]", "[data-achievement-category='productivity']", "[data-achievement-group='productivity.messages']"], wait: "[data-achievement='command-collector'] [role=progressbar]", full: true },
      { name: "journal-criteria", query: "profile=1", click: ["[data-achievement-rail-toggle]", "[data-achievement-category='mastery']", "[data-achievement-group='mastery.summit']"], wait: "[data-achievement='sagax-master'] [data-achievement-criteria]", full: true },
      { name: "journal-window-unlocked", query: "profile=1&achievement=right-hand", wait: "[data-achievement-detail='right-hand']" },
      { name: "journal-window-locked", query: "profile=1&category=productivity&achievement=command-collector", wait: "[data-achievement-detail='command-collector']" },
      { name: "journal-window-secret", query: "profile=1&category=secrets&achievement=konami", wait: "[data-achievement-detail='secret-achievement']" },
      { name: "achievements-unavailable", query: "profile=1&state=unavailable", wait: "[data-achievements-unavailable]" },
      { name: "achievements-edit-profile", query: "profile=1", click: "[data-achievements-settings-open]", wait: "[data-achievements-settings-page]" },
    ],
  },
  // Routines, the List and the Run logs (#6181): the real page on the real reducer, in the profile's frame
  routines: {
    page: "my-profile-routines.html",
    ready: "[data-page-header]",
    height: 1500,
    shots: [
      { name: "routines", query: "view=routines&away=1" },
      { name: "routines-menu-toolbar", query: "view=routines&menu=more&org=1&wake=1&limit=1", menu: "[data-automations-menu] > [role=menu]" },
      { name: "routines-menu-row", query: "view=routines", click: "[data-routine-row-more]", menu: "[data-anchored-menu]" },
      { name: "routines-menu-new", query: "view=routines&menu=new", menu: "[data-routines-new] > [role=menu]" },
      { name: "routines-group-bot", query: "view=routines&group=bot" },
      { name: "routines-group-folder", query: "view=routines&group=folder" },
      { name: "routines-empty", query: "view=routines&empty=1" },
      { name: "routines-logs", query: "view=routines-logs&run=x-backup", wait: "[data-run-log-detail]" },
      // a long report opened in place: whole, down to the table that ends it (the record keeps 2,000 characters)
      { name: "routines-logs-report", query: "view=routines-logs&run=x-brief", wait: "[data-run-log-detail] [data-run-result] table", height: 2400 },
      { name: "routines-logs-menu-toolbar", query: "view=routines-logs&menu=more&org=1", menu: "[data-logs-menu] > [role=menu]" },
      { name: "routines-logs-empty", query: "view=routines-logs&empty=1" },
    ],
  },
  "team-map": {
    page: "team-map.html",
    ready: "[data-profile-frame][data-profile-view=team-map]",
    shots: [
      { name: "team-map", query: "profile=1", wait: "[data-bot-id=nimbus]" },
      { name: "team-map-menu-add", query: "profile=1", click: "[data-team-map-add] summary", menu: "[data-team-map-add] > [role=menu]" },
      { name: "team-map-menu-toolbar", query: "profile=1", click: "[data-team-map-menu] summary", menu: "[data-team-map-menu] > [role=menu]" },
      { name: "team-map-bot", query: "profile=1", click: "[data-bot-id=ada]", wait: "[data-team-map-popover]" },
    ],
  },
  "browse-bots": {
    page: "my-profile-browse-bots.html",
    ready: "[data-bot-catalog-home]",
    shots: [
      { name: "browse-bots-off", query: "", wait: '[data-catalog-section="organization"] [data-catalog-row]' },
      { name: "browse-bots", query: "profile", wait: '[data-catalog-section="organization"] [data-catalog-card]' },
      { name: "browse-bots-import", query: "profile", click: "[data-catalog-import] > summary", menu: "[data-catalog-import] > [role=menu]" },
      { name: "browse-bots-filters", query: "profile", click: "[data-catalog-filters-menu] > summary", menu: "[data-catalog-filters-menu] > [role=menu]", visibleFields: ["[data-catalog-category]", "[data-catalog-app-filter]", "[data-catalog-show-archived]"] },
      { name: "browse-bots-card-menu", query: "profile", click: "[data-catalog-card-more]", menu: "[data-anchored-menu]" },
      { name: "browse-bots-detail", query: "profile", click: '[data-catalog-card="bot:nimbus"] button', wait: "[data-catalog-tabpanel]" },
    ],
  },
  calendar: {
    page: "my-profile-routines.html",
    ready: '[data-routines-body="calendar"]',
    now: "2026-12-02T17:30:00Z",
    shots: [
      { name: "routines-calendar", query: "view=routines-calendar&limit=1", wait: "[data-calendar-upcoming]" },
      { name: "routines-calendar-menu", query: "view=routines-calendar&menu=more&org=1&wake=1&limit=1", menu: "[data-automations-menu] > [role=menu]" },
    ],
  },
  computers: {
    page: "my-profile-computers.html",
    ready: "[data-page-header]",
    fixedTime: "2026-11-27T10:54:00Z",
    shots: [
      { name: "computers", query: "", wait: "[data-unattended-host]" },
      { name: "computers-more", query: "", click: "[data-page-menu] > summary", menu: "[data-page-menu] > [role=menu]" },
      { name: "computers-add", query: "", click: "[data-profile-add-computer] > summary", menu: "[data-profile-add-computer] > [role=menu]" },
      { name: "computers-host-menu", query: "", click: "[data-unattended-host-more]", menu: "[data-anchored-menu]" },
      { name: "sessions", query: "tab=sessions", wait: "[data-remote-admin-row]" },
      { name: "sessions-logs", query: "tab=sessions", click: "[data-remote-admin-logs-open]", wait: "[data-remote-admin-log-list]" },
      { name: "sessions-more", query: "tab=sessions", click: "[data-page-menu] > summary", menu: "[data-page-menu] > [role=menu]" },
      { name: "computers-personal", query: "personal=1", wait: "[data-profile-pair-phone]" },
      { name: "computers-personal-desktop", query: "personal=1&desktop=1", wait: "[data-my-device-paired]" },
      { name: "computers-empty", query: "empty=1", wait: "[data-unattended-hosts-empty]:not([data-loading])" },
      { name: "sessions-empty", query: "tab=sessions&empty=1", wait: "[data-remote-admin-empty]:not([data-loading])" },
    ],
  },
  "routine-and-webhooks": {
    page: "my-profile-routines.html",
    ready: "[data-page-header]",
    shots: [
      { name: "routine-detail", query: "view=routine-detail", wait: "[data-routine-panel-page]" },
      { name: "routine-detail-menu", query: "view=routine-detail", click: "[data-routine-id='r1'] [data-routine-row-more]", menu: "[data-anchored-menu]" },
      { name: "webhooks", query: "view=routines-webhooks", click: "[data-trigger-row] [data-card-row-open]", wait: "[data-trigger-row] [aria-expanded=true]" },
      { name: "webhooks-menu", query: "view=routines-webhooks", click: "[data-trigger-more]", menu: "[data-anchored-menu]" },
    ],
  },
  // Memory in the profile (#6183): the Notes list and one note's page, on Tools > Memory's gallery inside the frame.
  memory: {
    page: "memory-manager.html",
    ready: '[data-gallery-ready="1"]',
    shots: [
      { name: "memory", query: "profile=1&view=notes", wait: "[data-memory-notes]:not([hidden]) [data-memory-note-row]" },
      { name: "memory-create", query: "profile=1&view=create", wait: "[data-memory-create-form]" },
      { name: "memory-move", query: "profile=1&view=move", wait: "[data-memory-move]" },
      { name: "memory-switcher", query: "profile=1&view=switcher", wait: "[data-memory-switcher]" },
      { name: "memory-bulk", query: "profile=1&view=bulk" },
      { name: "memory-menu-new", query: "profile=1&view=new", menu: "[data-memory-notes]:not([hidden]) [data-memory-new] > [role=menu]" },
      { name: "memory-menu-sources", query: "profile=1&view=sources", menu: "[data-memory-notes]:not([hidden]) [data-memory-sources-menu] > [role=menu]" },
      { name: "memory-menu-folder", query: "profile=1&view=folder", menu: "[data-memory-notes]:not([hidden]) [data-memory-sources-menu] > [role=menu]" },
      {
        name: "memory-menu-more",
        query: "profile=1&view=more",
        menu: "[data-memory-notes]:not([hidden]) [data-memory-menu] > [role=menu]",
        click: "[data-memory-notes]:not([hidden]) [data-memory-filter-tags] button",
        visibleFields: [
          "[data-memory-list-view]", "[data-memory-filter-age]", "[data-memory-list-sort]",
          "[data-memory-filter-tiers] legend", "[data-memory-filter-tags] legend",
          "[data-memory-filter-authors] legend", "[data-memory-filter-authors] label",
          "[data-memory-filter-clear]", "[data-memory-menu-trash]",
        ],
      },
      { name: "memory-row-menu", query: "profile=1&view=row-menu", menu: "[data-anchored-menu]" },
      { name: "memory-review", query: "profile=1&view=review" },
      { name: "memory-trash", query: "profile=1&view=trash" },
      { name: "memory-collections", query: "profile=1&view=collections" },
      { name: "memory-search-empty", query: "profile=1&view=search" },
      { name: "memory-note", query: "profile=1&view=note", wait: "[data-memory-note]" },
      { name: "memory-note-menu-more", query: "profile=1&view=note-more", menu: "[data-memory-note-menu] > [role=menu]" },
      { name: "memory-note-edit", query: "profile=1&view=note-edit", wait: "[data-memory-note] [data-memory-rename]" },
      { name: "memory-note-proposal", query: "profile=1&view=proposal" },
      { name: "memory-note-gone", query: "profile=1&view=gone" },
      { name: "memory-map", query: "profile=1&view=map" },
      { name: "memory-tags", query: "profile=1&view=tags" },
      { name: "memory-quality", query: "profile=1&view=quality" },
    ],
  },
  // The profile's own page, its tabs and its settings window (#6179; My profile v2, lot 1)
  page: {
    page: "my-profile-page.html",
    ready: "[data-gallery-my-profile]",
    shots: [
      { name: "avatar-menu", query: "view=profile&avatar=menu", click: "[data-my-profile-avatar]", menu: "[data-my-profile-avatar-menu]", visibleFields: ["[data-my-profile-avatar-upload]", "[data-my-profile-avatar-animated]", "[data-my-profile-avatar-initials]"] },
      { name: "avatar-still", query: "view=profile&avatar=still", wait: '[data-my-profile-photo] [data-avatar-source="still"]', sources: { "[data-my-profile-photo] [data-avatar-source]": "still" } },
      { name: "avatar-animated", query: "view=profile&avatar=animated", wait: '[data-my-profile-photo] [data-avatar-source="animated"]', sources: { "[data-my-profile-photo] [data-avatar-source]": "animated", "[data-avatar-elsewhere] [data-avatar-source]": "still" } },
      { name: "avatar-initials", query: "view=profile&avatar=initials", wait: "[data-my-profile-avatar]", sources: { "[data-my-profile-photo] img": "none" } },
      { name: "profile", query: "view=profile", wait: '[data-my-profile-section="computers"] [data-bot-profile-row="more"]', full: true },
      // My profile v2, lot 3: the person's banner, the same picker as a bot's, no Generate
      { name: "banner-default", query: "view=profile", wait: '[data-my-profile-banner][data-banner-preset="default"]' },
      { name: "banner-preset", query: "view=profile&banner=preset", wait: '[data-my-profile-banner][data-banner-preset="waves"]' },
      { name: "banner-image", query: "view=profile&banner=image", wait: '[data-my-profile-banner][data-banner-effect-blur]' },
      { name: "banner-panel", query: "view=profile", click: "[data-my-profile-banner-edit]", wait: "[data-bot-banner-panel]" },
      { name: "profile-title-off", query: "view=profile&title=off", wait: '[data-my-profile-section="computers"] [data-bot-profile-row="more"]' },
      { name: "profile-achievements", query: "view=profile&tab=achievements", wait: "[data-achievements-header]" },
      { name: "profile-routines", query: "view=profile&tab=routines", wait: '[data-bot-profile-row="r-brief"]', full: true },
      { name: "profile-panel-bot", query: "view=profile&tab=general&panel=bot", wait: '[data-panel-bot="ada"]', full: true },
      { name: "profile-panel-routine", query: "view=profile&tab=routines&panel=routine", wait: "[data-routine-panel-page]", full: true },
      { name: "profile-knowledge", query: "view=profile&tab=knowledge", wait: '[data-bot-profile-row="pinned"]', full: true },
      { name: "profile-knowledge-rules", query: "view=profile&tab=knowledge", click: '[data-bot-profile-row="rules"] [data-card-row-open]', wait: '[data-bot-page-modal="my-profile-rules"] [data-custom-rules]' },
      { name: "profile-knowledge-skills", query: "view=profile&tab=knowledge", click: '[data-bot-profile-row="skills"] [data-card-row-open]', wait: '[data-plugin-skill="release-notes"]', waitMs: 90_000 },
      // Library (My profile v2 lot 12, M-20261207-056): the person's own files, in the list the bot panel already uses
      { name: "profile-knowledge-library", query: "view=profile&tab=knowledge", wait: '[data-bot-profile-row="library"]', full: true },
      { name: "profile-knowledge-library-open", query: "view=profile&tab=knowledge", click: '[data-bot-profile-row="library"] [data-card-row-open]', wait: '[data-bot-page-modal="my-profile-library"] [data-library-file]' },
      { name: "profile-knowledge-library-empty", query: "view=profile&tab=knowledge&data=empty", wait: '[data-bot-page-modal="my-profile-library"] [data-library-empty]', click: '[data-bot-profile-row="library"] [data-card-row-open]' },
      // Analytics (My profile v2 lot 13, M-20261207-034): the 7, 30 and 90 day ranges, and a first day
      { name: "profile-analytics", query: "view=profile&tab=analytics", wait: "[data-my-analytics-tiles]", full: true },
      { name: "profile-analytics-7", query: "view=profile&tab=analytics", click: "[data-my-analytics-days='7']", wait: "[data-my-analytics-tile]", full: true },
      { name: "profile-analytics-90", query: "view=profile&tab=analytics", click: "[data-my-analytics-days='90']", wait: "[data-my-analytics-tile]", full: true },
      { name: "profile-analytics-empty", query: "view=profile&tab=analytics&data=empty", wait: "[data-my-analytics-empty]", full: true },
      { name: "profile-own-computers", query: "view=profile&org=0", wait: '[data-my-profile-section="computers"] [data-bot-profile-row]', full: true },
      { name: "profile-remote-client", query: "view=profile&remote=1", wait: '[data-my-profile-section="computers"] [data-bot-profile-row]', full: true },
      { name: "profile-empty", query: "view=profile&data=empty", wait: '[data-my-profile-section="computers"] [data-page-empty]', full: true },
      // My profile v2, lot 6: the showcase at the top of General, its empty state, and its editor
      { name: "showcase-full", query: "view=profile&showcase=full", wait: "[data-my-profile-showcase-tile='streak']", full: true },
      { name: "showcase-empty", query: "view=profile&data=empty", wait: "[data-my-profile-showcase-empty]", full: true },
      { name: "showcase-editor", query: "view=profile&showcase=full", click: "[data-my-profile-showcase-edit]", wait: "[data-my-profile-showcase-editor]" },
      { name: "profile-empty-knowledge", query: "view=profile&data=empty&tab=knowledge", wait: '[data-bot-profile-row="memory"]' },
      { name: "profile-older-server", query: "view=profile&data=none", wait: '[data-my-profile-section="computers"]', full: true },
      { name: "settings", query: "view=edit", wait: '[data-bot-page-modal="my-profile-settings"] [data-settings-group="achievements.notifications"]' },
      { name: "settings-from-gear", query: "view=profile&tab=routines", click: "[data-my-profile-settings]", wait: '[data-bot-page-modal="my-profile-settings"] [data-settings-group="achievements.notifications"]' },
      { name: "settings-title", query: "view=edit", wait: '[data-settings-row="achievements.title"]', click: '[data-settings-row="achievements.title"] button' },
      { name: "settings-title-off", query: "view=edit&title=off", wait: '[data-bot-page-modal="my-profile-settings"] [data-settings-group="achievements.notifications"]' },
      { name: "settings-older-server", query: "view=edit&data=none", wait: "[data-achievements-unavailable]" },
      { name: "achievements-card-settings", query: "view=achievements", click: "[data-achievements-settings-open]", wait: '[data-bot-page-modal="my-profile-settings"] [data-achievements-settings-page]' },
      { name: "achievements-menu-settings", query: "view=achievements", click: ["[data-achievement-rail-toggle]", "[data-achievements-menu-settings]"], wait: '[data-bot-page-modal="my-profile-settings"] [data-achievements-settings-page]' },
      { name: "profile-pinned-note", query: "view=profile&tab=knowledge", click: '[data-bot-profile-row="pinned"] [data-card-row-open]', wait: '[data-memory-note-key="bot:ada|memory/release-checklist.md"]' },
    ],
  },
  // The bot page, the profile's conforming neighbour: its tabs under its head, at the same widths, skins and languages
  "bot-page": {
    page: "bot-profile.html",
    ready: "[data-bot-profile-tab]",
    shots: [
      { name: "bot-page", query: "", wait: "[data-bot-profile-panel]" },
      { name: "bot-banner-panel", query: "", click: "[data-bot-profile-banner-edit]", wait: "[data-bot-banner-section=generate]" },
    ],
  },
};

async function waitForServer(url, ms = 180_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* retry */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`gallery did not start at ${url}`);
}

const vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "vite.gallery.config.ts", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NODE_ENV: "development" },
});
let log = "";
vite.stdout?.on("data", (chunk) => { log += chunk; });
vite.stderr?.on("data", (chunk) => { log += chunk; });

/** In the page: what a shot must not show (a horizontal scroll, a menu past the window's or the column's edge). */
const CHECK = ({ menuSelector, visibleFields, sources }) => {
  const problems = [];
  const view = { width: document.documentElement.clientWidth, height: window.innerHeight };
  if (document.documentElement.scrollWidth > view.width + 1) problems.push(`the page scrolls sideways (${document.documentElement.scrollWidth} > ${view.width})`);
  const scroller = document.querySelector("[data-profile-frame-scroll]");
  if (scroller && scroller.scrollWidth > scroller.clientWidth + 1) problems.push(`the frame scrolls sideways (${scroller.scrollWidth} > ${scroller.clientWidth})`);
  if (menuSelector) {
    const menu = document.querySelector(menuSelector);
    if (!menu) problems.push(`no open menu (${menuSelector})`);
    else {
      const box = menu.getBoundingClientRect();
      for (const selector of visibleFields) {
        const field = menu.querySelector(selector);
        const rect = field?.getBoundingClientRect();
        let top = Math.max(0, box.top);
        let bottom = Math.min(view.height, box.bottom);
        for (let ancestor = field?.parentElement; ancestor && ancestor !== menu; ancestor = ancestor.parentElement) {
          if (getComputedStyle(ancestor).overflowY === "visible") continue;
          const clip = ancestor.getBoundingClientRect();
          top = Math.max(top, clip.top);
          bottom = Math.min(bottom, clip.top + ancestor.clientHeight);
        }
        if (!rect || rect.height === 0 || rect.top < top - 0.5 || rect.bottom > bottom + 0.5) {
          problems.push(`the open menu clips the field ${selector}`);
        }
      }
      if (box.left < 8 || box.right > view.width - 8) problems.push(`the menu leaves the window: ${Math.round(box.left)} to ${Math.round(box.right)} of ${view.width}`);
      const column = document.querySelector("[data-profile-frame-column]")?.getBoundingClientRect();
      if (column && (box.left < column.left - 0.5 || box.right > column.right + 0.5)) problems.push(`the menu leaves the column: ${Math.round(box.left)} to ${Math.round(box.right)}, column ${Math.round(column.left)} to ${Math.round(column.right)}`);
    }
  }
  if (sources) {
    for (const [selector, expected] of Object.entries(sources)) {
      const node = document.querySelector(selector);
      if (expected === "none") {
        if (node) problems.push(`${selector} should be absent`);
        continue;
      }
      const got = node?.getAttribute("data-avatar-source");
      if (got !== expected) problems.push(`${selector} source is ${got ?? "missing"}, expected ${expected}`);
    }
  }
  return problems;
};

let browser;
const findings = [];
try {
  await waitForServer(`http://127.0.0.1:${port}/src/gallery/${GALLERIES[only && GALLERIES[only] ? only : "blocks"].page}`);
  const { chromium } = await import(process.env.SAGAX_VERIFY_PLAYWRIGHT || "playwright");
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.SAGAX_VERIFY_BROWSER_CHROME ? { executablePath: process.env.SAGAX_VERIFY_BROWSER_CHROME } : { channel: "chrome" }) });
  for (const [id, gallery] of Object.entries(GALLERIES)) {
    if (only && only !== id) continue;
    for (const viewport of viewports) {
      for (const skin of skins) {
        // a gallery of long views asks for a taller window, so a shot shows the whole view
        const context = await browser.newContext({ viewport: gallery.height ? { ...viewport, height: gallery.height } : viewport, deviceScaleFactor: 2, ...(gallery.now ? { timezoneId: "America/Toronto" } : {}), ...(id === "routine-and-webhooks" ? { reducedMotion: "reduce" } : {}), colorScheme: skin.label === "dark" ? "dark" : "light" });
        const page = await context.newPage();
        if (gallery.now) await page.clock.setFixedTime(new Date(gallery.now));
        if (gallery.fixedTime) await page.clock.setFixedTime(new Date(gallery.fixedTime));
        if (id === "routine-and-webhooks") await page.clock.setFixedTime(new Date("2026-12-02T16:00:00Z"));
        page.on("pageerror", (error) => findings.push({ shot: id, problem: `page error: ${error.message}` }));
        for (const lang of langs) {
          for (const shot of gallery.shots) {
            if (onlyShots && !onlyShots.includes(shot.name)) continue;
            const name = `${prefix}-${shot.name}-${viewport.width}-${skin.label}-${lang}`;
            // a shot of one long view asks for its own height
            if (id === "routine-and-webhooks") await page.mouse.move(0, 0);
            await page.setViewportSize({ width: viewport.width, height: shot.height ?? gallery.height ?? viewport.height });
            // the dev server reloads a page while it optimizes a dependency it meets for the first time: ask again
            const url = `http://127.0.0.1:${port}/src/gallery/${gallery.page}?${shot.query}&skin=${skin.id}&lang=${lang}`;
            for (let attempt = 0; ; attempt += 1) {
              try { await page.goto(url, { waitUntil: "load" }); break; } catch (error) { if (attempt >= 2) throw error; await page.waitForTimeout(1500); }
            }
            await page.waitForSelector(gallery.ready, { timeout: 60_000 });
            for (const control of [].concat(shot.click ?? [])) await page.locator(control).first().click();
            if (shot.menu) await page.waitForSelector(shot.menu, { timeout: 10_000 }).catch(() => {});
            if (shot.wait) await page.waitForSelector(shot.wait, { timeout: shot.waitMs ?? 10_000 }).catch(() => findings.push({ shot: name, problem: `never showed ${shot.wait}` }));
            if (id === "team-map") await page.mouse.move(0, 0);
            await page.waitForTimeout(400);
            if (shot.full) {
              const height = await page.evaluate(() => document.querySelector("[data-profile-frame-scroll]")?.scrollHeight ?? 0);
              if (height > viewport.height) await page.setViewportSize({ width: viewport.width, height });
              await page.waitForTimeout(150);
            }
            await page.screenshot({ path: join(outDir, `${name}.png`), ...(id === "routine-and-webhooks" ? { animations: "disabled", caret: "hide" } : {}) });
            if (shot.full) await page.setViewportSize(viewport);
            for (const problem of await page.evaluate(CHECK, { menuSelector: shot.menu ?? null, visibleFields: shot.visibleFields ?? [], sources: shot.sources ?? null })) findings.push({ shot: name, problem });
          }
        }
        await context.close();
      }
    }
  }
  await writeFile(join(outDir, `${prefix}-checks.json`), `${JSON.stringify({ findings }, null, 2)}\n`);
  console.log(`screenshots in ${outDir}; ${findings.length} finding(s)`);
  for (const finding of findings) console.error(`${finding.shot}: ${finding.problem}`);
  if (findings.length) process.exitCode = 1;
} catch (error) {
  console.error(error);
  console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
}
