import { build } from "esbuild";
import { expect, it, vi } from "vitest";

it("keeps the calls entry independent of server storage and registration", async () => {
  const { metafile } = await build({
    entryPoints: ["business/server/outbound/index.ts"], bundle: true, platform: "node",
    format: "esm", packages: "external", write: false, metafile: true,
  });
  const modules = Object.keys(metafile.inputs).filter(path => path.startsWith("server/"));
  expect(modules).not.toContain("server/messages/message-db.ts");
  expect(modules).not.toContain("server/encryption/content-at-rest.ts");
  expect(modules).not.toContain("server/content-export.ts");
  expect(modules).not.toContain("server/rules/custom-rules-store.ts");
  expect(modules).not.toContain("server/outbound-features.ts");
});

it("flushes deferred writes registered by a separately loaded copy", async () => {
  const core = await import("./atomic.ts");
  vi.resetModules();
  const layer = await import("./atomic.ts");
  expect(layer.OwnedFile).not.toBe(core.OwnedFile);
  const write = vi.fn();
  const file = new layer.OwnedFile("demo-deferred-file", {}, { read: () => "", write });
  try {
    file.writeSoon(() => "latest");
    core.flushOwnedFilesSync();
    expect(write).toHaveBeenCalledWith("latest");
  } finally { file.close(); }
});
