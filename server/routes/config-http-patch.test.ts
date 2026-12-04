import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConfigWriteContext } from "./config-http.ts";
import { createApplyConfigHttpPatch } from "./config-http-patch.ts";

describe("createApplyConfigHttpPatch", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("returns a conflict before applying a sign-in list the environment would override", async () => {
    vi.stubEnv("SAGAX_SIGNIN_EMAILS", "owner@example.test");
    const json = vi.fn();
    const apply = createApplyConfigHttpPatch(() => ({ cfg: {} }));
    await apply({
      json,
      auth: { scopes: ["admin"] },
      body: { signIn: { admins: [] }, language: "fr" },
    } as unknown as ConfigWriteContext);
    expect(json).toHaveBeenCalledWith(undefined, 409, {
      error: expect.stringContaining("SAGAX_SIGNIN_EMAILS"),
      code: "signin_env",
    });
  });

  it("returns a function", () => {
    expect(typeof createApplyConfigHttpPatch(() => ({}))).toBe("function");
  });
});
