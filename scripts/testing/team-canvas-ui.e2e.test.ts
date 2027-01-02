import { spawn, type ChildProcess } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { resolveAgentBrowserBinary } from "../../server/browser/browser-engine.ts";
import { waitForExit } from "../../server/testing/cleanup.ts";
import { runControlOmb } from "../control-omb.ts";
import { UI_TOOLS_DIR } from "./control-omb-ui.ts";
import { fixtureApi } from "./preview-fixture.ts";
import { jsLiteral } from "./js-literal.mjs";
import { openProfileView, openTeamMenuJs } from "./ui-click.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const binary = resolveAgentBrowserBinary({ dataDir: UI_TOOLS_DIR, env: process.env });
const enabled = process.env.SAGAX_UI_E2E === "1" || Boolean(binary);
if (!enabled) console.info("skipping team canvas UI e2e: set SAGAX_UI_E2E=1 to install the pinned browser");

type BotRecord = {
  id: string; name: string; title?: string; section?: string; threadId: string;
  modelSelection: { instanceId: string; model: string; effort?: string };
  tasks: Array<{ threadId: string; title: string; modelSelection?: unknown }>;
};

(enabled ? it : it.skip)("edits and arranges the team canvas without losing bots or conversations", async () => {
  let child: ChildProcess | undefined;
  let info: { ui: string; url: string; botId: string; logPath: string } | undefined;
  const receipts: Record<string, unknown> = { pointerInput: "synthetic DOM events; native pointer capture is not proven" };
  try {
    let stdout = "", stderr = "";
    child = spawn(process.execPath, ["--experimental-strip-types", join(ROOT, "scripts/control-omb.ts"), "ui", "launch"], {
      cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout!.on("data", (chunk: Buffer) => { stdout += String(chunk); });
    child.stderr!.on("data", (chunk: Buffer) => { stderr += String(chunk); });
    child.on("error", error => { stderr += error.message; });
    await expect.poll(() => {
      if (child!.exitCode !== null || child!.signalCode !== null) throw new Error(`UI launcher exited: ${stderr}`);
      try { info = JSON.parse(stdout); return Boolean(info?.ui); } catch { return false; }
    }, { timeout: binary ? 180_000 : 600_000, interval: 250 }).toBe(true);
    const fixture = info!;
    const api = fixtureApi(fixture.url);
    const ui = (verb: string, ...args: string[]) => runControlOmb(["ui", verb, "--ui", fixture.ui, ...args]) as Promise<Record<string, any>>;
    const evaluate = async (js: string) => (await ui("eval", "--js", js)).result;
    const snapshot = async () => (await ui("snapshot")).snapshot as string;
    const focused = () => evaluate("document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent?.trim()");
    const tabTo = async (name: string) => {
      for (let step = 0; step < 16; step++) {
        if (await focused() === name) return;
        await ui("press", "--keys", "Tab");
      }
      throw new Error(`Keyboard focus did not reach ${name}; focused ${await focused()}`);
    };
    const click = async (name: string, role?: string) => {
      let matches: Array<[string, { name: string; role: string }]> = [];
      await expect.poll(async () => {
        const refs = (await ui("snapshot")).refs as Record<string, { name: string; role: string }>;
        matches = Object.entries(refs).filter(([, entry]) => (role ? entry.role === role : ["button", "menuitem"].includes(entry.role)) && entry.name === name);
        return matches.length;
      }, { timeout: 10_000, message: `one ${role ?? "button/menuitem"} named ${name}` }).toBe(1);
      try {
        await ui("click", "--ref", `@${matches[0][0]}`);
      } catch (error) {
        throw new Error(`Click ${name}: ${error}`);
      }
    };
    const control = (...args: string[]) => runControlOmb([...args, "--url", fixture.url]) as Promise<any>;
    const bots = async (): Promise<BotRecord[]> => (await api("GET", "/api/bots?messages=0")).bots;
    const savedBot = async (id: string) => (await bots()).find(bot => bot.id === id)!;
    const identity = (bot: BotRecord) => ({ id: bot.id, name: bot.name, title: bot.title, threadId: bot.threadId,
      modelSelection: bot.modelSelection, tasks: bot.tasks.map(task => ({ threadId: task.threadId, title: task.title, modelSelection: task.modelSelection })) });
    const teamSelector = (name: string) => `[data-team-key=${JSON.stringify(name)}]`;
    const cardOrder = (name: string) => evaluate(`[...document.querySelectorAll(${jsLiteral(`${teamSelector(name)} [data-bot-id]`)})].map(card => card.dataset.botId)`);
    // Inside My profile a team's "..." is a button with an anchored menu, no
    // longer a native details (#6476): open it as the other team smokes do.
    const manage = async (name: string) => {
      await expect.poll(() => evaluate(openTeamMenuJs(name)), { timeout: 10_000 }).toBe(true);
    };
    const messages = async (id: string) => (await control("messages", "--bot", id, "--limit", "10")).messages;
    // Team map opens from My profile, which stands where the account menu's
    // Tools submenu was (#6476, #6552).
    const openMap = () => openProfileView({ click, snapshot, evaluate }, "team-map");
    const view = () => evaluate(`(() => {
      const canvas = document.querySelector('[data-team-canvas]');
      const world = canvas.querySelector('[data-canvas-world]');
      if (!world) throw new Error('Missing transformed canvas world');
      // CSS text rounds translations to six significant digits. Keep the
      // numeric matrix so the 45px pan is checked at full precision.
      const matrix = world.computedStyleMap().get("transform").toMatrix();
      return { x: matrix.m41, y: matrix.m42, scale: matrix.m11 };
    })()`);
    const drag = (selector: string, delta: { x: number; y: number }, destination?: string, cancel = false) => evaluate(`(async () => {
      const source = document.querySelector(${jsLiteral(selector)});
      const canvas = document.querySelector('[data-team-canvas]');
      if (!source || !canvas) throw new Error('Missing drag surface');
      const rect = source.getBoundingClientRect();
      const from = source === canvas ? { x: rect.left + 8, y: rect.top + 8 }
        : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      const target = ${jsLiteral(destination ?? null)};
      const targetRect = target ? document.querySelector(target)?.getBoundingClientRect() : null;
      if (target && !targetRect) throw new Error('Missing drop target');
      const to = targetRect ? { x: targetRect.left + targetRect.width / 2 + ${delta.x}, y: targetRect.top + targetRect.height / 2 + ${delta.y} }
        : { x: from.x + ${delta.x}, y: from.y + ${delta.y} };
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      // Synthetic pointer IDs cannot acquire native capture. Deliver events
      // to the source as capture would, and restore the fixture DOM methods.
      const patched = [...new Set([source, canvas])].flatMap(element =>
        ['setPointerCapture', 'releasePointerCapture', 'hasPointerCapture'].map(key => {
          const descriptor = Object.getOwnPropertyDescriptor(element, key);
          Object.defineProperty(element, key, { configurable: true, value: () => key === 'hasPointerCapture' });
          return () => descriptor ? Object.defineProperty(element, key, descriptor) : delete element[key];
        }));
      const dispatch = (type, point, buttons) => source.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true,
        button: 0, buttons, clientX: point.x, clientY: point.y,
      }));
      try {
        dispatch('pointerdown', from, 1);
        await frame();
        for (let step = 1; step <= 5; step++) {
          dispatch('pointermove', { x: from.x + (to.x - from.x) * step / 5, y: from.y + (to.y - from.y) * step / 5 }, 1);
          await frame();
        }
        if (${cancel}) canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        else dispatch('pointerup', to, 0);
        source.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: to.x, clientY: to.y }));
        await frame();
        return { from, to };
      } finally { patched.forEach(restore => restore()); }
    })()`);

    await api("PATCH", `/api/bots/${fixture.botId}`, { name: "Ada", section: "Engineering" });
    const ben: BotRecord = (await api("POST", "/api/bots", { name: "Ben", title: "Build and review", section: "Engineering",
      modelSelection: { instanceId: "claude", model: "claude-sonnet-5" } })).bot;
    const cleo: BotRecord = (await api("POST", "/api/bots", { name: "Cleo", title: "Research coordinator", section: "Research",
      modelSelection: { instanceId: "codex", model: "gpt-5.4" } })).bot;
    const dana: BotRecord = (await api("POST", "/api/bots", { name: "Dana", title: "Find supporting evidence", section: "Research",
      modelSelection: { instanceId: "qwen", model: "qwen3-coder-plus" } })).bot;
    await api("POST", "/api/sidebar-sections", { name: "Delivery" });
    await api("PUT", "/api/section-context?section=Engineering", { text: "Keep the original engineering brief." });
    await api("PUT", "/api/section-context?section=Research", { text: "Keep the original research brief." });
    await api("PUT", "/api/section-context?section=Delivery", { text: "Review before shipping." });
    await control("send", "--bot", ben.id, "--text", "Remember this conversation when the team changes.");
    expect(await control("wait", "--bot", ben.id, "--timeout", "30")).toMatchObject({ status: "settled" });
    const transcript = await messages(ben.id);
    const beforeBots = await bots();
    receipts.beforeBots = beforeBots.map(identity);
    receipts.transcript = transcript;
    await evaluate("location.reload(); true");
    await expect.poll(snapshot, { timeout: 15_000 }).toContain("Actions for Ada");
    await openMap();
    await expect.poll(() => evaluate("[...document.querySelectorAll('[data-team-key]')].map(team => team.dataset.teamKey)"))
      .toEqual(expect.arrayContaining(["Engineering", "Research", "Delivery"]));
    expect(await snapshot()).toContain('region "Team canvas"');
    for (const name of ["Ada", "Ben", "Cleo", "Dana"]) expect(await snapshot()).toContain(`Edit ${name}`);
    expect(await evaluate("[...document.querySelectorAll('[data-team-key] [data-org-card]')].some(card => /\\bReady\\b/.test(card.textContent))")).toBe(false);
    expect(await evaluate("document.querySelectorAll('[data-team-canvas] [aria-label^=\"Computer for \"]').length")).toBe(0);

    // The map offers enrollment only (#3098). No paid creation control
    // should be reachable here, even without provider credentials.
    const beforeComputers = await api("GET", "/api/team-computers");
    expect(beforeComputers.configured).toBe(false);
    // The Add menu is a native details: the pinned browser gives its summary
    // no ref, so the DOM focuses and presses it as the other team smokes do.
    await expect.poll(() => evaluate(`(() => {
      const menu = document.querySelector("[data-team-map-add]");
      if (!menu) return false;
      if (!menu.open) menu.querySelector("summary").click();
      return menu.open;
    })()`), { timeout: 10_000 }).toBe(true);
    expect(await snapshot()).not.toContain('menuitem "Cloud computer"');
    await click("Unattended computer", "menuitem");
    await expect.poll(() => evaluate("Boolean(document.querySelector('[data-add-computer-os]'))")).toBe(true);
    expect(await snapshot()).toContain("Add computer");
    expect(await snapshot()).not.toContain("Create cloud computer");
    await evaluate("document.querySelector('[role=dialog]:has([data-add-computer-os]) [data-dialog-close]').click(); true");
    await expect.poll(() => evaluate("Boolean(document.querySelector('[data-add-computer-os]'))")).toBe(false);
    expect((await api("GET", "/api/team-computers")).computers).toEqual(beforeComputers.computers);
    receipts.unconfiguredComputerCreation = "Enrollment only. No paid creation and no computer added.";

    await evaluate(`(() => {
      const card = document.querySelector(${jsLiteral(`[data-bot-id=${JSON.stringify(ben.id)}]`)});
      const rect = card.getBoundingClientRect();
      const options = { bubbles: true, pointerId: 9, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1,
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
      card.dispatchEvent(new PointerEvent('pointerdown', options));
      card.dispatchEvent(new PointerEvent('pointerout', { ...options, relatedTarget: document.body }));
      return true;
    })()`);
    // A click on a card selects it: its popover offers Open chat, Open page, the model and the computer.
    await click("Edit Ben");
    await expect.poll(() => evaluate("Boolean(document.querySelector('[data-team-map-popover]'))")).toBe(true);
    const profile = "[data-bot-profile-page]";
    const closeProfile = async () => {
      await evaluate(`document.querySelector('${profile} button[aria-label="Close"]').click(); true`);
      await expect.poll(() => evaluate(`!document.querySelector('${profile}')`)).toBe(true);
      if (!await evaluate("Boolean(document.querySelector('[data-team-canvas]'))")) await openMap();
      await expect.poll(() => evaluate("Boolean(document.querySelector('[data-team-canvas]'))")).toBe(true);
    };
    const selectBen = async () => {
      if (await evaluate("Boolean(document.querySelector('[data-team-map-popover]'))")) return;
      // Returning from the profile remounts the map and fits its cards.
      await expect.poll(() => evaluate(`(() => {
        const card = document.querySelector('[data-org-card][data-bot-id="${ben.id}"]');
        if (!card) return false;
        const box = card.getBoundingClientRect();
        return card.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
      })()`), { timeout: 10_000 }).toBe(true);
      await click("Edit Ben");
    };
    await click("Open page");
    await expect.poll(snapshot).toContain('main "Edit bot: Ben"');
    await closeProfile();
    await selectBen();
    await expect.poll(() => evaluate("[...document.querySelectorAll('[data-team-canvas] [aria-label^=\"Computer for \"]')].map(button => button.getAttribute('aria-label'))"))
      .toEqual(["Computer for Ben"]);
    await click("Computer for Ben");
    await expect.poll(() => evaluate(`Boolean(document.querySelector('${profile}[data-bot-profile-tab-current="general"] [data-settings-group="bot-profile-accounts"]'))`)).toBe(true);
    await closeProfile();
    if (await evaluate("Boolean(document.querySelector('[data-team-map-popover]'))")) {
      await evaluate("document.querySelector('[data-team-map-popover] button[aria-label=\"Close\"]').click(); true");
    }
    await expect.poll(() => evaluate("document.querySelectorAll('[data-team-canvas] [aria-label^=\"Computer for \"]').length")).toBe(0);
    await selectBen();
    await click("Change default model for Ben");
    await expect.poll(() => evaluate(`document.querySelector('${profile}')?.getAttribute('data-bot-profile-subpage-current')`)).toBe("model");
    expect(await snapshot()).toContain("Default model");
    await ui("press", "--keys", "Escape");
    await closeProfile();

    // Membership changes go through the real dialog and server. A failed
    // mixed move must preserve every selected bot's original team.
    await manage("Delivery");
    await click("Move bots to Delivery");
    await click("Ben", "checkbox");
    await click("Dana", "checkbox");
    await click("Save");
    await expect.poll(async () => (await bots()).filter(bot => bot.section === "Delivery").map(bot => bot.id).sort())
      .toEqual([ben.id, dana.id].sort());
    await expect.poll(() => evaluate(`document.querySelectorAll(${jsLiteral(`${teamSelector("Delivery")} [data-bot-id]`)}).length`)).toBe(2);
    expect(await messages(ben.id)).toEqual(transcript);
    for (const before of beforeBots) expect(identity(await savedBot(before.id))).toEqual(identity(before));
    await manage("Engineering");
    await click("Move bots to Engineering");
    // A team no longer owns a Chief. Add a stale selection to the real
    // request so the server must reject the batch, including both valid bots.
    await evaluate(`(() => {
      const original = window.fetch;
      window.fetch = (input, init) => {
        if (!String(input).includes("/api/sidebar-sections?") || init?.method !== "PUT") return original(input, init);
        window.fetch = original;
        const body = JSON.parse(init.body);
        body.addBotIds.push("missing_fixture_bot");
        return original(input, { ...init, body: JSON.stringify(body) });
      };
      return true;
    })()`);
    await click("Cleo", "checkbox");
    await click("Dana", "checkbox");
    await click("Save");
    await expect.poll(snapshot).toContain("One or more bots are unavailable");
    expect((await savedBot(cleo.id)).section).toBe("Research");
    expect((await savedBot(dana.id)).section).toBe("Delivery");
    await click("Close team dialog");
    await expect.poll(focused).toBe("More for Manage Engineering team");

    // Unassigned has an empty persisted section key. Its menu, picker and Save
    // are keyboard accessible: open it as the other team smokes do (an
    // outside press closes the anchored menu), then drive it by keyboard.
    await evaluate("document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 })); true");
    await manage("");
    await tabTo("Move bots to Unassigned");
    await ui("press", "--keys", "Enter");
    await expect.poll(snapshot).toContain('region "Move bots to Unassigned"');
    await tabTo("Dana");
    await ui("press", "--keys", "Space");
    await tabTo("Move 1 bot");
    await ui("press", "--keys", "Enter");
    await expect.poll(async () => (await savedBot(dana.id)).section ?? "").toBe("");
    await expect.poll(focused).toBe("More for Manage Unassigned team");
    receipts.keyboardGeneralMove = { botId: dana.id, section: (await savedBot(dana.id)).section ?? "", restoredFocus: await focused() };
    expect(await evaluate("(() => { const canvas = document.querySelector('[data-team-canvas]'); return { x: canvas.scrollLeft, y: canvas.scrollTop }; })()"))
      .toEqual({ x: 0, y: 0 });
    await manage("Delivery");
    await click("Move bots to Delivery");
    await click("Dana", "checkbox");
    await click("Save");
    await expect.poll(async () => (await savedBot(dana.id)).section).toBe("Delivery");
    expect(identity(await savedBot(dana.id))).toEqual(identity(beforeBots.find(bot => bot.id === dana.id)!));

    await click("Fit teams to view");
    const cardSelector = `[data-bot-id=${JSON.stringify(ben.id)}]`;
    receipts.cancelledDrop = await drag(cardSelector, { x: 0, y: 0 }, teamSelector("Research"));
    await expect.poll(snapshot).toContain('alertdialog "Move Ben to Research?"');
    expect(await snapshot()).toContain("The bot will follow the shared instructions of its new team and keep its conversations and model. Drag within the same team to change its position.");
    expect((await savedBot(ben.id)).section).toBe("Delivery");
    await click("Cancel");
    await expect.poll(snapshot).not.toContain('alertdialog "Move Ben to Research?"');
    expect((await savedBot(ben.id)).section).toBe("Delivery");
    expect(await messages(ben.id)).toEqual(transcript);
    receipts.dropIntoResearch = await drag(cardSelector, { x: 0, y: 0 }, teamSelector("Research"));
    await expect.poll(snapshot).toContain('alertdialog "Move Ben to Research?"');
    expect((await savedBot(ben.id)).section).toBe("Delivery");
    await click("Move bot");
    await expect.poll(async () => (await savedBot(ben.id)).section).toBe("Research");
    await expect.poll(() => evaluate(`Boolean(document.querySelector(${jsLiteral(`${teamSelector("Research")} ${cardSelector}`)}))`)).toBe(true);
    await click("Fit teams to view");
    receipts.dropIntoDelivery = await drag(cardSelector, { x: 0, y: 0 }, teamSelector("Delivery"));
    await expect.poll(snapshot).toContain('alertdialog "Move Ben to Delivery?"');
    expect((await savedBot(ben.id)).section).toBe("Research");
    await click("Move bot");
    await expect.poll(async () => (await savedBot(ben.id)).section).toBe("Delivery");
    expect(identity(await savedBot(ben.id))).toEqual(identity(beforeBots.find(bot => bot.id === ben.id)!));
    expect(await messages(ben.id)).toEqual(transcript);
    await click("Fit teams to view");

    // Same-team ordering is personal presentation, not a membership write.
    // Verify both pointer placement and the keyboard alternative, then retain
    // a non-default order through the later full page reload.
    const beforeReorder = await bots();
    const originalOrder = await cardOrder("Delivery") as string[];
    expect(originalOrder.toSorted()).toEqual([ben.id, dana.id].sort());
    const reordered = [...originalOrder].reverse();
    const reorderSelector = `[data-bot-id=${JSON.stringify(originalOrder[0])}]`;
    receipts.reorder = await drag(reorderSelector, { x: 0, y: 24 }, `[data-bot-id=${JSON.stringify(originalOrder[1])}]`);
    await expect.poll(() => cardOrder("Delivery")).toEqual(reordered);
    expect(await snapshot()).not.toContain('alertdialog "Move');
    await evaluate(`document.querySelector(${jsLiteral(reorderSelector)}).focus(); true`);
    await ui("press", "--keys", "Alt+ArrowUp");
    await expect.poll(() => cardOrder("Delivery")).toEqual(originalOrder);
    await ui("press", "--keys", "Alt+ArrowDown");
    await expect.poll(() => cardOrder("Delivery")).toEqual(reordered);
    expect(await bots()).toEqual(beforeReorder);
    expect(await messages(ben.id)).toEqual(transcript);
    receipts.order = await cardOrder("Delivery");
    // The org chart places teams by the work: there is no free team position to drag any more.
    const beforePan = await view();
    receipts.pan = await drag('[data-team-canvas]', { x: -60, y: 40 });
    await expect.poll(view).not.toEqual(beforePan);
    const beforeZoom = await view();
    await click("Zoom in");
    expect((await view()).scale).toBeGreaterThan(beforeZoom.scale);
    await click("Zoom out");
    expect((await view()).scale).toBeCloseTo(beforeZoom.scale, 4);
    const wheel = (deltaY: number, options: { ctrlKey?: boolean; shiftKey?: boolean; deltaX?: number } = {}) => evaluate(`(() => {
      const canvas = document.querySelector('[data-team-canvas]');
      const rect = canvas.getBoundingClientRect();
      return canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true,
        ctrlKey: ${options.ctrlKey === true}, shiftKey: ${options.shiftKey === true},
        deltaX: ${options.deltaX ?? 0}, deltaY: ${deltaY},
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
    })()`);
    await wheel(-10_000, { ctrlKey: true });
    await expect.poll(async () => (await view()).scale).toBe(1.5);
    await wheel(10_000, { ctrlKey: true });
    // Chrome exposes this scale as a single-precision matrix entry.
    await expect.poll(async () => (await view()).scale).toBe(Math.fround(0.3));
    const beforeWheelZoom = await view();
    await wheel(-120);
    await expect.poll(async () => (await view()).scale).toBeGreaterThan(beforeWheelZoom.scale);
    const beforeWheelPan = await view();
    await wheel(45, { shiftKey: true });
    await expect.poll(async () => (await view()).x).toBeCloseTo(beforeWheelPan.x - 45, 4);
    await click("Fit teams to view");
    expect(await evaluate(`(() => {
      const viewport = document.querySelector('[data-team-canvas]').getBoundingClientRect();
      return [...document.querySelectorAll('[data-team-key]')].every(team => {
        const rect = team.getBoundingClientRect();
        return rect.left >= viewport.left - 1 && rect.top >= viewport.top - 1 && rect.right <= viewport.right + 1 && rect.bottom <= viewport.bottom + 1;
      });
    })()`)).toBe(true);

    const layout = await evaluate("Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith('omb-team-canvas:')))");
    expect(Object.keys(layout).filter(key => key.endsWith(":bot-order"))).toHaveLength(1);
    receipts.layout = layout;
    await evaluate("location.reload(); true");
    await expect.poll(snapshot, { timeout: 15_000 }).toContain("Actions for Ada");
    await openMap();
    await expect.poll(() => cardOrder("Delivery"), { timeout: 10_000 }).toEqual(reordered);
    expect(await evaluate("Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith('omb-team-canvas:')))"))
      .toEqual(layout);
    expect((await savedBot(ben.id)).section).toBe("Delivery");
    expect(await messages(ben.id)).toEqual(transcript);
    for (const [section, text] of [["Engineering", "Keep the original engineering brief."], ["Research", "Keep the original research brief."], ["Delivery", "Review before shipping."]]) {
      expect((await api("GET", `/api/section-context?section=${section}`)).text).toBe(text);
    }
    await click("Fit teams to view");
    const screenshots: string[] = [];
    for (const skin of ["midnight", "daylight"]) {
      await evaluate(`import('/src/lib/skins.ts').then(({ applySkin }) => { applySkin(${jsLiteral(skin)}); return document.documentElement.dataset.skin; })`);
      await evaluate("document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))");
      // Read the theme's target color without inheriting a card transition,
      // then wait for the real card to reach it before taking evidence.
      const cardColor = await evaluate(`(() => {
        const probe = document.createElement('div');
        probe.style.cssText = 'display:none;background-color:var(--color-card)';
        document.body.append(probe);
        try { return getComputedStyle(probe).backgroundColor; } finally { probe.remove(); }
      })()`);
      await expect.poll(() => evaluate("getComputedStyle(document.querySelector('[data-team-key] [data-org-card]')).backgroundColor"),
        { timeout: 5_000 }).toBe(cardColor);
      receipts[`${skin}CardColor`] = cardColor;
      const screenshot = `${fixture.logPath}.team-canvas-${skin}.png`;
      await ui("screenshot", "--out", screenshot);
      screenshots.push(screenshot);
    }
    const consoleResult = await ui("console");
    expect((consoleResult.messages ?? []).filter((message: { type: string }) => message.type === "error")).toEqual([]);
    Object.assign(receipts, { screenshots, finalBots: (await bots()).map(identity), map: await snapshot(), console: consoleResult });
  } finally {
    if (info) {
      if (!receipts.screenshots) {
        try {
          receipts.failureSnapshot = await runControlOmb(["ui", "snapshot", "--ui", info.ui]);
          receipts.failureScreenshot = await runControlOmb(["ui", "screenshot", "--ui", info.ui, "--out", `${info.logPath}.team-canvas-failure.png`]);
        } catch { /* Preserve the original failure when the browser has stopped. */ }
      }
      const evidence = `${info.logPath}.team-canvas.json`;
      writeFileSync(evidence, JSON.stringify({ fixture: info, ...receipts }, null, 2));
      console.info(JSON.stringify({ evidence }));
    }
    await waitForExit(child, { signal: "SIGINT", graceMs: 30_000 });
  }
}, binary ? 240_000 : 720_000);
