// Headless agent-browser refuses a click whose hit-test lands on a covering
// pane (`div.min-h-0.flex-1`). These helpers click the real node by
// accessible name, and close catalog/settings overlays so the sidebar is
// hittable again.
import { jsLiteral } from "./js-literal.mjs";

/** The chat header's bot pill (chat.openPanelAria): it opens the bot panel. */
export function openPanelAria(name: string): string {
  return `Open ${name}'s panel`;
}

export function clickByAccessibleNameJs(name: string): string {
  return `(() => {
    const name = ${jsLiteral(name)};
    const visible = (el) => {
      if (!(el instanceof Element) || el.closest("[disabled], [aria-disabled='true']")) return false;
      if (el instanceof HTMLButtonElement && el.disabled) return false;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const match = (el) => {
      if (!visible(el)) return false;
      const label = (el.getAttribute("aria-label") || "").trim();
      const text = (el.textContent || "").replace(/\\s+/g, " ").trim();
      return label === name || text === name;
    };
    const pick = (root) => {
      const found = [...root.querySelectorAll("button, [role=button], [aria-label], a")].filter(match);
      return found[found.length - 1] || null;
    };
    const catalog = document.querySelector("[data-bot-catalog-modal]");
    const dialogs = [...document.querySelectorAll("[role=dialog]")];
    const top = catalog || dialogs[dialogs.length - 1];
    const el = (top && pick(top)) || pick(document);
    if (!el) return false;
    el.click();
    return true;
  })()`;
}

/** The wide sidebar starts with its account menu docked open. In the
 * compact sidebar, or after dismissal, open it through the same trigger. */
export async function openAccountMenu(flow: {
  snapshot: () => Promise<string>;
  click: (name: string) => Promise<unknown>;
}): Promise<void> {
  if (!(await flow.snapshot()).includes('menu "You"')) await flow.click("You");
}

/** The composer's model menu under the compact message bar, the default of the
 * Sagax layouts (#9261, #9291): + and then its Model row. Poll it: it opens
 * the + menu if it is closed, and is true once it has clicked the row. */
export function openComposerModelMenuJs(): string {
  return `(() => {
    const row = document.querySelector('main [data-composer-plus-row="model"]') ?? document.querySelector('[data-composer-plus-row="model"]');
    if (row) { row.click(); return true; }
    const plus = document.querySelector("main [data-composer-plus]");
    const trigger = plus?.matches("button") ? plus : plus?.querySelector("button");
    if (trigger && trigger.getAttribute("aria-expanded") !== "true") trigger.click();
    return false;
  })()`;
}

/** Settings in the open account menu. While it holds settings the person has
 * not seen (SettingsNews), its dot adds "New" to the row's accessible name. */
export async function openSettingsFromAccountMenu(flow: {
  snapshot: () => Promise<string>;
  click: (name: string) => Promise<unknown>;
}): Promise<void> {
  const name = /menuitem "(Settings(?: New)?)"/.exec(await flow.snapshot())?.[1];
  await flow.click(name ?? "Settings");
}

/** The tab of My profile that holds a view's pill (My profile v2, lot 1): My team and My computers on General,
 * Routines on its own tab. */
const PROFILE_PILL_TAB: Record<string, string> = { "team-map": "general", remote: "general", routines: "routines" };

/** My profile's "N · Open" pill for one of its views (profile-sections.tsx,
 * `data-my-profile-open`): "team-map", "routines", "remote". Its accessible
 * name carries a count, so it is found by its view. On another tab, it opens
 * the tab that holds it first. False until My profile paints that section. */
export function openProfileViewJs(view: string): string {
  return `(() => {
    const pill = document.querySelector('[data-my-profile-open="' + ${jsLiteral(view)} + '"]');
    if (!pill) document.querySelector('[data-my-profile-tab="' + ${jsLiteral(PROFILE_PILL_TAB[view] ?? "general")} + '"][aria-selected="false"]')?.click();
    pill?.click();
    return Boolean(pill);
  })()`;
}

/** A team's "..." menu on the Team map (TeamMenu.tsx; "" is Unassigned).
 * Inside My profile it is a button that opens an anchored menu, no longer a
 * native details. Poll it: it clicks the button once, then is true once the
 * menu is open. */
export function openTeamMenuJs(teamKey: string): string {
  return `(() => {
    const button = document.querySelector('[data-team-key="' + ${jsLiteral(teamKey)} + '"] [data-team-map-team-more]');
    if (!button) return false;
    if (button.getAttribute("aria-expanded") !== "true") button.click();
    return button.getAttribute("aria-expanded") === "true";
  })()`;
}

/** A page that sat under the account menu's Tools › (Team map, Routines,
 * Memory, My computers, Achievements). Since #6476 (#6552) My profile stands
 * where Tools was and opens each of them from its page: the account menu,
 * My profile, then that view's pill, on the tab that holds it. */
