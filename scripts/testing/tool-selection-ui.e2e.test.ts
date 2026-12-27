// Actual settings, store and HTTP persistence in the owned browser fixture.
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { resolveAgentBrowserBinary } from "../../server/browser/browser-engine.ts";
import { waitForExit } from "../../server/testing/cleanup.ts";
import { runControlOmb } from "../control-omb.ts";
import { UI_TOOLS_DIR } from "./control-omb-ui.ts";
import { dismissOverlays } from "./ui-click.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const enabled = Boolean(resolveAgentBrowserBinary({ dataDir: UI_TOOLS_DIR, env: process.env })) || process.env.SAGAX_UI_E2E === "1";
if (!enabled) console.log("skipping tool selection UI: set SAGAX_UI_E2E=1 to install the pinned browser");
interface SavedBot { id: string; name: string; toolScope?: { allow?: string[]; deny?: string[] }; busy?: boolean }

(enabled ? it : it.skip)("saves, clears, rejects and duplicates owner tool selections without crossing bots", async () => {
  let child: ChildProcess | undefined;
  try {
    let stdout = "", stderr = "";
    let info: { ui: string; url: string };
    const launcher = new URL("./control-omb-ui.ts", import.meta.url).href;
    child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", `
      import { launchUi } from ${JSON.stringify(launcher)};
      process.on('message', message => { if (message === 'stop') process.emit('SIGINT'); });
      try { await launchUi(['--entry', 'settings', '--mode', 'hang']); } finally { process.disconnect(); }
    `], { cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe", "ipc"] });
    child.stdout!.on("data", chunk => { stdout += String(chunk); });
    child.stderr!.on("data", chunk => { stderr += String(chunk); });
    await expect.poll(() => {
      if (child!.exitCode !== null || child!.signalCode !== null) throw new Error(stderr);
      try { info = JSON.parse(stdout); return Boolean(info.ui); } catch { return false; }
    }, { timeout: 600_000, interval: 250 }).toBe(true);
    const ui = (verb: string, ...args: string[]) => runControlOmb(["ui", verb, "--ui", info.ui, ...args]) as Promise<Record<string, any>>;
    const evaluate = async (js: string) => (await ui("eval", "--js", js)).result;
    const click = (name: string) => ui("click", "--name", name);
    const snapshot = async () => (await ui("snapshot")).snapshot as string;
    const bots = async (): Promise<SavedBot[]> => (await fetch(`${info.url}/api/bots?messages=0`).then(response => response.json())).bots;
    const initial = await bots();
    const first = initial.find(bot => bot.name === "Pepper")!;
    const second = initial.find(bot => bot.id !== first.id)!;
    const selectBot = async (name: string) => {
      await dismissOverlays({ evaluate, snapshot });
      // The fixture API can list bots before the renderer has populated its buttons.
      const button = `[...document.querySelectorAll('main > div button')].find(button => button.textContent.trim().endsWith(': ' + ${JSON.stringify(name)}))`;
      await expect.poll(() => evaluate(`Boolean(${button})`), { timeout: 30_000 }).toBe(true);
      await evaluate(`${button}.click(); true`);
    };
    // #6954 stopped drawing the per-bot card of General > Advanced, the one
    // screen with a bot's tool selection (M-20261208-050, M-20261208-051: the
    // card stays in code). The fixture page draws that same card, so this
    // opens it there instead of through Settings; nothing else changed.
    const openTools = async (name: string) => {
      await expect.poll(() => evaluate(`(() => {
        if (document.querySelector('[data-developer-bot-picker] button')) return true;
        [...document.querySelectorAll('main > button')].find(button => button.textContent.trim() === 'Show per-bot settings')?.click();
        return false;
      })()`)).toBe(true);
      await evaluate("document.querySelector('[data-developer-bot-picker] button').click(); true");
      await expect.poll(() => evaluate(`[...document.querySelectorAll('[role=option]')].some(option => option.textContent.trim() === ${JSON.stringify(name)})`)).toBe(true);
      await evaluate(`[...document.querySelectorAll('[role=option]')].find(option => option.textContent.trim() === ${JSON.stringify(name)}).click(); true`);
      await expect.poll(snapshot).toContain("Engine tools");
    };
    // #2092: the raw lists live behind Advanced; "custom" is the allow-list switch there,
    // "all" is its reset button.
    const mode = (value: "all" | "custom") => expect.poll(() => evaluate(`(() => {
      const fold = document.querySelector('details[data-tool-advanced]');
      if (!fold) return false;
      fold.open = true;
      if (fold.querySelector('fieldset')?.disabled) return false;
      if (${JSON.stringify(value)} === 'all') {
        const reset = [...fold.querySelectorAll('button')].find(b => b.textContent.trim() === 'All current tools');
        if (reset) reset.click(); return true;
      }
      const toggle = fold.querySelector('[role="switch"]');
      if (!toggle || toggle.matches(':disabled')) return false;
      if (toggle.getAttribute('aria-checked') !== 'true') toggle.click();
      return toggle.getAttribute('aria-checked') === 'true';
    })()`), { timeout: 10_000 }).toBe(true);
    const fill = async (name: string, text: string) => {
      // Use the native setter for a deterministic React change, as in the
      // existing UI tests; saving still uses the real button and API.
      await evaluate(`(() => {
        const input = document.querySelector('textarea[aria-label=' + ${JSON.stringify(JSON.stringify(name))} + ']');
        if (!input || input.disabled) throw new Error('Selection field unavailable: ' + ${JSON.stringify(name)} + ', proposed ' + ${JSON.stringify(text)} + ', status ' + document.querySelector('[role=status]')?.textContent);
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(text)});
        input.dispatchEvent(new Event('input', { bubbles: true })); return true;
      })()`);
    };
    // The server can still show the previous scope after the click, or
    // expose the new one before the editor unlocks. A successful PATCH
    // clears the draft (and its button). A rejection keeps both.
    const saveSelection = async () => {
      await click("Save tool selection");
      await expect.poll(() => evaluate(`(() => {
        const fields = document.querySelector('[data-tool-advanced] fieldset');
        return fields?.disabled === false && ![...document.querySelectorAll('button')].some(button =>
          ['Save tool selection', 'Saving tool selection…'].includes(button.textContent.trim()));
      })()`), { timeout: 30_000 }).toBe(true);
    };
    const scope = async (id = first.id) => (await bots()).find(bot => bot.id === id)?.toolScope;
    await selectBot(first.name); await openTools(first.name);
    await evaluate("document.querySelectorAll('details[data-advanced-fold]').forEach(d => { d.open = true; }); true");
    expect(await snapshot()).toContain("Engine tools");
    await mode("custom");
    await fill("Allow (one per line)", "native:*\nmcp:mail:read_notes");
    await fill("Exclude (one per line)", "mcp:mail:send");
    await saveSelection();
    const selected = { allow: ["native:*", "mcp:mail:read_notes"], deny: ["mcp:mail:send"] };
    expect(await scope()).toEqual(selected);
    expect(await evaluate("document.querySelector('textarea[aria-label=\"Allow (one per line)\"]').value")).toBe("native:*\nmcp:mail:read_notes");

    await fill("Allow (one per line)", "native:read*");
    expect(await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Save tool selection')?.disabled")).toBe(true);
    expect(await scope()).toEqual(selected);
    await fill("Allow (one per line)", "");
    expect(await snapshot()).toContain("An empty Allow list selects no tools");
    expect(await snapshot()).toContain("This engine cannot limit native tools");
    await saveSelection();
    expect(await scope()).toEqual({ allow: [], deny: ["mcp:mail:send"] });
    // The empty-list readout is drawn from the bot held in the renderer's
    // store, and that copy lands on the server's own refresh, some time after
    // the PATCH response. Reading the page once here raced that refresh: the
    // save was still shown in flight while the server already answered with
    // the new lists. Poll it, as every other page read here does.
    await expect.poll(snapshot, { timeout: 30_000 }).toContain("No tools selected");
    await mode("all"); await saveSelection();
    expect(await scope()).toBeUndefined();

    // A rejected save must leave the server and saved status unrestricted,
    // while keeping the edit available for a successful retry.
    await evaluate(`(() => {
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (init?.method === 'PATCH' && typeof init.body === 'string' && Object.hasOwn(JSON.parse(init.body), 'toolScope')) {
          window.fetch = fetch;
          return Promise.resolve(new Response(JSON.stringify({error:'Fixture selection rejected'}), {status:409,headers:{'content-type':'application/json'}}));
        } return fetch(input, init);
      }; return true;
    })()`);
    await mode("custom"); await fill("Allow (one per line)", "native:*");
    await click("Save tool selection");
    await expect.poll(snapshot).toContain("Fixture selection rejected");
    expect(await scope()).toBeUndefined();
    await saveSelection();
    expect(await scope()).toEqual({ allow: ["native:*"], deny: [] });

    // Hold a failure across a real bot switch. Its late error and draft
    // cannot populate the second bot's editor or write to that bot.
    await evaluate(`(() => {
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (init?.method === 'PATCH' && typeof init.body === 'string' && Object.hasOwn(JSON.parse(init.body), 'toolScope')) {
          window.fetch = fetch;
          return new Promise(resolve => { window.rejectSelection = () => resolve(new Response(JSON.stringify({error:'Late first-bot error'}), {status:409,headers:{'content-type':'application/json'}})); });
        } return fetch(input, init);
      }; return true;
    })()`);
    await fill("Allow (one per line)", ""); await click("Save tool selection");
    await expect.poll(snapshot).toContain("Saving tool selection…");
    await selectBot(second.name);
    await openTools(second.name);
    await expect.poll(snapshot).toContain("Engine tools");
    await evaluate("window.rejectSelection(); true");
    expect(await snapshot()).not.toContain("Late first-bot error");
    expect(await scope(second.id)).toBeUndefined();
    expect(await scope()).toEqual({ allow: ["native:*"], deny: [] });

    await selectBot(first.name);
    await evaluate(`(() => {
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (String(input) === '/api/bots' && init?.method === 'POST') {
          window.duplicateCreation = JSON.parse(init.body);
          window.fetch = fetch;
          return fetch(input, init).then(async response => {
            window.scopeAtCreation = (await response.clone().json()).bot.toolScope; return response;
          });
        } return fetch(input, init);
      }; return true;
    })()`);
    await click("Duplicate selected bot");
    await expect.poll(() => evaluate("window.scopeAtCreation")).toEqual({ allow: ["native:*"], deny: [] });
    expect(await evaluate("window.duplicateCreation.settings.toolScope")).toEqual({ allow: ["native:*"], deny: [] });
    await expect.poll(async () => (await bots()).find(bot => bot.name === `${first.name} copy`)?.toolScope).toEqual({ allow: ["native:*"], deny: [] });

    await selectBot(first.name); await openTools(first.name);
    await runControlOmb(["send", "--bot", first.id, "--text", "Stay active for the settings test.", "--url", info.url]);
    await expect.poll(async () => (await bots()).find(bot => bot.id === first.id)?.busy).toBe(true);
    await expect.poll(() => evaluate("document.querySelector('[data-tool-advanced] fieldset')?.disabled")).toBe(true);
    expect(await snapshot()).toContain("Wait until this bot finishes all active tasks");
    await runControlOmb(["interrupt", "--bot", first.id, "--url", info.url]);
    await runControlOmb(["wait", "--bot", first.id, "--timeout", "30", "--url", info.url]);
    await expect.poll(() => evaluate("document.querySelector('[data-tool-advanced] fieldset')?.disabled")).toBe(false);
    const renderer = await ui("console");
    expect(renderer.ok).toBe(true);
    expect((renderer.messages as Array<{ type: string }>).filter(message => message.type === "error")).toEqual([]);
  } finally {
    if (child?.connected) child.send("stop");
    await waitForExit(child, { graceMs: 30_000 });
  }
}, 900_000);
