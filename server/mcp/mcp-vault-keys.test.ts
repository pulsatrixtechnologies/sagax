// #8623: an MCP server key lives only in the vault; the config holds a
// "vault:<item id>" pointer, read from the vault when the server starts or
// is called. Deleting the credential turns the key off with one message.
import { afterEach, describe, expect, it, vi } from "vitest";

import { customMcpServers } from "../config.ts";
import { parseMcpServerMutation, parseStoredMcpServer } from "./mcp-registry.ts";
import { isVaultKeyPointer, resolveVaultKeyValues, vaultKeyOffMessage } from "./mcp-vault-keys.ts";

const ITEM = "a1b2c3d4e5f6a7b8c9d0e1f2";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("vault key pointers (#8623)", () => {
  it("recognises a well-formed pointer and mounts other values literally", () => {
    expect(isVaultKeyPointer(`vault:${ITEM}`)).toBe(true);
    expect(isVaultKeyPointer("vault:nope")).toBe(false);
    expect(isVaultKeyPointer("plain value")).toBe(false);
    const parsed = parseStoredMcpServer("notes", { command: "npx", env: { NOTES_TOKEN: `vault:${ITEM}` } });
    expect(parsed.ok).toBe(true);
    const bad = parseStoredMcpServer("notes", { command: "npx", env: { NOTES_TOKEN: "vault:nope" } });
    expect(bad.ok).toBe(true);
    const badHeader = parseStoredMcpServer("docs", { type: "http", url: "https://example.com/mcp", headers: { Authorization: "vault:short" } });
    expect(badHeader.ok).toBe(true);
    const read = vi.fn();
    const env = { KEY: "vault:secret/data/app#token" };
    expect(customMcpServers({ mcpServers: { demo: { command: "node", env } } } as never, undefined, undefined, { read }).demo).toMatchObject({ env });
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps a pointer through a mutation that keeps the saved value", () => {
    const saved = parseMcpServerMutation("notes", { command: "npx", env: { NOTES_TOKEN: `vault:${ITEM}` } });
    expect(saved.ok).toBe(true);
    const kept = parseMcpServerMutation("notes", { command: "npx", env: { NOTES_TOKEN: true } }, saved.ok ? saved.server : undefined);
    expect(kept.ok && "env" in kept.server ? kept.server.env : {}).toEqual({ NOTES_TOKEN: `vault:${ITEM}` });
  });

  it("reads the key from the vault at the mount, never from config", () => {
    const cfg = { mcpServers: { notes: { command: "npx", env: { NOTES_TOKEN: `vault:${ITEM}` } } } } as never;
    const read = vi.fn(() => "the-key");
    const mounted = customMcpServers(cfg, undefined, undefined, { read });
    expect(read).toHaveBeenCalledWith(ITEM);
    expect(mounted.notes).toMatchObject({ command: "npx", env: { NOTES_TOKEN: "the-key" } });
  });

  it("turns a deleted credential's key off with one message and keeps the server", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const cfg = {
      mcpServers: {
        notes: { command: "npx", env: { NOTES_TOKEN: `vault:${ITEM}` } },
        docs: { type: "http", url: "https://example.com/mcp", headers: { Authorization: `vault:${ITEM}` } },
      },
    } as never;
    const mounted = customMcpServers(cfg, undefined, undefined, { read: () => null });
    expect(mounted.notes).toMatchObject({ command: "npx", env: {} });
    expect(mounted.docs).toMatchObject({ url: "https://example.com/mcp", headers: {} });
    const off = warn.mock.calls.map((call) => String(call[0]));
    expect(off).toContain(vaultKeyOffMessage("notes", "NOTES_TOKEN"));
    expect(off).toContain(vaultKeyOffMessage("docs", "Authorization"));
    // the same key never says so twice: the loop reads the config often
    customMcpServers(cfg, undefined, undefined, { read: () => null });
    expect(warn.mock.calls.filter((call) => String(call[0]).includes("NOTES_TOKEN"))).toHaveLength(1);
  });

  it("resolveVaultKeyValues keeps plain values and lists what went missing", () => {
    const resolved = resolveVaultKeyValues({ PLAIN: "abc", GONE: `vault:${ITEM}` }, () => null);
    expect(resolved.values).toEqual({ PLAIN: "abc" });
    expect(resolved.missing).toEqual(["GONE"]);
    expect(resolveVaultKeyValues(undefined, undefined)).toEqual({ values: {}, missing: [] });
  });
});
