import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { PersonalSkills } from "../skills/personal-skills.ts";
import { PersonCapabilities } from "../people/person-connections.ts";
import { OpenApiStore } from "./openapi-connector.ts";
import { installService } from "./service-install.ts";

it("builds personal tools and a reusable guide from a service description without a relay", () => {
  const root = mkdtempSync(join(tmpdir(), "service-install-"));
  try {
    const keys = () => ({ kind: "key" as const, key: Buffer.alloc(32, 23) });
    const store = new OpenApiStore(root, keys);
    const skills = new PersonalSkills(root, new PersonCapabilities(root, keys));
    const scope = { organization: true as const, principalId: "ada" };
    const spec = JSON.stringify({
      openapi: "3.0.0", info: { title: "Nimbus" }, servers: [{ url: "https://nimbus.example" }],
      paths: { "/notes": { get: { operationId: "notes" }, post: { operationId: "create" } } },
    });
    expect(installService(store, skills, scope, "ada", "nimbus", "invalid")).toHaveProperty("error");
    expect(skills.list("ada")).toHaveLength(0);
    expect(installService(store, skills, scope, "ada", "nimbus", spec)).toHaveProperty("text");
    expect(store.view(scope).baseUrl).toBe("https://nimbus.example");
    expect(store.publicOperations(scope).map(op => op.name)).toEqual(["notes", "create"]);
    const guides = skills.commands("ada");
    expect(guides).toHaveLength(1);
    expect(guides[0]?.text).toContain("openapi_notes");
    expect(guides[0]?.text).toContain("openapi_create");
    expect(skills.commands("bea")).toEqual([]);
    expect(store.publicOperations({ organization: true, principalId: "bea" })).toEqual([]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Path order is presentation only. A changed route must still preserve the existing connection.
it("accepts reordered paths but rejects changed operations", () => {
  const root = mkdtempSync(join(tmpdir(), "service-order-"));
  try {
    const keys = () => ({ kind: "key" as const, key: Buffer.alloc(32, 23) });
    const store = new OpenApiStore(root, keys);
    const skills = new PersonalSkills(root, new PersonCapabilities(root, keys));
    const scope = { organization: true as const, principalId: "ada" };
    const install = (name: string, paths: string[], summary?: string) => installService(store, skills, scope, "ada", name, JSON.stringify({
      openapi: "3.0.0", servers: [{ url: "https://nimbus.example" }],
      paths: Object.fromEntries(paths.map(path => [path, { get: { summary } }])),
    }));
    expect(install("first", ["/notes", "/tags"])).toHaveProperty("text");
    expect(install("second", ["/tags", "/notes"])).toHaveProperty("text");
    // A documentation edit must not block a new guide or replace the saved operation.
    expect(install("reworded", ["/notes", "/tags"], "Updated help")).toHaveProperty("text");
    expect(store.read(scope)?.operations[0]?.summary).toBe("GET /notes");
    expect(install("third", ["/tags", "/users"])).toHaveProperty("error");
    expect(store.publicOperations(scope).map(op => op.name)).toEqual(["get_notes", "get_tags"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// A connection created in settings can expose only part of the service.
it("mounts added operations and reports them in the same order as the guide", () => {
  const root = mkdtempSync(join(tmpdir(), "service-extension-"));
  try {
    const keys = () => ({ kind: "key" as const, key: Buffer.alloc(32, 23) });
    const store = new OpenApiStore(root, keys);
    const skills = new PersonalSkills(root, new PersonCapabilities(root, keys));
    const scope = { organization: true as const, principalId: "ada" };
    const spec = (...paths: string[]) => JSON.stringify({
      openapi: "3.0.0", servers: [{ url: "https://nimbus.example" }],
      paths: Object.fromEntries(paths.map(path => [path, { get: {} }])),
    });
    store.save(scope, spec("/notes"), { "X-Locale": "fr" });
    const result = installService(store, skills, scope, "ada", "expanded", spec("/tags", "/notes"));
    expect.soft(store.publicOperations(scope).map(op => op.name)).toEqual(["get_tags", "get_notes"]);
    expect(result).toMatchObject({ text: expect.stringContaining("openapi_get_tags, openapi_get_notes") });
    expect(skills.commands("ada")[0]?.text).toContain("openapi_get_tags");
    expect(store.read(scope)?.headers).toEqual({ "X-Locale": "fr" });
    const reordered = installService(store, skills, scope, "ada", "reordered", spec("/notes", "/tags"));
    expect(reordered).toMatchObject({ text: expect.stringContaining("openapi_get_notes, openapi_get_tags") });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
