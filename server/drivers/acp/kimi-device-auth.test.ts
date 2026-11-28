import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { KIMI_DEVICE_SIGN_IN } from "./kimi.ts";

describe("Kimi sign-out from the server", () => {
  it("has no logout command to drive, so sign-out removes the stored credential files it checks", () => {
    expect(KIMI_DEVICE_SIGN_IN.logoutArgs).toBeUndefined();
    expect(KIMI_DEVICE_SIGN_IN.removeCredentials).toBeTypeOf("function");
    expect(KIMI_DEVICE_SIGN_IN.signInState).toBeTypeOf("function");
  });

  it("reports an unreadable credential folder as unknown instead of signed-out", () => {
    const scratch = mkdtempSync(join(tmpdir(), "sagax-kimi-state-"));
    try {
      const env = { KIMI_CODE_HOME: scratch };
      expect(KIMI_DEVICE_SIGN_IN.signInState!(env)).toBe("signed-out");
      writeFileSync(join(scratch, "credentials"), "a file where the credentials folder would go");
      expect(KIMI_DEVICE_SIGN_IN.signInState!(env)).toBe("unknown");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("removes the credential files sign-out checks", () => {
    const scratch = mkdtempSync(join(tmpdir(), "sagax-kimi-rm-"));
    try {
      const credentials = join(scratch, "credentials");
      mkdirSync(credentials, { recursive: true });
      writeFileSync(join(credentials, "kimi-code.json"), JSON.stringify({ access_token: "a", refresh_token: "b" }));
      writeFileSync(join(credentials, "other.json"), "{}");
      const env = { KIMI_CODE_HOME: scratch };
      expect(KIMI_DEVICE_SIGN_IN.signInState!(env)).toBe("signed-in");
      KIMI_DEVICE_SIGN_IN.removeCredentials!(env);
      expect(KIMI_DEVICE_SIGN_IN.signInState!(env)).toBe("signed-out");
      expect(existsSync(join(credentials, "other.json"))).toBe(true);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
