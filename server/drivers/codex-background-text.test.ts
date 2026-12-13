// Codex's background one-shot (generateMemoryText): `codex exec` with no
// tools, no session, no MCP and an empty folder, on the account's cheapest
// listed model. Driven against the fake CLI's exec mode
// (server/testing/fake-codex-app-server.ts, FAKE_CODEX_TEXT_*).
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProviderInstance, TextGenerationUsage } from "../contracts.ts";
import { killCliTree, spawnCli } from "../procs.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { CodexDriver } from "./codex.ts";
import {
  CODEX_BACKGROUND_EFFORT,
  codexBackgroundArgs,
  codexBackgroundModel,
  codexBackgroundProviderArgs,
  codexBackgroundProviderConfig,
  codexBackgroundRoute,
  runCodexBackgroundRoute,
  runCodexOneShot,
} from "./codex-background-text.ts";

vi.mock("./codex-release.ts", async (importOriginal) => ({
  ...await importOriginal<typeof import("./codex-release.ts")>(),
  readLatestCodexRelease: async () => null,
}));

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "testing", "fake-codex-app-server.ts");

interface ExecCall { argv: string[]; cwd: string; prompt: string; env: Record<string, string> }

describe("codexBackgroundModel", () => {
  const row = (id: string, custom = false) => ({ id, label: id, ...(custom ? { custom } : {}) });

  it("picks the smallest model the account lists, in the documented order", () => {
    expect(codexBackgroundModel({ default: "gpt-6-astra", options: [row("gpt-6-astra"), row("gpt-5.6-luna"), row("gpt-6-luna")] })).toBe("gpt-6-luna");
    expect(codexBackgroundModel({ default: "gpt-6-astra", options: [row("gpt-6-astra"), row("gpt-5.4-mini"), row("gpt-5.6-luna")] })).toBe("gpt-5.6-luna");
    // a newer small model the list does not name yet still counts
    expect(codexBackgroundModel({ default: "gpt-7-sol", options: [row("gpt-7-sol"), row("gpt-7-luna")] })).toBe("gpt-7-luna");
  });

  it("never picks a model from the person's own providers, and falls back to the default", () => {
    expect(codexBackgroundModel({ default: "gpt-6-astra", options: [row("gpt-6-astra"), row("omlx::gpt-6-luna", true), row("omlx::tiny-mini", true)] })).toBe("gpt-6-astra");
    // a Company list: its first approved model is the catalog default
    expect(codexBackgroundModel({ default: "company-large", options: [row("company-large"), row("company-small")] })).toBe("company-large");
    expect(codexBackgroundModel({ default: "", options: [] })).toBeNull();
  });
});

// upstream #4833: a bot whose chats run on a gateway the person declared in
// ~/.codex/config.toml writes its background text there too, and a call OpenAI
// turned away from this machine goes to the bot's own model instead of failing.
describe("codexBackgroundRoute", () => {
  const row = (id: string, custom = false) => ({ id, label: id, ...(custom ? { custom } : {}) });
  const catalog = { default: "gpt-6-astra", options: [row("gpt-6-astra"), row("gpt-6-luna"), row("gpt-5.4-mini")] };

  it("keeps the OpenAI small model for a bot on OpenAI", () => {
    expect(codexBackgroundRoute(catalog, "gpt-6-astra")).toEqual({ model: "gpt-6-luna", retry: "gpt-6-astra" });
  });

  it("stays on the provider the bot's own model runs on, never OpenAI's small models", () => {
    const gateway = { default: "gpt-6-astra", options: [...catalog.options, row("mygw::glm-5", true)] };
    expect(codexBackgroundRoute(gateway, "mygw::glm-5")).toEqual({ model: "mygw::glm-5" });
    expect(codexBackgroundRoute({ ...gateway, default: "mygw::glm-5" })).toEqual({ model: "mygw::glm-5" });
    const withSmall = { ...gateway, options: [...gateway.options, row("mygw::glm-5-mini", true)] };
    expect(codexBackgroundRoute(withSmall, "mygw::glm-5")).toEqual({ model: "mygw::glm-5-mini", retry: "mygw::glm-5" });
  });

  it("goes straight to the bot's own model once OpenAI turned a background call away", () => {
    expect(codexBackgroundRoute(catalog, "gpt-6-astra", true)).toEqual({ model: "gpt-6-astra" });
    expect(codexBackgroundRoute(catalog, undefined, true)).toEqual({ model: "gpt-6-astra" });
  });
});

