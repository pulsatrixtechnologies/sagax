import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { sandboxContainerSpec, sandboxKeyForPrincipal, sandboxdConfigFromEnv } from "./user-sandbox-spec.ts";

// The image build's REA smoke test (deploy/sandbox/rea-smoke.mjs) must run
// REA under what a sandbox really gives it [D-20261209-029].
describe("REA build smoke test runs under the sandbox's conditions", () => {
  const smoke = readFileSync(new URL("../../deploy/sandbox/rea-smoke.mjs", import.meta.url), "utf8");
  const spec = sandboxContainerSpec(sandboxdConfigFromEnv({ SAGAX_SANDBOX_IMAGE: "sagax-sandbox:test", SAGAX_SANDBOX_INSTANCE: "test" }), sandboxKeyForPrincipal("test", "pr_00000000-0000-4000-8000-000000000001")) as { Env: string[]; HostConfig: { Ulimits: Array<{ Name: string; Soft: number }> } };

  it("uses the same environment as the container spec", () => {
    for (const assignment of spec.Env) {
      const [name, ...rest] = assignment.split("=");
      expect(smoke).toContain(`${name}: ${JSON.stringify(rest.join("="))}`);
    }
  });

  it("uses the same open-file limit and requires tools/list", () => {
    const nofile = spec.HostConfig.Ulimits.find((u) => u.Name === "nofile")!.Soft;
    expect(smoke).toContain(`SANDBOX_NOFILE = ${nofile};`);
    expect(smoke).toContain('method: "tools/list"');
    expect(smoke).toContain("REA returned no tools");
  });
});
