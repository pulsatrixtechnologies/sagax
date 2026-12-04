// The "this window draws without a GPU" decision and its wiring, checked the way
// the other main-process choices are: the rule itself, then the three places
// that must still agree (main passes the argument, the preload reads it, the
// preload keeps it for a page that is not this app's own).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { mainPageRendererArguments } from "./main-page-renderer-arguments.mjs";
import { SOFTWARE_RENDERING_ARG, rendersWithoutGpu } from "./software-rendering.mjs";

test("Linux draws on the CPU, and any platform does when the person turned hardware acceleration off", () => {
  assert.equal(rendersWithoutGpu({ platform: "linux" }), true);
  assert.equal(rendersWithoutGpu({ platform: "linux", hardwareAcceleration: true }), true);
  assert.equal(rendersWithoutGpu({ platform: "darwin", hardwareAcceleration: false }), true);
  assert.equal(rendersWithoutGpu({ platform: "win32", hardwareAcceleration: false }), true);
});

test("a GPU, and a saved choice that never said otherwise, keep the GPU path", () => {
  assert.equal(rendersWithoutGpu({ platform: "darwin" }), false);
  assert.equal(rendersWithoutGpu({ platform: "darwin", hardwareAcceleration: true }), false);
  // An older preferences file with no key at all keeps the default (hardware).
  assert.equal(rendersWithoutGpu({ platform: "darwin", hardwareAcceleration: undefined }), false);
});

test("main turns acceleration off and tells its page, and the preload reads the flag back", () => {
  const main = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
  const preload = readFileSync(new URL("./preload.cjs", import.meta.url), "utf8");
  assert.equal(SOFTWARE_RENDERING_ARG, "--omb-software-rendering=1");
  assert.match(main, /import \{ rendersWithoutGpu \} from "\.\/software-rendering\.mjs"/);
  assert.match(main, /const softwareRendering = rendersWithoutGpu\(\{ platform: process\.platform, hardwareAcceleration: shellHardwareAcceleration \}\)/);
  assert.match(main, /if \(softwareRendering\) app\.disableHardwareAcceleration\(\)/);
  assert.match(main, /additionalArguments: mainPageRendererArguments\(app, rendererOrigin\(\), desktopRemoteAccess, softwareRendering\)/);
  const app = { isPackaged: true, getVersion: () => "1.2.3" };
  const origin = "http://localhost";
  assert.deepEqual(mainPageRendererArguments(app, origin, null, true), [
    "--omb-local-origin=http://localhost",
    "--sagax-desktop-version=1.2.3",
    "--omb-company-desktop=1",
    SOFTWARE_RENDERING_ARG,
  ]);
  assert.match(preload, /softwareRendering: process\.argv\.includes\("--omb-software-rendering=1"\)/);
});

test("a server's page rendered by this window learns it too: the flag is remote-safe", () => {
  const preload = readFileSync(new URL("./preload.cjs", import.meta.url), "utf8");
  const remoteSafe = preload.match(/const REMOTE_SAFE = new Set\(\[([^\]]*)\]\)/);
  assert.ok(remoteSafe, "REMOTE_SAFE set not found in preload.cjs");
  assert.match(remoteSafe[1], /"softwareRendering"/);
});
