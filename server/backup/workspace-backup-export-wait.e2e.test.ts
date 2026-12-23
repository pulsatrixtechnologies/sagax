// The real server's own `exclusive` (server/index.ts): an export asked while a write is open.
import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { expect, it } from "vitest";
import { launchBackupFixture } from "../../scripts/verify/dev/verify-workspace-backup.ts";

const PASSWORD = "fixture-backup-password-only";
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

it("waits for an open write, then makes one archive with what it wrote", async () => {
  const fixture = await launchBackupFixture();
  const { url } = fixture.info;
  const call = async (method: string, path: string, body?: unknown) => {
    // Its connection closes: access is checked again later from a request long answered.
    const response = await fetch(`${url}${path}`, { method, headers: { "content-type": "application/json", connection: "close" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() as Record<string, any> };
  };
  try {
    const made = await call("POST", "/api/bots", { name: "Ada" });
    const payload = Buffer.from(JSON.stringify({ soul: "The last version." }));
    const write = request(`${url}/api/bots/${made.body.bot.id}/profile`, { method: "PATCH", headers: { "content-type": "application/json", "content-length": String(payload.length) } });
    const written = new Promise<number>((resolve, reject) => {
      write.on("response", (response) => { response.resume(); response.on("end", () => resolve(response.statusCode!)); });
      write.on("error", reject);
    });
    write.write(payload.subarray(0, 5));
    await pause(500);

    const job = `/api/workspace-backup/export-jobs/${randomUUID()}`;
    expect(await call("POST", job, { password: PASSWORD })).toMatchObject({ status: 202, body: { state: "waiting" } });
    await pause(1_000);
    expect((await call("GET", job)).body).toEqual({ state: "waiting" });
    // The desktop gives a job up with a DELETE that names no content type.
    const given = `/api/workspace-backup/export-jobs/${randomUUID()}`;
    expect((await call("POST", given, { password: PASSWORD, purpose: "cloud" })).status).toBe(202);
    expect((await fetch(`${url}${given}`, { method: "DELETE" })).status).toBe(200);
    expect((await call("GET", given)).status).toBe(404);
    write.end(payload.subarray(5));
    expect(await written).toBe(200);
    await expect.poll(async () => (await call("GET", job)).body.state, { timeout: 30_000, interval: 250 }).toBe("ready");
    const ready = (await call("GET", job)).body;
    const archive = await fetch(`${url}/api/workspace-backup/download/${ready.id}`);
    expect(archive.status).toBe(200);
    expect((await archive.arrayBuffer()).byteLength).toBe(ready.bytes);
  } finally { await fixture.close(); }
}, 150_000);