describe("runCodexBackgroundRoute", () => {
  const blocked = 'unexpected status 403 Forbidden: {"error":{"code":"unsupported_country_region_territory",'
    + '"message":"Country, region, or territory not supported"}}';
  const failOn = (failing: string, message: string) => {
    const ran: string[] = [];
    return { ran, run: async (model: string) => { ran.push(model); if (model === failing) throw new Error(message); return `from ${model}`; } };
  };

  it("runs once more on the bot's own model when OpenAI blocks or cannot be reached, and says so", async () => {
    for (const message of [blocked, "Codex background call timed out: waiting for network (Connection failed: error sending request)"]) {
      const { ran, run } = failOn("gpt-5.4-mini", message);
      const unreachable = vi.fn();
      await expect(runCodexBackgroundRoute({ model: "gpt-5.4-mini", retry: "mygw::glm-5" }, run, unreachable)).resolves.toBe("from mygw::glm-5");
      expect(ran).toEqual(["gpt-5.4-mini", "mygw::glm-5"]);
      expect(unreachable).toHaveBeenCalledOnce();
    }
  });

  it("fails as before off OpenAI, without a listener, or for another error", async () => {
    const unreachable = vi.fn();
    const own = failOn("mygw::glm-5-mini", blocked);
    await expect(runCodexBackgroundRoute({ model: "mygw::glm-5-mini", retry: "mygw::glm-5" }, own.run, unreachable)).rejects.toThrow(/403/);
    const signedOut = failOn("gpt-6-luna", "unexpected status 401 Unauthorized");
    await expect(runCodexBackgroundRoute({ model: "gpt-6-luna", retry: "gpt-6-sol" }, signedOut.run, unreachable)).rejects.toThrow(/401/);
    expect([own.ran, signedOut.ran]).toEqual([["mygw::glm-5-mini"], ["gpt-6-luna"]]);
    expect(unreachable).not.toHaveBeenCalled();
  });

  it("never runs twice when there is no other model to run", async () => {
    const { ran, run } = failOn("gpt-6-luna", blocked);
    const unreachable = vi.fn();
    await expect(runCodexBackgroundRoute({ model: "gpt-6-luna" }, run, unreachable)).rejects.toThrow(/403/);
    expect(ran).toEqual(["gpt-6-luna"]);
    expect(unreachable).not.toHaveBeenCalled();
  });
});

