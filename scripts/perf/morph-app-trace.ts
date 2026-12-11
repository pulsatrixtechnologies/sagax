// App interactions on the isolated galleries. Their data is synthetic. The
// clicks and resulting React, transition, focus and layout work are real.
import { mkdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { createServer } from "vite";

type Trace = {
  mode: string;
  snapshotMs: number | null;
  wallMs: number;
  animationMs: number | null;
  gaps: number[];
};

declare global {
  interface Window {
    morphTrace: () => Promise<Trace>;
    morphCapture?: { fraction: number; resume?: () => void };
  }
}
const PANEL = "[data-page-panel]";
const SCENES = [
  { id: "page-card", gallery: "page-chat-real", trigger: "[data-page-card] [data-page-open]:not([disabled])", dest: PANEL },
  { id: "pinned-page", gallery: "page-chat-real", trigger: "[data-chat-pinned-page]", dest: PANEL },
  { id: "library", gallery: "page-chat-real", trigger: "[data-library-page] [data-page-open]", dest: PANEL },
  { id: "record", gallery: "record-card", trigger: "[data-record-link]", dest: "[data-record-card][data-pinned] [data-record-card-body]" },
  { id: "bot", gallery: "team-map", trigger: "[data-org-card]", dest: "[data-bot-profile-page]" },
];

function installTrace() {
  let start = 0;
  let result: Promise<Trace>;
  let resolve: (trace: Trace) => void;
  const measure = () => {
    start = performance.now();
    result = new Promise((done) => { resolve = done; });
  };
  window.morphTrace = () => result;
  window.addEventListener("click", measure, true);
  window.addEventListener("keydown", (event) => { if (event.key === "Escape") measure(); }, true);
  const startNative = document.startViewTransition.bind(document);
  document.startViewTransition = (update) => {
    const transition = startNative(update);
    const inputAt = start;
    const done = resolve;
    let snapshotMs: number | null = null;
    let animationMs: number | null = null;
    let live = true;
    let last: number | undefined;
    const gaps: number[] = [];
    const tick = (time: number) => {
      if (!live) return;
      if (last !== undefined) gaps.push(time - last);
      last = time;
      requestAnimationFrame(tick);
    };
    void transition.ready.then(() => {
      snapshotMs = performance.now() - inputAt;
      const animations = document.getAnimations().filter((animation) =>
        animation.effect instanceof KeyframeEffect && animation.effect.pseudoElement?.startsWith("::view-transition"));
      const durations = animations.map((animation) => Number(animation.effect!.getComputedTiming().duration));
      animationMs = Math.max(0, ...durations);
      const capture = window.morphCapture;
      if (capture && animationMs > 0) {
        const time = animationMs * capture.fraction;
        for (const animation of animations) {
          animation.pause();
          animation.currentTime = time;
        }
        capture.resume = () => { for (const animation of animations) animation.play(); };
      }
      requestAnimationFrame(tick);
    }, () => {});
    const finish = () => {
      live = false;
      done({ mode: snapshotMs === null ? "skipped" : "morph", snapshotMs, animationMs, wallMs: performance.now() - inputAt, gaps });
    };
    void transition.finished.then(finish, finish);
    return transition;
  };
  let finishFade: (() => void) | undefined;
  new MutationObserver(() => {
    const mark = document.documentElement?.dataset.morph;
    if (mark === "fade" && !finishFade) {
      const inputAt = start;
      const done = resolve;
      const animationMs = Math.max(0, ...document.getAnimations()
        .filter((animation) => animation.effect instanceof KeyframeEffect &&
          animation.effect.getKeyframes().every((keyframe) => keyframe.opacity !== undefined))
        .map((animation) => Number(animation.effect!.getComputedTiming().duration)));
      finishFade = () => done({ mode: "fade", snapshotMs: null, animationMs, wallMs: performance.now() - inputAt, gaps: [] });
    } else if (!mark && finishFade) {
      finishFade();
      finishFade = undefined;
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-morph"] });
}

async function measure(page: Page, interaction: () => Promise<void>): Promise<Trace> {
  await interaction();
  return page.evaluate(() => Promise.race([
    window.morphTrace(),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Morph did not publish or settle")), 5000)),
  ]));
}

export async function traceAppMorphs(browser: Browser, root: string, out: string, summarize: (gaps: number[]) => object) {
  const server = await createServer({
    root,
    configFile: join(root, "vite.gallery.config.ts"),
    logLevel: "error",
    cacheDir: join(out, "vite-cache"),
    optimizeDeps: { entries: SCENES.map(({ gallery }) => `src/gallery/${gallery}.html`) },
    server: { host: "127.0.0.1", port: 0 },
  });
  const results: Record<string, unknown> = {};
  const failures: string[] = [];
  const record = ({ gaps, ...trace }: Trace) => ({ ...trace, ...summarize(gaps) });
  try {
    await server.listen();
    const { port } = server.httpServer!.address() as AddressInfo;
    const gallery = new URL(`http://127.0.0.1:${port}/src/gallery/`);
    for (const theme of ["light", "dark"] as const) {
      const page = await browser.newPage({ viewport: { width: 1100, height: 760 }, colorScheme: theme, reducedMotion: "no-preference" });
      try {
        page.setDefaultTimeout(8_000);
        await page.addInitScript(installTrace);
        for (const scene of SCENES) {
          const key = `${theme}/${scene.id}`;
          try {
            const url = new URL(`${scene.gallery}.html`, gallery);
            url.search = new URLSearchParams({ morph: scene.id, versions: "1", scene: "chat", width: "1100", height: "760", skin: theme === "light" ? "pulsatrix-light" : "pulsatrix", lang: theme === "light" ? "fr" : "en" }).toString();
            await page.goto(url.href);
            const trigger = page.locator(scene.trigger).first();
            await trigger.waitFor({ state: "visible" });
            const open = scene.id === "bot"
              ? async () => {
                  await trigger.click();
                  await page.locator("[data-team-map-popover]").getByRole("button", { name: /^(Open page|Ouvrir la page)$/ }).click();
                }
              : () => trigger.click();
            const close = scene.dest === PANEL
              ? () => page.locator(PANEL).locator("[data-page-close]").click()
              : () => page.keyboard.press("Escape");
            const dest = page.locator(scene.dest);
            const folder = join(out, "app", theme);
            mkdirSync(folder, { recursive: true });
            await page.screenshot({ path: join(folder, `${scene.id}-closed.png`) });
            const opening = await measure(page, open);
            await dest.waitFor({ state: "visible" });
            await page.screenshot({ path: join(folder, `${scene.id}-open.png`) });
            const closing = await measure(page, close);
            await dest.waitFor({ state: "hidden" });
            if (scene.id === "bot") {
              await trigger.evaluate((element) => new Promise<void>((resolve, reject) => {
                requestAnimationFrame(() => requestAnimationFrame(() => {
                  if (element === document.activeElement) resolve();
                  else reject(new Error("Focus did not return to the Team Map card"));
                }));
              }));
            }
            results[key] = { open: record(opening), close: record(closing) };
            if (scene.id === "page-card" || scene.id === "bot") {
              // A separate play pauses the snapshots without affecting the measurements.
              await page.evaluate(() => { window.morphCapture = { fraction: 0.14 }; });
              await open();
              try {
                await page.waitForFunction(() => Boolean(window.morphCapture?.resume));
                await page.screenshot({ path: join(folder, `${scene.id}-mid.png`) });
              } finally {
                await page.evaluate(() => {
                  const capture = window.morphCapture;
                  capture?.resume?.();
                  delete window.morphCapture;
                });
              }
            }
            const expectedClose = scene.id === "bot" ? "fade" : "morph";
            if (opening.mode !== "morph" || closing.mode !== expectedClose) {
              failures.push(`${key} played ${opening.mode}/${closing.mode}, expected morph/${expectedClose}`);
            }
          } catch (error) {
            failures.push(`${key} ${String(error)}`);
          }
        }
      } finally {
        await page.close();
      }
    }
  } finally {
    await server.close();
  }
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
  }
  return { scope: "app-paths-on-fixture-data", results, failures };
}
