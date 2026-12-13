import { mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openMessageFile, messageFileTarget } from "../messages/message-file.ts";
import { saveLongResult, isResultLink } from "./long-result.ts";

it("offers a short extract and a private file only for long text inside the bot workspace", async () => {
  const root = mkdtempSync(join(tmpdir(), "garden-"));
  const outside = root + ".txt";
  try {
    expect(saveLongResult(root, "Iris")).toBeUndefined();
    const full = "Fern ".repeat(12_000);
    const result = saveLongResult(root, [{ type: "text", text: full }])!;
    expect(result.text.length).toBeLessThan(600);
    expect(result.text).toContain("Fern");
    expect(messageFileTarget(result.text, result.href)).toBe(result.href);
    expect(isResultLink(result.href)).toBe(true);
    const file = await openMessageFile(result.href, [root]);
    try { expect(readFileSync(file.handle.fd, "utf8")).toBe(full); }
    finally { await file.handle.close(); }
    unlinkSync(join(root, result.href));
    await expect(openMessageFile(result.href, [root])).rejects.toMatchObject({ status: 404 });
    writeFileSync(outside, "Iris");
    symlinkSync(outside, join(root, result.href));
    await expect(openMessageFile(result.href, [root])).rejects.toMatchObject({ status: 403 });
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { force: true });
  }
});
