import { createHash } from "node:crypto";

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Skill files stay on the connection that advertised them. Never fetch their URIs directly. */
export async function serverSkills(capabilities: unknown, request: (method: string, params: Record<string, unknown>) => Promise<unknown>): Promise<string[]> {
  if (!record(capabilities) || !record(capabilities.extensions) || !capabilities.extensions["io.modelcontextprotocol/skills"]) return [];
  const guides: string[] = [];
  const seen = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await request("skills/list", cursor ? { cursor } : {});
    if (!record(page) || !Array.isArray(page.skills)) break;
    for (const entry of page.skills) {
      if (!record(entry) || typeof entry.uri !== "string" || !entry.uri.endsWith("/SKILL.md") || seen.has(entry.uri)) continue;
      const uri = entry.uri;
      seen.add(uri);
      const result = await request("resources/read", { uri }).catch(() => null);
      if (!record(result) || !Array.isArray(result.contents)) continue;
      const file = result.contents.find(item => record(item) && item.uri === uri);
      if (!record(file)) continue;
      const text = typeof file.text === "string" ? file.text : typeof file.blob === "string" ? Buffer.from(file.blob, "base64").toString() : "";
      const manifest = Array.isArray(entry.resources) ? entry.resources.find(item => record(item) && item.uri === uri) : undefined;
      if (manifest?.digest && manifest.digest !== "sha256:" + createHash("sha256").update(text).digest("hex")) continue;
      if (text.trim()) guides.push(text);
    }
    if (typeof page.nextCursor !== "string" || !page.nextCursor || cursors.has(page.nextCursor)) break;
    cursor = page.nextCursor;
    cursors.add(cursor);
  } while (cursor);
  return guides;
}
