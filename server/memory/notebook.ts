import type { PersonSettingsStore } from "../people/person-settings.ts";
import type { RemoteMcpClient } from "../mcp/mcp-http.ts";

interface Link {
  name: string;
  addedAt: number;
  connect(): Promise<RemoteMcpClient>;
}

function same(left: Pick<Link, "name" | "addedAt"> | null | undefined, right: Link) {
  return left?.name === right.name && left.addedAt === right.addedAt;
}

/** No cached account or client. Removing or replacing a connection revokes the
 * choice even when the next connection has the same display name. */
export class Notebook {
  private readonly probes = new Map<string, symbol>();
  private readonly settings: PersonSettingsStore;
  private readonly link: (person: string) => Link | null;
  private readonly owner: (bot: string, thread: string) => string | null;

  constructor(settings: PersonSettingsStore, link: Notebook["link"], owner: Notebook["owner"]) {
    this.settings = settings;
    this.link = link;
    this.owner = owner;
  }

  async choice(person: string, external?: boolean): Promise<{ name: string | null; external: boolean; failed: boolean }> {
    const link = this.link(person);
    if (!link || external === false) {
      this.probes.delete(person);
      if (this.settings.get(person).notebook) this.settings.setNotebook(person);
      return { name: link?.name ?? null, external: false, failed: false };
    }
    const saved = this.settings.get(person).notebook;
    if (external === undefined && (!same(saved, link) || saved?.failed)) {
      return { name: link.name, external: false, failed: same(saved, link) && !!saved?.failed };
    }
    const probe = Symbol();
    this.probes.set(person, probe);
    const ok = await this.exchange(person, link, () => true).catch(() => null);
    if (this.probes.get(person) !== probe) {
      const current = this.settings.get(person).notebook;
      return { name: link.name, external: same(current, link) && !current?.failed, failed: same(current, link) && !!current?.failed };
    }
    this.probes.delete(person);
    if (!same(this.link(person), link)) return this.choice(person, false);
    if (external || !ok) this.settings.setNotebook(person, { name: link.name, addedAt: link.addedAt, failed: !ok });
    return { name: link.name, external: !!ok, failed: !ok };
  }

  async retain(bot: string, thread: string, content: string) {
    return (await this.call(bot, thread, "retain", { content })) !== null;
  }

  recall(bot: string, thread: string, query: string) {
    return this.call(bot, thread, "recall", { query });
  }

  private async call(bot: string, thread: string, name: string, args: Record<string, string>) {
    try {
      const person = this.owner(bot, thread);
      if (!person) return null;
      const saved = this.settings.get(person).notebook;
      if (!saved || saved.failed) return null;
      const link = this.link(person);
      if (!link || !same(saved, link)) return null;
      const current = () => {
        const now = this.settings.get(person).notebook;
        return this.owner(bot, thread) === person && same(now, link) && !now?.failed && same(this.link(person), link);
      };
      try {
        return await this.exchange(person, link, async (client, signal) => {
          if (!current()) return null;
          const reply = await client.request("tools/call", { name, arguments: args }, signal) as {
            isError?: boolean; content: { type: string; text?: string }[];
          };
          if (reply.isError || !Array.isArray(reply.content)) throw Error();
          return current() ? reply.content.filter(item => item.type === "text").map(item => item.text).join("\n") : null;
        });
      } catch {
        if (current()) this.settings.setNotebook(person, { ...saved, failed: true });
      }
    } catch {
      // The local memory must still work when personal settings are unavailable.
    }
    return null;
  }

  private async exchange<T>(person: string, link: Link, use: (client: RemoteMcpClient, signal: AbortSignal) => T) {
    const signal = AbortSignal.timeout(5000);
    const client = await link.connect();
    try {
      if (!same(this.link(person), link)) throw Error();
      await client.initialize("Sagax", signal);
      const { tools } = await client.request("tools/list", {}, signal) as { tools: { name: string }[] };
      if (!["retain", "recall"].every(name => tools.some(tool => tool.name === name))) throw Error();
      return await use(client, signal);
    } finally {
      await client.close().catch(() => {});
    }
  }
}
