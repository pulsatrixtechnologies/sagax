import { isObject } from "./mcp-relay-protocol.ts";

/** #4250: one resource the person can watch: a URI, or a URI template
 * whose `{...}` parts the person fills in. */
export interface WatchableResource {
  uri: string;
  name?: string;
  template?: true;
}

/** The watchable resources of a `resources/list` and a
 * `resources/templates/list` answer: perspicax:// only, at most 100. */
export function watchableFrom(listed: unknown, templates: unknown): WatchableResource[] {
  const out: WatchableResource[] = [];
  const seen = new Set<string>();
  const add = (uri: unknown, name: unknown, template: boolean) => {
    if (typeof uri !== "string" || !/^perspicax:\/\/\S{1,188}$/i.test(uri) || seen.has(uri) || out.length >= 100) return;
    seen.add(uri);
    const label = typeof name === "string" ? name.replace(/\p{Cc}+/gu, " ").trim().slice(0, 120) : "";
    out.push({ uri, ...(label ? { name: label } : {}), ...(template ? { template: true as const } : {}) });
  };
  const result = (body: unknown) => isObject(body) && isObject(body.result) ? body.result : null;
  const resources = result(listed)?.resources;
  if (Array.isArray(resources)) for (const entry of resources) if (isObject(entry)) add(entry.uri, entry.name ?? entry.title, false);
  const shapes = result(templates)?.resourceTemplates;
  if (Array.isArray(shapes)) for (const entry of shapes) if (isObject(entry)) add(entry.uriTemplate, entry.name ?? entry.title, true);
  return out;
}