export async function openProfileView(flow: {
  snapshot: () => Promise<string>;
  click: (name: string) => Promise<unknown>;
  evaluate: (js: string) => Promise<unknown>;
}, view: string): Promise<void> {
  await openAccountMenu(flow);
  await flow.click("My profile");
  const deadline = Date.now() + 12_000;
  while (!(await flow.evaluate(openProfileViewJs(view)))) {
    if (Date.now() > deadline) throw new Error(`My profile's ${view} pill did not show within 12000ms`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** Settings > a page, by its entry in the left nav. A page name can also be a
 * section heading elsewhere (General has an Appearance section), so a click
 * by accessible name is ambiguous. False until the lazy Settings chunk paints. */
export function openSettingsPageJs(page: string): string {
  return `(() => {
    const entry = [...document.querySelectorAll('[role="dialog"] nav button')].find((button) => button.textContent.trim() === ${jsLiteral(page)});
    entry?.click();
    return Boolean(entry);
  })()`;
}

/** A sub-page of a Settings page (#4457: seven pages, what a former page held
 * is one page further, a "▸" row). Poll it: it opens the rail page first,
 * then clicks the page's row for the sub-page (SubPageEntry, whose card id is
 * the sub-page id), and is true once the sub-page itself is drawn. A page
 * whose row is not drawn (a gate says so) never turns true. */
export function openSettingsSubPageJs(page: string, subPage: string): string {
  return `(() => {
    if (document.querySelector('[data-settings-subpage="' + ${jsLiteral(subPage)} + '"]')) return true;
    const row = document.querySelector('[data-settings-subpage-row][data-settings-card="' + ${jsLiteral(subPage)} + '"] button');
    if (row) { row.click(); return false; }
    const entry = [...document.querySelectorAll('[role="dialog"] nav button')].find((button) => button.textContent.trim() === ${jsLiteral(page)});
    entry?.click();
    return false;
  })()`;
}

/** The bot panel's bot menu (Edit bot, Rename, Archive...). The reference
 * look keeps no "..." in the panel's header (UX reference 2.3, 0.8.52): the
 * menu is a right click on the mascot or the name, so this sends that right
 * click to the open panel's name. False until the panel paints. */
export function openBotMenuJs(): string {
  return `(() => {
    const target = document.querySelector("aside[data-panel-bot] [data-bot-name-title]");
    if (!target) return false;
    if (document.querySelector("[data-bot-actions-menu]")) return true;
    const rect = target.getBoundingClientRect();
    target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
    return Boolean(document.querySelector("[data-bot-actions-menu]"));
  })()`;
}

/** Plugins' own close button, in its frame's header (PluginsPanelFrame,
 * data-tour="apps-close"). Its accessible name is just "Close", like the
 * close of any other dialog on screen, so a click by name can hit the wrong
 * one (#3910). False while Plugins is not open. */
export function closePluginsJs(): string {
  return `(() => {
    const close = document.querySelector("[data-plugins-page] [data-tour='apps-close']");
    close?.click();
    return Boolean(close);
  })()`;
}

export function overlaysOpenJs(): string {
  return `Boolean(document.querySelector("[data-bot-catalog-modal], [role=dialog]"))`;
}

export function dismissTopOverlayJs(): string {
  return `(() => {
    const catalog = document.querySelector("[data-bot-catalog-modal]");
    if (catalog) {
      const close = catalog.querySelector("[aria-label='Close']");
      if (close) { close.click(); return "catalog"; }
    }
    const dialogs = [...document.querySelectorAll("[role=dialog]")];
    const top = dialogs[dialogs.length - 1];
    if (!top) return null;
    const close = top.querySelector("[aria-label='Close'], [aria-label='Close settings']")
      || [...top.querySelectorAll("button")].find((button) => /^(Close|Cancel|Done)$/.test((button.textContent || "").trim()));
    if (close) { close.click(); return "dialog"; }
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    return "escape";
  })()`;
}

/** Whether nothing moves the element: no finite animation or transition is
 * under way on it or around it. A mascot's endless loop does not count. False
 * while the element is not there. */
export function stillJs(selector: string): string {
  return `(() => {
    let node = document.querySelector(${jsLiteral(selector)});
    if (!node) return false;
    for (; node; node = node.parentElement) {
      if (node.getAnimations().some((animation) => animation.playState !== "finished" && Number.isFinite(animation.effect?.getComputedTiming().endTime))) return false;
    }
    return true;
  })()`;
}

/** Wait until an element is still. A real click is refused when its point is
 * covered, and a sidebar row is for the 320 ms its list takes to settle. */
export async function waitForStill(flow: { evaluate: (js: string) => Promise<unknown> }, selector: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await flow.evaluate(stillJs(selector)))) {
    if (Date.now() > deadline) throw new Error(`${selector} was not still within ${timeoutMs}ms`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export async function clickAccessible(flow: {
  click: (name: string) => Promise<unknown>;
  evaluate: (js: string) => Promise<unknown>;
}, name: string): Promise<void> {
  if (await flow.evaluate(clickByAccessibleNameJs(name))) return;
  await flow.click(name);
}

export async function dismissOverlays(flow: {
  evaluate: (js: string) => Promise<unknown>;
  snapshot: () => Promise<string>;
}, keepIf: (snap: string) => boolean = () => false): Promise<void> {
  const deadline = Date.now() + 12_000;
  for (;;) {
    const snap = await flow.snapshot();
    if (keepIf(snap)) return;
    if (!(await flow.evaluate(overlaysOpenJs()))) return;
    if (Date.now() > deadline) throw new Error("overlays did not close within 12000ms");
    await flow.evaluate(dismissTopOverlayJs());
  }
}