describe("codexBackgroundProviderArgs", () => {
  let home: string;
  beforeEach(() => { home = mkdtempSync(join(tmpdir(), "sagax-codex-provider-test-")); });
  afterEach(async () => { await removeTempDir(home); });

  const argsFor = (toml: string, model = "mygw::glm-5", file = "config.toml") => {
    writeFileSync(join(home, file), toml);
    const env: Record<string, string | undefined> = { CODEX_HOME: home };
    const args = codexBackgroundProviderArgs(env, model);
    return { env, args, overrides: args.filter((_, index) => args[index - 1] === "-c"), config: codexBackgroundProviderConfig(env, model) };
  };

  it("carries the person's config.toml provider, its token and headers in the environment only", () => {
    const { env, args, overrides } = argsFor([
      'model = "glm-5"', 'model_provider = "mygw"', "",
      "[model_providers.other]", 'base_url = "https://other.example/v1"', "",
      "[model_providers.mygw]", 'name = "My gateway" # mine', 'base_url = "https://gw.example/v1"', 'wire_api = "responses"',
      // The list on several lines sat under query_params: that key now travels in a file of the call's own (the
      // test after the inline ones), so the same list sits under another key and still checks the joined lines.
      'experimental_bearer_token = "sk-gateway-secret"', "request_max_retries = 2", "tags = [", '  "a",', '  "b",', "]", "",
      "[model_providers.mygw.http_headers]", '"X-Team" = "team-secret"', "",
      "[mcp_servers.mine]", 'command = "mine-mcp"',
    ].join("\n"));
    expect(overrides).toEqual([
      'model_providers.mygw.name="My gateway"',
      'model_providers.mygw.base_url="https://gw.example/v1"',
      'model_providers.mygw.wire_api="responses"',
      "model_providers.mygw.request_max_retries=2",
      'model_providers.mygw.tags=[ "a", "b", ]',
      'model_providers.mygw.env_http_headers.X-Team="SAGAX_CODEX_MYGW_HEADER_1"',
      'model_providers.mygw.env_key="SAGAX_CODEX_MYGW_TOKEN"',
    ]);
    expect(args.join(" ")).not.toMatch(/secret|other\.example|mine-mcp/);
    expect(env.SAGAX_CODEX_MYGW_TOKEN).toBe("sk-gateway-secret");
    expect(env.SAGAX_CODEX_MYGW_HEADER_1).toBe("team-secret");
  });

  it("reads inline and dotted provider tables, and a profile file's", () => {
    expect(argsFor('[model_providers]\nmygw = { name = "GW", base_url = "https://gw.example/v1" }\n').overrides)
      .toEqual(['model_providers.mygw.name="GW"', 'model_providers.mygw.base_url="https://gw.example/v1"']);
    expect(argsFor('model_providers = { mygw = { base_url = "https://gw.example/v1" } }\n').overrides)
      .toEqual(['model_providers.mygw.base_url="https://gw.example/v1"']);
    expect(argsFor('model_providers.mygw.base_url = "https://gw.example/v1"\nmodel_providers.mygw.env_key = "GW_KEY"\n').overrides)
      .toEqual(['model_providers.mygw.base_url="https://gw.example/v1"', 'model_providers.mygw.env_key="GW_KEY"']);
    writeFileSync(join(home, "config.toml"), 'model_provider = "mygw"\n');
    expect(argsFor('[model_providers.mygw]\nbase_url = "https://work.example/v1"\n', "mygw::glm-5", "work.config.toml").overrides)
      .toEqual(['model_providers.mygw.base_url="https://work.example/v1"']);
  });

  it("keeps a token or header written in an inline table out of argv", () => {
    const headers = argsFor([
      "[model_providers.mygw]", 'base_url = "https://gw.example/v1"',
      'http_headers = { Authorization = "Bearer sk-inline-secret", "X-Team" = \'team, {secret}\' }',
    ].join("\n"));
    expect(headers.overrides).toEqual([
      'model_providers.mygw.base_url="https://gw.example/v1"',
      'model_providers.mygw.env_http_headers.Authorization="SAGAX_CODEX_MYGW_HEADER_1"',
      'model_providers.mygw.env_http_headers.X-Team="SAGAX_CODEX_MYGW_HEADER_2"',
    ]);
    expect(headers.args.join(" ")).not.toContain("secret");
    expect(headers.env.SAGAX_CODEX_MYGW_HEADER_1).toBe("Bearer sk-inline-secret");
    expect(headers.env.SAGAX_CODEX_MYGW_HEADER_2).toBe("team, {secret}");

    const provider = argsFor('[model_providers]\nmygw = { base_url = "https://gw.example/v1", experimental_bearer_token = "sk-inline-token" }\n');
    expect(provider.overrides).toEqual(['model_providers.mygw.base_url="https://gw.example/v1"', 'model_providers.mygw.env_key="SAGAX_CODEX_MYGW_TOKEN"']);
    expect(provider.args.join(" ")).not.toContain("sk-inline-token");
    expect(provider.env.SAGAX_CODEX_MYGW_TOKEN).toBe("sk-inline-token");

    const nested = argsFor('model_providers = { mygw = { base_url = "https://gw.example/v1", http_headers = { "X-Team" = "nested-secret" } } }\n');
    expect(nested.overrides).toEqual(['model_providers.mygw.base_url="https://gw.example/v1"', 'model_providers.mygw.env_http_headers.X-Team="SAGAX_CODEX_MYGW_HEADER_1"']);
    expect(nested.args.join(" ")).not.toContain("nested-secret");
    expect(nested.env.SAGAX_CODEX_MYGW_HEADER_1).toBe("nested-secret");
  });

  it("leaves out a header it cannot read as a string, and an inline table it cannot parse, rather than copy either into argv", () => {
    const odd = argsFor('[model_providers.mygw]\nbase_url = "https://gw.example/v1"\nhttp_headers = { Authorization = ["sk-odd-secret"] }\n');
    expect(odd.overrides).toEqual(['model_providers.mygw.base_url="https://gw.example/v1"']);
    const table = argsFor('[model_providers.mygw.http_headers]\nAuthorization = ["sk-odd-secret"]\n[model_providers.mygw]\nbase_url = "https://gw.example/v1"\n');
    expect(table.overrides).toEqual(['model_providers.mygw.base_url="https://gw.example/v1"']);
    const broken = argsFor('[model_providers]\nmygw = { base_url = "https://gw.example/v1", experimental_bearer_token "sk-broken-secret" }\n');
    expect(broken.args.join(" ")).not.toContain("sk-broken-secret");
  });

  // Codex reads a query parameter and an address from its config only, never from a variable: the table goes in a
  // config.toml of the call's own, and nothing of it in argv or the environment.
  it("keeps a key written in a query parameter or in the address out of argv: the table goes in a config of the call's own", () => {
    const query = argsFor([
      "[model_providers.mygw]", 'name = "My gateway"', 'base_url = "https://gw.example/v1"', 'experimental_bearer_token = "sk-gateway-invented"',
      'query_params = { api-version = "2026-01-01", api_key = "invented-query-key" }', "",
      "[model_providers.mygw.http_headers]", '"X-Team" = "invented-team"', 'Odd = ["invented-odd"]', "",
      "[model_providers.other]", 'query_params = { api_key = "invented-other-key" }',
    ].join("\n"));
    expect(query.args).toEqual([]);
    expect(query.env).toEqual({ CODEX_HOME: home });
    expect(query.config).toBe([
      'model_providers.mygw.name = "My gateway"',
      'model_providers.mygw.base_url = "https://gw.example/v1"',
      'model_providers.mygw.experimental_bearer_token = "sk-gateway-invented"',
      'model_providers.mygw.query_params.api-version = "2026-01-01"',
      'model_providers.mygw.query_params.api_key = "invented-query-key"',
      'model_providers.mygw.http_headers.X-Team = "invented-team"', "",
    ].join("\n"));

    for (const address of ["https://gw.example/v1?sig=invented-address-key", "https://team:invented-password@gw.example/v1"]) {
      const carried = argsFor(`[model_providers.mygw]\nbase_url = "${address}"\nwire_api = "responses"\n`);
      expect(carried.args, address).toEqual([]);
      expect(carried.config, address).toBe(`model_providers.mygw.base_url = "${address}"\nmodel_providers.mygw.wire_api = "responses"\n`);
    }
    const dotted = argsFor('model_providers.mygw.base_url = "https://gw.example/v1"\nmodel_providers.mygw.query_params.key = "invented-dotted-key"\n');
    expect(dotted.args).toEqual([]);
    expect(dotted.config).toContain('model_providers.mygw.query_params.key = "invented-dotted-key"');

    // an address and a table with nothing of the kind stay as overrides, as before
    expect(argsFor('[model_providers.mygw]\nbase_url = "https://gw.example/v1"\n').config).toBeNull();
  });

  // An override's dotted path cannot spell a header name with a dot in it, and env_http_headers names a header the same
  // way: read key by key, such a header was in neither. The table goes in the call's own config, the name as written.
  it("keeps a header whose quoted name holds a dot: the table goes in a config of the call's own, under the name the person wrote", () => {
    const carried = [
      'model_providers.mygw.base_url = "https://gw.example/v1"',
      'model_providers.mygw.http_headers."X.Team" = "invented-team"',
      'model_providers.mygw.http_headers.Plain = "invented-plain"', "",
    ].join("\n");
    for (const toml of [
      '[model_providers]\nmygw = { base_url = "https://gw.example/v1", http_headers = { "X.Team" = "invented-team", Plain = "invented-plain" } }\n',
      '[model_providers.mygw]\nbase_url = "https://gw.example/v1"\n[model_providers.mygw.http_headers]\n"X.Team" = "invented-team"\nPlain = "invented-plain"\n',
      'model_providers.mygw.base_url = "https://gw.example/v1"\nmodel_providers.mygw.http_headers."X.Team" = "invented-team"\nmodel_providers.mygw.http_headers.Plain = "invented-plain"\n',
    ]) {
      const { args, env, config } = argsFor(toml);
      expect(args, toml).toEqual([]);
      expect(env, toml).toEqual({ CODEX_HOME: home });
      expect(config, toml).toBe(carried);
    }
    // a name with a quote or a space in it is written as TOML reads it back; a single-quoted name is the same name
    const odd = argsFor('[model_providers.mygw]\nbase_url = "https://gw.example/v1"\nhttp_headers = { "X \\"Team\\"" = "invented-team", \'Y.Team\' = "invented-other" }\n');
    expect(odd.args).toEqual([]);
    expect(odd.config).toContain('model_providers.mygw.http_headers."X \\"Team\\"" = "invented-team"\nmodel_providers.mygw.http_headers."Y.Team" = "invented-other"\n');
    // a plain name stays in the environment, as before
    expect(argsFor('[model_providers.mygw]\nbase_url = "https://gw.example/v1"\nhttp_headers = { "X-Team" = "invented-team" }\n').config).toBeNull();
  });

  it("keeps the endpoint, the query and a dotted header when the provider also signs in with the person's Codex account", () => {
    // The sign-in is read from the person's own Codex home, which a home made for the call does not have.
    // Leaving the signed address, the query and a dotted header out of both argv and that config dropped the
    // gateway: the call could not route. They travel in the call's own config, and the sign-in flag stays set.
    const { args, overrides, config } = argsFor([
      "[model_providers.mygw]", 'base_url = "https://gw.example/v1?sig=invented-address-key"', "requires_openai_auth = true",
      'query_params = { api_key = "invented-query-key" }',
      "[model_providers.mygw.http_headers]", '"X.Team" = "invented-dotted-header"',
    ].join("\n"));
    expect(args).toEqual([]);
    expect(overrides).toEqual([]);
    expect(config).toBe([
      'model_providers.mygw.base_url = "https://gw.example/v1?sig=invented-address-key"',
      "model_providers.mygw.requires_openai_auth = true",
      'model_providers.mygw.query_params.api_key = "invented-query-key"',
      'model_providers.mygw.http_headers."X.Team" = "invented-dotted-header"',
      "",
    ].join("\n"));
    expect(args.join(" ")).not.toContain("invented");
  });

  // \U0000006d is the letter m. Reading the string as JSON fails on the eight-digit escape, so the address was
  // copied into argv with its query still visible. An address that cannot be decoded stays in the call's own config.
  it("decodes a TOML eight-digit unicode escape in an address, and keeps an undecodable address out of argv", () => {
    const escaped = argsFor('[model_providers.mygw]\nbase_url = "https://exa\\U0000006dple.test/v1?sig=invented-query-marker"\nwire_api = "responses"\n');
    expect(escaped.args).toEqual([]);
    expect(escaped.args.join(" ")).not.toContain("invented-query-marker");
    expect(escaped.config).toBe('model_providers.mygw.base_url = "https://exa\\U0000006dple.test/v1?sig=invented-query-marker"\nmodel_providers.mygw.wire_api = "responses"\n');

    const broken = argsFor('[model_providers.mygw]\nbase_url = "https://gw.example/v1?sig=invented-broken\\U12zz"\nname = "GW"\n');
    expect(broken.args.join(" ")).not.toContain("invented-broken");
    expect(broken.config).toContain('base_url = "https://gw.example/v1?sig=invented-broken\\U12zz"');
    expect(broken.config).toContain('name = "GW"');
  });

  it("adds nothing for OpenAI, Codex's own providers or a provider config.toml does not declare", () => {
    const toml = '[model_providers.ollama]\nbase_url = "http://localhost:1/v1"\n[model_providers.openai]\nname = "x"\n';
    expect(argsFor(toml, "gpt-6-luna").args).toEqual([]);
    expect(argsFor(toml, "ollama::llama3").args).toEqual([]);
    expect(argsFor(toml, "absent::model").args).toEqual([]);
  });
});

