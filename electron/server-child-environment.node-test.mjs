import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { serverChildEnvironment } from "./server-child-environment.mjs";

function base(overrides = {}) {
  return serverChildEnvironment({
    baseEnv: { PATH: "/bin", SAGAX_BROWSER_CONNECTION: "inherited", SAGAX_VAULT_KEY_RESET: "old" },
    dataDir: "/data/one",
    port: 8799,
    resourcesPath: "/resources",
    appVersion: "0.8.203",
    userData: "/user/data",
    language: "fr",
    credentialStoreStatus: "ok",
    credentialEnv: { SAGAX_XAI_API_KEY: "x" },
    mcpOAuthKey: "a".repeat(64),
    leaseEnv: { SAGAX_DATA_DIR_LEASE: "lease-token" },
    launchId: "launch-1",
    vaultKeyReset: null,
    ...overrides,
  });
}

test("the child environment carries every variable the fork needs (#6833: moved, unchanged)", () => {
  const env = base();
  assert.equal(env.PATH, "/bin", "the launching shell's environment is inherited");
  assert.equal(env.SAGAX_DATA_DIR, "/data/one");
  assert.equal(env.SAGAX_DESKTOP_LANGUAGE, "fr");
  assert.equal(env.SAGAX_DESKTOP_PARENT, "1");
  assert.equal(env.SAGAX_DESKTOP_LAUNCH_ID, "launch-1");
  // The child receives native paths, including Windows separators.
  assert.equal(env.SAGAX_STATIC_DIR, join("/resources", "ui"));
  assert.equal(env.SAGAX_RESOURCES_PATH, "/resources");
  assert.equal(env.SAGAX_SKILLS_DIR, join("/resources", "skills"));
  assert.equal(env.SAGAX_PORT, "8799");
  assert.equal(env.SAGAX_APP_VERSION, "0.8.203");
  assert.equal(env.SAGAX_USER_DATA, "/user/data");
  assert.equal(env.SAGAX_CREDENTIAL_STORE, "ok");
  assert.equal(env.SAGAX_XAI_API_KEY, "x");
  assert.equal(env.SAGAX_MCP_OAUTH_KEY, "a".repeat(64));
  assert.equal(env.SAGAX_DATA_DIR_LEASE, "lease-token");
  // The inherited browser connection never reaches the server, and the reset
  // key is set here or not at all.
  assert.equal(env.SAGAX_BROWSER_CONNECTION, undefined);
  assert.equal("SAGAX_VAULT_KEY_RESET" in env, false);
});

test("a credential reset key lands, and a malformed vault key is dropped", () => {
  const reset = base({ vaultKeyReset: "reset-1" });
  assert.equal(reset.SAGAX_VAULT_KEY_RESET, "reset-1");
  const malformed = base({ mcpOAuthKey: "not-hex" });
  assert.equal("SAGAX_MCP_OAUTH_KEY" in malformed, false);
  const unavailable = base({ credentialStoreStatus: "unavailable" });
  assert.equal(unavailable.SAGAX_CREDENTIAL_STORE, "unavailable");
});