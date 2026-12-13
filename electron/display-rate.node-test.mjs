import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

// The desktop app draws at the display's own rate (M-20261210-020): 120 Hz
// on a ProMotion Mac, 144 Hz on such a Windows screen. Chromium paces its
// frames on the display the window is on (its display link on macOS, the
// compositor's vsync on Windows); Electron adds no cap of its own. What would
// break that is a switch that unpaces or caps frames, a frame rate set on the
// page, or a main page drawn off screen. None is allowed in the shell.
const shell = readdirSync(new URL(".", import.meta.url))
  .filter((name) => /\.(mjs|cjs)$/.test(name) && !/test\.(mjs|cjs)$/.test(name))
  .map((name) => ({ name, source: readFileSync(new URL(`./${name}`, import.meta.url), "utf8") }));

test("no switch unpaces or caps the frames of the app", () => {
  const caps = /disable-gpu-vsync|disable-frame-rate-limit|limit-fps|max-fps/;
  assert.deepEqual(shell.filter(({ source }) => caps.test(source)).map(({ name }) => name), []);
});

test("the main window's pages keep the display's rate: no frame rate, no offscreen page, throttled only when hidden", () => {
  const main = shell.find(({ name }) => name === "main.mjs")?.source ?? "";
  const prefs = main.match(/function mainPageWebPreferences\(\) \{[\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(prefs, "mainPageWebPreferences is where the window's pages get their preferences");
  assert.doesNotMatch(prefs, /offscreen|frameRate|backgroundThrottling/);
  assert.doesNotMatch(main, /setFrameRate\(/);
});
