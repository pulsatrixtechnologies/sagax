import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { providerCatalog } from "../../shared/provider-catalog.ts";
import { toolTestKey } from "../../shared/model-tool-test.ts";
import type { ProviderInstance } from "../contracts.ts";
import { PersonSettingsStore } from "../people/person-settings.ts";
import { createModelToolTests } from "./model-tool-tests.ts";

it("keeps each person's last test across reloads without changing model switches", async () => {
  const folder = mkdtempSync(join(tmpdir(), "tool-settings-"));
  try {
    let person = "first";
    const settings = new PersonSettingsStore(folder);
    settings.setDisabledModels(person, ["sample/other"]);
    const catalog = providerCatalog({ place: "solo", instances: [{
      instanceId: "sample", driverKind: "openai-compat", displayName: "Sample",
      snapshot: { state: "available", authenticated: true },
      models: { options: [{ id: "demo", label: "Demo" }] },
    }] });
    const sendTurn = vi.fn(async () => { throw new Error("timeout"); });
    const route = createModelToolTests({
      settings, owner: () => person, account: () => undefined, organization: false, disabled: () => [], defaults: () => ({}),
      catalog: async () => catalog, engine: () => ({
        enabled: true, driverKind: "openai-compat", adapter: { capabilities: { withholdsHostTools: true }, sendTurn, onEvent: () => () => {} },
      } as unknown as ProviderInstance),
      run: (_owner, _model, _driver, work) => work(), access: async () => undefined, cleanup: vi.fn(),
    });
    const call = async (method: string, model = "demo") => {
      let answer;
      await route({
        path: "/api/me/models/tool-tests", method, auth: {}, res: { setHeader: vi.fn() },
        req: { headers: { "content-type": "application/json" } },
        readBody: async () => ({ provider: "server:sample", model }),
        json: (_res: unknown, status: number, value: unknown) => { answer = { status, value }; },
      } as never);
      return answer;
    };
    expect(await call("GET")).toEqual({ status: 200, value: {} });
    expect(await call("POST", "missing")).toMatchObject({ status: 404 });
    expect(sendTurn).not.toHaveBeenCalled();
    const key = toolTestKey("server:sample", "demo");
    expect(await call("POST")).toMatchObject({ status: 200, value: { [key]: { outcome: "timeout" } } });
    expect(sendTurn).toHaveBeenCalledOnce();
    const reloaded = new PersonSettingsStore(folder).get(person);
    expect(reloaded.disabledModels).toEqual(["sample/other"]);
    expect(reloaded.toolTests?.[key]?.outcome).toBe("timeout");
    person = "second";
    expect(await call("GET")).toEqual({ status: 200, value: {} });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
