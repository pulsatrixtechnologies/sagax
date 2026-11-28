import { describe, expect, it } from "vitest";

import { createCredentialServesRoutes, CREDENTIAL_SERVES_PATH } from "./credential-serves.ts";
import { PASS } from "./table.ts";

function call(opts: { auth?: { principalId: string } | null; method?: string; path?: string }) {
  const handler = createCredentialServesRoutes({
    build: async () => ({
      organization: true,
      aspects: [
        {
          aspect: "text",
          forms: [
            { form: "personal-account", via: "subscription", rank: 1, state: "active" },
            { form: "personal-key", via: "speaker-key", rank: 2, state: "active" },
            { form: "org-account", via: "org-account", rank: 3, state: "absent" },
            { form: "org-key", via: "org-key", rank: 4, state: "absent" },
          ],
        },
      ],
    }),
  });
  let status = 0;
  let payload: unknown = PASS;
  const res = { setHeader() { return res; } };
  return handler({
    req: {},
    res,
    path: opts.path ?? CREDENTIAL_SERVES_PATH,
    method: opts.method ?? "GET",
    auth: opts.auth === null ? null : (opts.auth ?? { kind: "loopback", scopes: ["client"], principalId: "pr_ada" }),
    json(_res: unknown, code: number, value: unknown) { status = code; payload = value; },
    readBody: async () => undefined,
  } as never).then((result) => ({ status, payload, result }));
}

describe("GET /api/me/credential-serves (#5180)", () => {
  it("returns the view for a signed-in person and refuses anonymous", async () => {
    expect((await call({ auth: null })).status).toBe(401);
    const ok = await call({});
    expect(ok.status).toBe(200);
    expect(ok.payload).toMatchObject({ organization: true });
    expect(JSON.stringify(ok.payload)).not.toMatch(/sk-|xai-|grk-/);
  });

  it("passes other methods and paths through", async () => {
    expect((await call({ method: "POST" })).result).toBe(PASS);
    expect((await call({ path: "/api/me/credential-confirm" })).result).toBe(PASS);
  });
});