describe("codexBackgroundArgs", () => {
  it("runs exec with no tools, no saved session, no user config and the prompt on stdin", () => {
    const argv = codexBackgroundArgs({ model: "gpt-6-luna", modelProvider: "openai", providerArgs: [], cwd: "/tmp/empty" });
    expect(argv[0]).toBe("exec");
    expect(argv.at(-1)).toBe("-");
    for (const flag of ["--json", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config"]) expect(argv).toContain(flag);
    const after = (flag: string) => argv[argv.indexOf(flag) + 1];
    expect(after("--sandbox")).toBe("read-only");
    expect(after("--cd")).toBe("/tmp/empty");
    expect(after("--model")).toBe("gpt-6-luna");
    const overrides = argv.filter((_, index) => argv[index - 1] === "-c");
    expect(overrides).toEqual(expect.arrayContaining([
      `model_reasoning_effort="${CODEX_BACKGROUND_EFFORT}"`, 'approval_policy="never"', 'web_search="disabled"', 'model_provider="openai"',
      "features.shell_tool=false", "features.unified_exec=false", "features.view_image=false", "features.apps=false",
      "features.plugins=false", "features.multi_agent=false", "features.hooks=false", "features.computer_use=false",
    ]));
    expect(CODEX_BACKGROUND_EFFORT).toBe("low");
    expect(argv.some((arg) => arg.startsWith("mcp_servers"))).toBe(false);
  });
});

describe("Codex generateMemoryText (fake CLI)", () => {
  let scratch: string;
  let instance: ProviderInstance | undefined;
  let log: string;

  const calls = (): ExecCall[] => existsSync(log)
    ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as ExecCall)
    : [];

  const create = async (environment: Record<string, string> = {}, managed = false) => {
    instance = await CodexDriver.create({
      instanceId: `codex-background-${Math.random().toString(36).slice(2)}`,
      displayName: "Codex",
      environment: {
        HOME: scratch,
        CODEX_HOME: join(scratch, ".codex"),
        FAKE_CODEX_TEXT_LOG: log,
        ...(managed ? { SAGAX_COMPANY_API_KEY: "synthetic-company-fixture" } : {}),
        ...environment,
      },
      enabled: true,
      config: {
        cli: FAKE_CLI,
        fullAuto: false,
        ...(managed ? { managed: { url: "https://company.example/v1", models: ["company-large", "gpt-6-luna"] } } : {}),
      },
    });
    return instance;
  };

  beforeEach(() => {
    chmodSync(FAKE_CLI, 0o755);
    scratch = mkdtempSync(join(tmpdir(), "omb-codex-bg-test-"));
    log = join(scratch, "exec.jsonl");
    mkdirSync(join(scratch, ".codex"), { recursive: true });
  });

  afterEach(async () => {
    await instance?.dispose();
    instance = undefined;
    await removeTempDir(scratch);
  });

  it("is offered only as the background variant: no titles or compaction; Sagax's own permission review stays", async () => {
    const codex = await create();
    expect(codex.generateMemoryText).toBeTypeOf("function");
    expect(codex.generateText).toBeUndefined();
    // Sagax keeps the Codex permission reviewer (reviewCodexPermission), which
    // upstream's driver does not have; it is separate from the text variants.
    expect(codex.reviewPermission).toBeTypeOf("function");
  });

  it("asks the cheapest listed model in an empty folder, with no MCP and the prompt only on stdin", async () => {
    // the person's own Codex config declares an MCP server and a notify program
    writeFileSync(join(scratch, ".codex", "config.toml"), 'notify = ["say", "done"]\n[mcp_servers.mine]\ncommand = "mine-mcp"\n');
    const codex = await create({ FAKE_CODEX_LUNA: "1", FAKE_CODEX_TEXT_REPLY: "the answer" });
    const usage: TextGenerationUsage[] = [];
    const prompt = "You are the CAPTURE step. Secret-ish words: hunter2";
    await expect(codex.generateMemoryText!(prompt, { onUsage: (entry) => usage.push(entry) })).resolves.toBe("the answer");

    const [call] = calls();
    expect(call).toBeDefined();
    expect(call!.prompt).toBe(prompt);
    expect(call!.argv.join(" ")).not.toContain("hunter2");
    expect(call!.argv[call!.argv.indexOf("--model") + 1]).toBe("gpt-6-luna");
    expect(call!.argv).toContain("--ignore-user-config");
    expect(call!.argv[call!.argv.indexOf("--sandbox") + 1]).toBe("read-only");
    expect(call!.argv.some((arg) => arg.startsWith("mcp_servers"))).toBe(false);
    // an empty temporary folder, never the bot's, and gone afterwards
    const folder = call!.argv[call!.argv.indexOf("--cd") + 1]!;
    expect(realpathSync.native(dirname(folder))).toBe(realpathSync.native(dirname(call!.cwd)));
    expect(basename(folder)).toBe(basename(call!.cwd));
    expect(basename(folder)).toMatch(/^omb-codex-background-/);
    expect(call!.cwd).not.toBe(scratch);
    expect(existsSync(call!.cwd)).toBe(false);
    // the turn's own account: same CODEX_HOME, no leaked API key
    expect(call!.env.CODEX_HOME).toBe(join(scratch, ".codex"));
    expect(call!.env.OPENAI_API_KEY).toBeUndefined();
    expect(usage).toEqual([{ model: "gpt-6-luna", input: 120, output: 7, cachedInput: 20 }]);
  });

  // upstream #4833: a bot whose chats run on a gateway the person declared in
  // ~/.codex/config.toml writes its background text there too, carrying that
  // provider's table, because `--ignore-user-config` would answer "not found".
  it("writes on the bot's own gateway model with that gateway's provider table, never OpenAI's small model", async () => {
    writeFileSync(join(scratch, ".codex", "config.toml"), [
      'model = "glm-5"', 'model_provider = "mygw"',
      "[model_providers.mygw]", 'name = "My gateway"', 'base_url = "http://127.0.0.1:9/v1"', 'env_key = "MYGW_KEY"',
    ].join("\n"));
    const codex = await create({ FAKE_CODEX_LUNA: "1", FAKE_CODEX_TEXT_REPLY: "on the gateway" });
    await expect(codex.generateMemoryText!("hello", { model: "mygw::glm-5" })).resolves.toBe("on the gateway");
    const [call] = calls();
    expect(call).toBeDefined();
    expect(call!.argv[call!.argv.indexOf("--model") + 1]).toBe("glm-5");
    expect(call!.argv).toContain("--ignore-user-config");
    expect(call!.argv).toContain('model_provider="mygw"');
    expect(call!.argv).toContain('model_providers.mygw.base_url="http://127.0.0.1:9/v1"');
    expect(call!.argv.join(" ")).not.toContain("gpt-6-luna");
  });

  it("runs a gateway whose key is a query parameter on a Codex home made for the call, with that table alone and nothing of it in argv", async () => {
    const own = join(scratch, ".codex");
    writeFileSync(join(own, "config.toml"), [
      'notify = ["say", "done"]', "[mcp_servers.mine]", 'command = "mine-mcp"',
      "[model_providers.mygw]", 'name = "My gateway"', 'base_url = "http://127.0.0.1:9/v1"', 'query_params = { api_key = "invented-query-key" }',
    ].join("\n"));
    const codex = await create({ FAKE_CODEX_LUNA: "1", FAKE_CODEX_TEXT_REPLY: "on the gateway" });
    await expect(codex.generateMemoryText!("hello", { model: "mygw::glm-5" })).resolves.toBe("on the gateway");
    const [call] = calls();
    expect(call).toBeDefined();
    expect(call!.argv.join(" ")).not.toMatch(/invented|query_params|model_providers/);
    expect(call!.argv).toContain('model_provider="mygw"');
    // Codex reads the home made for the call, which holds no MCP server, notify program or profile of the person's
    expect(call!.argv).not.toContain("--ignore-user-config");
    expect(call!.env.CODEX_HOME).not.toBe(own);
    // The call's own temporary home no longer starts with another project's short name.
    expect(basename(call!.env.CODEX_HOME!)).toMatch(/^codex-background-home-/);
    expect(JSON.stringify(call!.env)).not.toContain("invented");
    expect(existsSync(call!.env.CODEX_HOME!)).toBe(false);

    // what Codex finds there while it runs: the provider's table, readable by this user alone
    let seen: { config: string; mode: number; files: number } | undefined;
    const spawn: typeof spawnCli = (cli, argv, options) => {
      const made = String(options.env?.CODEX_HOME);
      seen = { config: readFileSync(join(made, "config.toml"), "utf8"), mode: statSync(join(made, "config.toml")).mode & 0o777, files: readdirSync(made).length };
      return spawnCli(cli, argv, options);
    };
    const env = { ...process.env, CODEX_HOME: own, FAKE_CODEX_TEXT_LOG: log };
    const config = codexBackgroundProviderConfig(env, "mygw::glm-5")!;
    await runCodexOneShot({ spawn, kill: killCliTree, cli: FAKE_CLI, env, prompt: "hello", model: "glm-5", modelProvider: "mygw", providerArgs: [], providerConfig: config });
    expect(seen?.config).toBe([
      'model_providers.mygw.name = "My gateway"', 'model_providers.mygw.base_url = "http://127.0.0.1:9/v1"',
      'model_providers.mygw.query_params.api_key = "invented-query-key"', "",
    ].join("\n"));
    expect(seen?.files).toBe(1);
    if (process.platform !== "win32") expect(seen?.mode).toBe(0o600);
    expect(env.CODEX_HOME).toBe(own);
  }, 30_000);

  it("runs a gateway that asks for a header with a dot in its name with that header in the call's own config, and nothing of it in argv", async () => {
    const own = join(scratch, ".codex");
    writeFileSync(join(own, "config.toml"), '[model_providers]\nmygw = { name = "My gateway", base_url = "http://127.0.0.1:9/v1", http_headers = { "X.Team" = "invented-team" } }\n');
    let seen: string | undefined;
    const spawn: typeof spawnCli = (cli, argv, options) => {
      seen = readFileSync(join(String(options.env?.CODEX_HOME), "config.toml"), "utf8");
      return spawnCli(cli, argv, options);
    };
    const env = { ...process.env, CODEX_HOME: own, FAKE_CODEX_TEXT_LOG: log, FAKE_CODEX_TEXT_REPLY: "through the gateway" };
    await expect(runCodexOneShot({
      spawn, kill: killCliTree, cli: FAKE_CLI, env, prompt: "hello", model: "glm-5", modelProvider: "mygw",
      providerArgs: codexBackgroundProviderArgs(env, "mygw::glm-5"), providerConfig: codexBackgroundProviderConfig(env, "mygw::glm-5"),
    })).resolves.toBe("through the gateway");
    expect(seen).toBe('model_providers.mygw.name = "My gateway"\nmodel_providers.mygw.base_url = "http://127.0.0.1:9/v1"\nmodel_providers.mygw.http_headers."X.Team" = "invented-team"\n');
    const [call] = calls();
    expect(call!.argv.join(" ")).not.toMatch(/invented|X\.Team|http_headers/);
    expect(JSON.stringify(call!.env)).not.toContain("invented");
    expect(existsSync(call!.env.CODEX_HOME!)).toBe(false);
  }, 30_000);

  it("runs a signed gateway with the endpoint, the query and a dotted header in the call's own config, and the person's sign-in beside it", async () => {
    const own = join(scratch, ".codex");
    writeFileSync(join(own, "auth.json"), JSON.stringify({ tokens: { access_token: "invented-signin" } }));
    writeFileSync(join(own, "config.toml"), [
      'cli_auth_credentials_store = "keyring"',
      "[model_providers.mygw]",
      'base_url = "https://gw.example/v1?sig=invented-address-key"',
      "requires_openai_auth = true",
      'query_params = { api_key = "invented-query-key" }',
      "[model_providers.mygw.http_headers]",
      '"X.Team" = "invented-dotted-header"',
    ].join("\n"));
    let seen: { config: string; auth: string } | undefined;
    const spawn: typeof spawnCli = (cli, argv, options) => {
      const made = String(options.env?.CODEX_HOME);
      seen = { config: readFileSync(join(made, "config.toml"), "utf8"), auth: readFileSync(join(made, "auth.json"), "utf8") };
      return spawnCli(cli, argv, options);
    };
    const env = { ...process.env, CODEX_HOME: own, FAKE_CODEX_TEXT_LOG: log, FAKE_CODEX_TEXT_REPLY: "through the gateway" };
    await expect(runCodexOneShot({
      spawn, kill: killCliTree, cli: FAKE_CLI, env, prompt: "hello", model: "glm-5", modelProvider: "mygw",
      providerArgs: codexBackgroundProviderArgs(env, "mygw::glm-5"), providerConfig: codexBackgroundProviderConfig(env, "mygw::glm-5"),
    })).resolves.toBe("through the gateway");
    expect(seen?.config).toContain('cli_auth_credentials_store = "keyring"');
    expect(seen?.config).toContain('base_url = "https://gw.example/v1?sig=invented-address-key"');
    expect(seen?.config).toContain("requires_openai_auth = true");
    expect(seen?.config).toContain('query_params.api_key = "invented-query-key"');
    expect(seen?.config).toContain('http_headers."X.Team" = "invented-dotted-header"');
    expect(seen?.auth).toContain("invented-signin");
    const [call] = calls();
    expect(call!.argv.join(" ")).not.toMatch(/invented/);
    expect(JSON.stringify(call!.env)).not.toContain("invented");
    expect(existsSync(join(own, "auth.json"))).toBe(true);
  }, 30_000);

  it("runs once more on the bot's own model when OpenAI blocks this region, then goes straight there", async () => {
    const codex = await create({ FAKE_CODEX_LUNA: "1", FAKE_CODEX_TEXT_BLOCK: "gpt-6-luna", FAKE_CODEX_TEXT_REPLY: "on its own model" });
    await expect(codex.generateMemoryText!("hello", { model: "gpt-fake-default" })).resolves.toBe("on its own model");
    await expect(codex.generateMemoryText!("again", { model: "gpt-fake-default" })).resolves.toBe("on its own model");
    expect(calls().map((call) => call.argv[call.argv.indexOf("--model") + 1])).toEqual(["gpt-6-luna", "gpt-fake-default", "gpt-fake-default"]);
  });

  it("signs in with the account the bot's turn uses: the person's own Codex home, or their key (#3519)", async () => {
    const codex = await create({ FAKE_CODEX_TEXT_REPLY: "the answer" });
    const personHome = join(scratch, "principals", "p1", "codex");
    mkdirSync(personHome, { recursive: true });
    await expect(codex.generateMemoryText!("hello", { access: { via: "subscription", identity: "subscription:p1", codexHome: personHome } })).resolves.toBe("the answer");
    expect(calls().at(-1)!.env.CODEX_HOME).toBe(personHome);
    const keyHome = join(scratch, "principals", "p1", "codex-key");
    await expect(codex.generateMemoryText!("hello", { access: { via: "owner-key", identity: "owner-key:p1:fp", codexOwnerKey: true, codexHome: keyHome, environment: { SAGAX_OWNER_OPENAI_API_KEY: "synthetic-owner-key-fixture" } } })).resolves.toBe("the answer");
    const keyed = calls().at(-1)!;
    expect(keyed.env.CODEX_HOME).toBe(keyHome);
    expect(keyed.argv.join(" ")).toContain("pulsa_owner");
    // no access: the server's own configuration, as before
    await codex.generateMemoryText!("hello");
    expect(calls().at(-1)!.env.CODEX_HOME).toBe(join(scratch, ".codex"));
  });

  it("falls back to the account's default model when no small one is listed", async () => {
    const codex = await create();
    await codex.generateMemoryText!("hello");
    const [call] = calls();
    expect(call!.argv[call!.argv.indexOf("--model") + 1]).toBe(codex.models.default);
  });

  it("keeps a Company's routing and approved models, and refuses without its key", async () => {
    const codex = await create({}, true);
    await codex.generateMemoryText!("hello");
    const [call] = calls();
    expect(call!.argv[call!.argv.indexOf("--model") + 1]).toBe("gpt-6-luna");
    expect(call!.argv).toContain('model_provider="openmaus_company"');
    expect(call!.env.SAGAX_COMPANY_API_KEY).toBe("synthetic-company-fixture");
    await codex.dispose();
    const keyless = await create({ SAGAX_COMPANY_API_KEY: "" }, true);
    await expect(keyless.generateMemoryText!("hello")).rejects.toThrow(/Company model access is unavailable/);
  });

  it("reads past Codex's banners, notices and reasoning to the answer", async () => {
    const codex = await create({ FAKE_CODEX_TEXT_MODE: "noisy", FAKE_CODEX_TEXT_REPLY: "only this" });
    await expect(codex.generateMemoryText!("hello")).resolves.toBe("only this");
  });

  it("fails with Codex's own words when the turn fails or the process dies", async () => {
    const failing = await create({ FAKE_CODEX_TEXT_MODE: "fail" });
    await expect(failing.generateMemoryText!("hello")).rejects.toThrow(/Codex background call failed: unexpected status 401/);
    await failing.dispose();
    const dying = await create({ FAKE_CODEX_TEXT_MODE: "exit" });
    await expect(dying.generateMemoryText!("hello")).rejects.toThrow(/exited 1: Error: stream disconnected/);
  });

  it("fails closed on any tool item, before its result is read", async () => {
    const codex = await create({ FAKE_CODEX_TEXT_MODE: "tool" });
    const usage = vi.fn();
    await expect(codex.generateMemoryText!("hello", { onUsage: usage })).rejects.toThrow(/tried to use a tool \(command_execution\)/);
    expect(usage).not.toHaveBeenCalled();
  });

  it("stops the process on timeout and on abort", async () => {
    const env = { ...process.env, FAKE_CODEX_TEXT_MODE: "hang", FAKE_CODEX_TEXT_LOG: log };
    const spawned: Array<ReturnType<typeof spawnCli>> = [];
    const spawn: typeof spawnCli = (...args) => {
      const child = spawnCli(...args);
      spawned.push(child);
      return child;
    };
    const base = { spawn, kill: killCliTree, cli: FAKE_CLI, env, prompt: "hello", model: "gpt-6-luna", providerArgs: [] };
    await expect(runCodexOneShot({ ...base, timeoutMs: 1_500 })).rejects.toThrow(/timed out/);
    const controller = new AbortController();
    const pending = runCodexOneShot({ ...base, options: { signal: controller.signal } });
    await vi.waitFor(() => expect(calls()).toHaveLength(2), { timeout: 10_000 });
    controller.abort();
    await expect(pending).rejects.toThrow(/aborted/);
    expect(spawned).toHaveLength(2);
    for (const child of spawned) expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
    for (const call of calls()) expect(existsSync(call.cwd)).toBe(false);
    // an already-aborted signal never starts a process
    const aborted = new AbortController();
    aborted.abort();
    await expect(runCodexOneShot({ ...base, options: { signal: aborted.signal } })).rejects.toThrow(/aborted/);
    expect(spawned).toHaveLength(2);
  }, 30_000);
});
