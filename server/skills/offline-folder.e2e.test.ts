import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createComputerSharing } from "../../electron/computer-sharing.mjs";
import { launchVerificationServer } from "../../scripts/verification-server.ts";

it("opens the uploaded skill and both nested files on another device after the desktop disconnects", async () => {
  const server = await launchVerificationServer({});
  const env = { id: "fixture", origin: server.info.url, name: "Workspace" };
  const api = async <T = unknown>(path: string, body?: unknown, token?: string, method = body ? "POST" : "GET") => {
    const response = await fetch(env.origin + path, {
      method, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: { origin: env.origin, "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
    });
    expect(response.ok, `${path} returned ${response.status}`).toBe(true);
    return response.json() as Promise<T>;
  };
  async function pair(label: string): Promise<string> {
    const { code } = await api<{ code: string }>("/api/auth/pairing", { label, scopes: ["admin", "client"] });
    const { token } = await api<{ token: string }>("/api/auth/pair", { code });
    expect(typeof token).toBe("string");
    return token;
  }
  let connector: ReturnType<typeof createComputerSharing> | undefined;
  try {
    await api("/api/config", { features: { sharedComputers: true } }, undefined, "PATCH");
    const desktop = await pair("Desktop");
    const tablet = await pair("Tablet");
    const { bot } = await api<{ bot: { id: string } }>("/api/bots", { name: "Guide" });
    const root = join(server.info.dataDir, "source");
    const documents = {
      "SKILL.md": "---\nname: garden\ndescription: Garden guide\n---\nRead the notes. Lire les notes.\n",
      "fr/notes.md": "Récolte vendredi.\n",
      "en/notes.md": "Harvest on Friday.\n",
    };
    for (const dir of ["fr", "en"]) mkdirSync(join(root, dir), { recursive: true });
    for (const [path, text] of Object.entries(documents)) writeFileSync(join(root, path), text);
    connector = createComputerSharing({
      file: join(server.info.dataDir, "desktop.json"), environments: () => [env],
      enabled: async () => true, cuaConnection: async () => null,
      fetch: (url: string, init: RequestInit) => fetch(url, {
        ...init, headers: { ...init.headers, authorization: `Bearer ${desktop}` },
      }),
    });
    const folder = { id: randomUUID(), name: "garden", path: realpathSync(root), write: false };
    await connector.save(env, { folders: [folder], terminal: false, computer: false }, await connector.identity(env));
    const computers = async () => (await api<{ computers: { online: boolean }[] }>("/api/shared-computers", undefined, desktop)).computers;
    await expect.poll(computers, { timeout: 10000 }).toMatchObject([{ online: true }]);
    const files = Object.keys(documents).map(path => ({ path, data: readFileSync(join(root, path), "base64") }));
    const base = `/api/bots/${bot.id}`;
    expect(await api(base + "/skill-upload", { mode: "install", files: [{ name: "garden", files }] }, desktop))
      .toMatchObject({ installed: ["garden"], errors: [] });

    connector.revoke(env);
    await expect.poll(computers).toEqual([]);
    rmSync(root, { recursive: true });
    const editor = base + "/skills/garden/files";
    const listing = await api<{ files: { path: string }[] }>(editor, undefined, tablet);
    for (const [path, text] of Object.entries(documents)) {
      if (path !== "SKILL.md") expect(listing.files).toContainEqual(expect.objectContaining({ path }));
      expect(await api(editor + "?path=" + encodeURIComponent(path), undefined, tablet))
        .toMatchObject({ path, kind: "text", text });
    }
  } finally {
    connector?.close();
    await server.close();
  }
});
