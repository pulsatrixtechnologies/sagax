// The environment every local server child is forked with. Pure of app state:
// every installation-specific value arrives as an argument, so the whole
// environment lives in one place instead of spread through the boot caller.
import path from "node:path";

/** The child environment for a fork on `port`, data folder `dataDir` (#6833:
 * moved out of the boot caller unchanged; nothing here decides anything). */
export function serverChildEnvironment({
  baseEnv = process.env,
  dataDir,
  port,
  resourcesPath,
  appVersion,
  userData,
  language,
  credentialStoreStatus,
  credentialEnv,
  mcpOAuthKey,
  leaseEnv,
  launchId,
  vaultKeyReset,
}) {
  const childEnv = {
    ...baseEnv,
    // The desktop parent owns the durable data-directory lease. Each utility
    // server gets only a private capability that validates that same live
    // owner; fallback-port children must not race to replace the parent lease.
    ...leaseEnv,
    SAGAX_DATA_DIR: dataDir,
    // The app's language, for the first bot's greeting (#2803).
    SAGAX_DESKTOP_LANGUAGE: language,
    // A packaged utility child must never fall back to a descriptor inherited
    // from the launching shell. It starts fail-closed until this exact main
    // process sends the private in-memory connection after spawn.
    SAGAX_DESKTOP_PARENT: "1",
    SAGAX_DESKTOP_LAUNCH_ID: launchId,
    SAGAX_STATIC_DIR: path.join(resourcesPath, "ui"),
    SAGAX_RESOURCES_PATH: resourcesPath,
    SAGAX_SKILLS_DIR: path.join(resourcesPath, "skills"),
    SAGAX_PORT: String(port),
    // the server advertises this to remote clients so version skew is visible
    SAGAX_APP_VERSION: appVersion,
    SAGAX_USER_DATA: userData,
    // "we could not read your keys" must not reach the UI as "you have none"
    SAGAX_CREDENTIAL_STORE: credentialStoreStatus,
    // one env var per stored workspace secret (xai/box/voice/OpenCode Go);
    // the server prefers these over config.json, whose plaintext fields
    // the boot migration has deleted
    ...credentialEnv,
    // The key of the server's encrypted MCP sign-in vault. It lives in
    // credentials.bin; without it the server refuses to invent another.
    ...(typeof mcpOAuthKey === "string" && /^[0-9a-f]{64}$/.test(mcpOAuthKey)
      ? { SAGAX_MCP_OAUTH_KEY: mcpOAuthKey }
      : {}),
  };
  // After "Reset saved keys" the vault key is new: the server moves aside the
  // stores sealed with the dropped one. Set here or not at all, never
  // inherited from the launching shell.
  delete childEnv.SAGAX_VAULT_KEY_RESET;
  if (vaultKeyReset) childEnv.SAGAX_VAULT_KEY_RESET = vaultKeyReset;
  delete childEnv.SAGAX_BROWSER_CONNECTION;
  return childEnv;
}