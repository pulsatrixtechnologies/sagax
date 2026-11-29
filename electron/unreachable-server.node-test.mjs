// The one line this app gives when a saved server never answers: it must say
// what happened everywhere, and on a Mac name the operating system's Local
// Network permission when the server stands on this network (upstream #4920).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { localNetworkHost, unreachableServerDetail } from "./unreachable-server.mjs";

const PLAIN = "ECONNREFUSED. Showing the local server instead; choose it again from the Server menu when it is back.";

test("a server on this network, on a Mac, gets the Local Network permission named", () => {
  const detail = unreachableServerDetail({ errorDescription: "ECONNREFUSED", origin: "https://192.168.1.20:8799", platform: "darwin" });
  assert.ok(detail.startsWith(PLAIN), detail);
  assert.match(detail, /192\.168\.1\.20 is on this network/);
  assert.match(detail, /System Settings → Privacy & Security → Local Network/);
  assert.match(detail, /turn on Sagax/);
  // A Bonjour name is the same permission.
  assert.match(unreachableServerDetail({ errorDescription: "ECONNREFUSED", origin: "https://kitchen-box.local:8799", platform: "darwin" }), /Local Network/);
  // And so is a Tailscale-range address.
  assert.equal(localNetworkHost("https://100.94.12.7:443"), true);
});

test("everywhere else, and for a server off this network, the line stays as it was", () => {
  for (const platform of ["linux", "win32"]) {
    assert.equal(unreachableServerDetail({ errorDescription: "ECONNREFUSED", origin: "https://192.168.1.20:8799", platform }), PLAIN);
  }
  assert.equal(unreachableServerDetail({ errorDescription: "ECONNREFUSED", origin: "https://bots.example.com", platform: "darwin" }), PLAIN);
  // This computer itself is not the local network macOS guards.
  assert.equal(unreachableServerDetail({ errorDescription: "ECONNREFUSED", origin: "http://127.0.0.1:8790", platform: "darwin" }), PLAIN);
  // An address that will not parse says nothing about permissions.
  assert.equal(unreachableServerDetail({ errorDescription: "ECONNREFUSED", origin: "", platform: "darwin" }), PLAIN);
  assert.equal(localNetworkHost(undefined), false);
});

test("main builds that dialog's detail with this helper", () => {
  const main = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
  assert.match(main, /import \{ unreachableServerDetail \} from "\.\/unreachable-server\.mjs"/);
  assert.match(main, /detail: unreachableServerDetail\(\{ errorDescription, origin: validatedURL \}\)/);
});
