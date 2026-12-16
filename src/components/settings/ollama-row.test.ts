// D-20261215-026 (mockup A): the Ollama line of the provider list, read off
// the served catalog alone. Each test fails without the change: with no
// ollama-row.ts there is no Ollama entry to read, and the computer's count
// keeps every model.
import { describe, expect, it } from "vitest";

import { computerModelCount, ollamaGroup } from "./ollama-row";
import { providerCatalog, type CatalogInstance } from "../../../shared/provider-catalog";
import type { LocalModelSettings } from "@/lib/desktop-local-models";

/** The person's computer: one endpoint on Ollama's usual port, one not, the
 * rows entering through a split engine as the desktop lists them. */
const local: LocalModelSettings = {
  expose: true, share: false, connected: true,
  endpoints: [
    { id: "deskollama", baseUrl: "http://127.0.0.1:11434/v1", label: "" },
    { id: "deskother", baseUrl: "http://127.0.0.1:4101/v1", label: "" },
  ],
  published: [
    { id: "deskollama", label: "", models: ["llama3", "qwen3", "mistral"] },
    { id: "deskother", label: "", models: ["demo-flash"] },
  ],
  probes: [],
};

const instances: CatalogInstance[] = [{
  instanceId: "codex", driverKind: "codex", access: "api", displayName: "Codex",
  snapshot: { state: "available", authenticated: true },
  models: { options: [
    { id: "deskollama::llama3", label: "llama3", local: true },
    { id: "deskollama::qwen3", label: "qwen3", local: true },
    { id: "deskollama::mistral", label: "mistral", local: true },
    { id: "deskother::demo-flash", label: "demo-flash", local: true },
  ] },
}];

const catalogOf = (ollama: { hostIds: readonly string[]; responded: boolean; uses?: { speech: string[] } } | null) =>
  providerCatalog({ instances, place: "solo", ollama });

describe("the Ollama line of the provider list (D-20261215-026, mockup A)", () => {
  it("has no line while the probes know no Ollama address", () => {
    expect(ollamaGroup(catalogOf(null))).toBeNull();
  });

  it("answers with its models and uses", () => {
    const group = ollamaGroup(catalogOf({ hostIds: ["deskollama"], responded: true, uses: { speech: ["llama3"] } }));
    expect(group).toMatchObject({ id: "ollama", name: "Ollama", kind: "server", state: "connected" });
    expect(group!.rows[0]!.brings).toEqual([{ models: 3 }, "speech", "call"]);
  });

  it("is known but not answering when the probe got no answer", () => {
    const group = ollamaGroup(catalogOf({ hostIds: ["deskollama"], responded: false }));
    expect(group).toMatchObject({ state: "offline" });
    expect(group!.rows[0]).toMatchObject({ state: "offline", brings: [{ models: 3 }] });
  });

  it("counts on the computer only the models Ollama does not carry", () => {
    expect(computerModelCount(local, catalogOf({ hostIds: ["deskollama"], responded: true }))).toBe(1);
  });

  it("keeps every model on the computer while Ollama is unknown", () => {
    expect(computerModelCount(local, catalogOf(null))).toBe(4);
    expect(computerModelCount(local, null)).toBe(4);
  });
});