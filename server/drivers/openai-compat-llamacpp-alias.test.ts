import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAICompatDriver } from "./openai-compat.ts";

afterEach(() => { vi.unstubAllGlobals(); });

const LISTED = "tern-12b-q5.gguf";
const ALIAS = "tern";

/** A llama.cpp-style server: `rows` on its model list, `props` (or a 500) on its properties page. */
async function engine(id: string, rows: object[], props?: object) {
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => new URL(String(input)).pathname.endsWith("/models")
    ? Response.json({ data: rows })
    : props ? Response.json(props) : new Response("down", { status: 500 })));
  const instance = await OpenAICompatDriver.create({
    instanceId: id, displayName: "Fixture", enabled: true,
    config: OpenAICompatDriver.decodeConfig({ url: "http://127.0.0.1:9/v1", apiKeyEnv: "TEST_KEY", model: ALIAS }),
    environment: { TEST_KEY: "placeholder" },
  });
  await instance.refreshModels?.();
  return instance;
}

// upstream #8241: a llama.cpp server that runs one model answers any model
// name with it, so a bot saved under another name runs at that model's window.
describe("another name for a llama.cpp server's one model", () => {
  it("takes the window the server's row announces", async () => {
    const instance = await engine("alias-row", [{ id: LISTED, owned_by: "llamacpp", meta: { n_ctx: 24_576, n_ctx_train: 131_072 } }]);
    try {
      expect(instance.models.options.find((option) => option.id === LISTED)?.contextWindow).toBe(24_576);
      expect(instance.models.options.find((option) => option.id === ALIAS)?.contextWindow).toBe(24_576);
    } finally { await instance.dispose(); }
  });

  it("takes the window the server's properties announce", async () => {
    const instance = await engine("alias-props", [{ id: LISTED, owned_by: "llamacpp", meta: { n_ctx_train: 131_072 } }],
      { default_generation_settings: { n_ctx: 12_288 } });
    try {
      expect(instance.models.options.find((option) => option.id === ALIAS)?.contextWindow).toBe(12_288);
    } finally { await instance.dispose(); }
  });

  it("stays unknown when the server runs several models", async () => {
    const instance = await engine("alias-several", [LISTED, "heron-8b.gguf"].map((id) => ({ id, owned_by: "llamacpp", meta: { n_ctx: 24_576 } })));
    try {
      expect(instance.models.options.find((option) => option.id === ALIAS)).not.toHaveProperty("contextWindow");
    } finally { await instance.dispose(); }
  });

  it("stays unknown when the server announces no window", async () => {
    const instance = await engine("alias-silent", [{ id: LISTED, owned_by: "llamacpp", meta: { n_ctx_train: 131_072 } }]);
    try {
      expect(instance.models.options.find((option) => option.id === ALIAS)).not.toHaveProperty("contextWindow");
    } finally { await instance.dispose(); }
  });

  it("stays unknown on a server of another kind, which answers only to the names it lists", async () => {
    const instance = await engine("alias-other", [{ id: LISTED, owned_by: "fixture", max_model_len: 24_576 }]);
    try {
      expect(instance.models.options.find((option) => option.id === ALIAS)).not.toHaveProperty("contextWindow");
    } finally { await instance.dispose(); }
  });
});
