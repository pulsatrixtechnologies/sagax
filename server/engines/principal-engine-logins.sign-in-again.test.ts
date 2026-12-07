// M-20261207-032: a person who signed out of their Grok account on an
// organization server and signs in again saw "Grok is not installed on this
// server." with Grok installed. The sign-out deletes the person's login
// folder, the login controller stayed, and its CLI then started in a folder
// that no longer existed: Node reports a missing working folder as ENOENT,
// the same code as a missing program.
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { PrincipalEngineLogins } from "./principal-engine-logins.ts";

const PERSON = "pr_00000000-0000-4000-8000-0000000000c1";

/** An offline grok: prints its device prompt, then writes its login in GROK_HOME and exits 0. */
function fakeGrok(): string {
  const dir = mkdtempSync(join(tmpdir(), "sign-in-again-cli-"));
  const path = join(dir, "grok.mjs");
  writeFileSync(path, `#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
process.stdout.write("To sign in, open this URL in your browser:\\n\\n  https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH\\n\\nConfirm this code in your browser:\\n\\n  ABCD-EFGH\\n\\nWaiting for authorization...\\n");
setTimeout(() => {
  const home = process.env.GROK_HOME;
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "auth.json"), "{}");
  process.exit(0);
}, 100);
`);
  chmodSync(path, 0o755);
  return path;
}

describe("a Grok sign-in after a sign-out (M-20261207-032)", () => {
  it.each(["primary", "second"] as const)("the %s sign-in starts again in a fresh folder, never 'not installed'", async (slot) => {
    const cli = fakeGrok();
    const logins = new PrincipalEngineLogins({
      dataDir: mkdtempSync(join(tmpdir(), "sign-in-again-data-")),
      instance: (id) => (id === "grok" ? { driver: "grokAgent", cli, environment: {} } : null),
      probeReach: async () => null,
    });
    const first = await logins.start(PERSON, "grok", "session-1", slot);
    expect(first.phase).toBe("waiting");
    await expect.poll(() => logins.status(PERSON, "grok", "session-1", first.flowId!, slot).then((status) => status.phase), { timeout: 5_000 }).toBe("succeeded");
    expect(logins.signedIn(PERSON, "grokAgent", slot)).toBe(true);

    await logins.signOut(PERSON, "grok", "session-1", slot);
    expect(logins.signedIn(PERSON, "grokAgent", slot)).toBe(false);
    expect(existsSync(logins.loginDir(PERSON, "grokAgent", slot))).toBe(false);

    const again = await logins.start(PERSON, "grok", "session-1", slot);
    expect(again).toMatchObject({ phase: "waiting", userCode: "ABCD-EFGH" });
    await expect.poll(() => logins.status(PERSON, "grok", "session-1", again.flowId!, slot).then((status) => status.phase), { timeout: 5_000 }).toBe("succeeded");
    expect(logins.signedIn(PERSON, "grokAgent", slot)).toBe(true);
  });
});
