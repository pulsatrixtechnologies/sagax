// A Telegram group linked to one team (#9801), with the person's own bot of
// "Reach me" (./telegram.ts polls it). The person asks for a link for a room
// they may post in, adds their bot to the Telegram group with it, and Telegram
// sends `/start <one-time code>` there. From then on that group's text
// messages are written into that room's conversation; they start no turn and
// answer no card. Every other group is dropped unread. A Telegram group has
// one team per person. BotFather's privacy mode must be off (or the bot an
// admin of the group) for Telegram to hand it the ordinary messages.
import { randomBytes } from "node:crypto";

import { outsideText, outsideWriter } from "../../shared/outside-line.ts";
import type { Message } from "../store.ts";
import type { ReachMeStore, ReachTelegramLink } from "./store.ts";

export const TELEGRAM_GROUP_LINK_TTL_MS = 15 * 60_000;

/** The teams as the person may use them right now. */
export interface TelegramTeams {
  /** Whether that bot still exists: a deleted bot's groups are no longer heard. */
  has(botId: string): boolean;
  find(person: string, teamId: string): { name: string; threadId: string } | null;
  /** `author` is the writer's name as Telegram gives it. */
  post(threadId: string, line: { author: string; text: string; sendId: string }): void;
}

type Room = { id: string; name: string; threadId: string; dm?: boolean; peopleDm?: boolean; archivedAt?: number };

/** A team is a room: not a pair of bots, not two people's conversation. */
export function telegramTeamRooms<R extends Room>(deps: {
  store: {
    group(id: string): R | undefined;
    messagesFor(threadId: string): ReadonlyArray<Pick<Message, "sendId">>;
    appendMessage(threadId: string, message: Omit<Message, "id" | "at">): unknown;
  };
  bot(botId: string): boolean;
  mayPost(room: R, person: string): boolean;
}): TelegramTeams {
  return {
    has: (botId) => deps.bot(botId),
    find(person, teamId) {
      const room = deps.store.group(teamId);
      if (!room || room.dm || room.peopleDm || room.archivedAt || !deps.mayPost(room, person)) return null;
      return { name: room.name, threadId: room.threadId };
    },
    post(threadId, line) {
      // Telegram hands an update again after a restart
      if (deps.store.messagesFor(threadId).some((message) => message.sendId === line.sendId)) return;
      deps.store.appendMessage(threadId, { role: "outside", kind: "text", text: outsideText(line.text), sender: { name: outsideWriter(line.author) }, sendId: line.sendId });
    },
  };
}

export interface TelegramGroupMessage {
  message_id?: number;
  chat: { id: number; type: string; title?: string };
  from?: { id?: number; first_name?: string; last_name?: string };
  text?: string;
  /** Telegram made the group a supergroup: it goes on under this id. */
  migrate_to_chat_id?: number;
}

export class TelegramGroups {
  private readonly deps: { settings: ReachMeStore; teams: TelegramTeams; language(person: string): "fr" | "en"; now(): number; wake(): void };

  constructor(deps: TelegramGroups["deps"]) {
    this.deps = deps;
  }

  // Only a group where the paired person was seen, never an arbitrary
  // chat that happened to send the bot a message.
  observe(person: string, botId: string, message: TelegramGroupMessage) {
    const link = this.deps.settings.telegram(person, botId);
    const { id: chatId, title } = message.chat;
    if (!link?.chatId || message.from?.id !== link.chatId || !title?.trim()) return;
    const known = link.availableGroups ?? [];
    if (known.some(group => group.chatId === chatId && group.title === title)) return;
    this.deps.settings.setTelegram(person, botId, { ...link, availableGroups: [...known.filter(group => group.chatId !== chatId), { chatId, title }] });
  }

  entries(person: string, team: string) {
    if (!this.deps.teams.find(person, team)) return [];
    return this.deps.settings.telegramLinks().filter(entry =>
      entry.person === person.trim().toLowerCase() && entry.link.chatId !== undefined && this.deps.teams.has(entry.botId));
  }

  choices(person: string, team: string) {
    const entries = this.entries(person, team);
    // Prefer a live binding over cached discoveries, including when two
    // personal bots have seen the same group.
    const seen = new Set<number>();
    const result: Array<{ botId: string; chatId: number; title: string; linked: boolean }> = [];
    for (const { botId, link } of entries) {
      for (const { chatId, teamId, title } of link.groups ?? []) {
        if (teamId === team && !seen.has(chatId)) result.push({ botId, chatId, title, linked: true });
        seen.add(chatId);
      }
    }
    for (const { botId, link } of entries) {
      for (const { chatId, title } of link.availableGroups ?? []) {
        if (!seen.has(chatId)) result.push({ botId, chatId, title, linked: false });
        seen.add(chatId);
      }
    }
    return result;
  }

  choose(person: string, team: string, botId: string, chatId: number) {
    const choice = this.choices(person, team).find(group => group.botId === botId && group.chatId === chatId);
    if (!choice) return false;
    for (const entry of this.entries(person, team)) {
      const groups = (entry.link.groups ?? []).filter(group => group.teamId !== team);
      if (entry.botId === botId) groups.push({ chatId, title: choice.title, teamId: team });
      const pending = entry.link.groupLink;
      this.deps.settings.setTelegram(person, entry.botId, { ...entry.link, groups, groupLink: pending?.teamId === team ? undefined : pending });
    }
    this.deps.wake();
    return true;
  }

  /** A link that adds the person's bot to a Telegram group, for one team. */
  link(person: string, botId: string, teamId: string): { ok: true; link: string } | { ok: false; status: number; error: string } {
    const link = this.deps.settings.telegram(person, botId);
    if (link?.chatId === undefined) return { ok: false, status: 409, error: "Connect your own Telegram bot first." };
    if (!this.deps.teams.find(person, teamId)) return { ok: false, status: 404, error: "No such team, or you may not post in it." };
    const code = randomBytes(9).toString("base64url");
    this.deps.settings.setTelegram(person, botId, { ...link, groupLink: { code, teamId, expiresAt: this.deps.now() + TELEGRAM_GROUP_LINK_TTL_MS } });
    this.deps.wake();
    return { ok: true, link: `https://t.me/${link.username}?startgroup=${code}` };
  }

  unlink(person: string, botId: string, teamId: string): void {
    const link = this.deps.settings.telegram(person, botId);
    if (!link) return;
    this.deps.settings.setTelegram(person, botId, { ...link, groups: link.groups?.filter((group) => group.teamId !== teamId), groupLink: link.groupLink?.teamId === teamId ? undefined : link.groupLink });
  }

  list(person: string, link: ReachTelegramLink): Array<{ team: string; name: string; title: string }> {
    return (link.groups ?? []).map((group) => ({ team: group.teamId, name: this.deps.teams.find(person, group.teamId)?.name ?? "", title: group.title }));
  }

  /** Whether the poller has a group to hear for this link. */
  waits(botId: string, link: ReachTelegramLink): boolean {
    if (!this.deps.teams.has(botId)) return false;
    return Boolean(link.groups?.length) || (link.groupLink?.expiresAt ?? 0) > this.deps.now();
  }

  /** One message of a group, from any of the person's bots. */
  async receive(person: string, message: TelegramGroupMessage, say: (text: string) => Promise<unknown>): Promise<void> {
    const chatId = message.chat.id;
    const links = this.deps.settings.telegramLinks().filter((entry) => entry.person === person.trim().toLowerCase() && this.deps.teams.has(entry.botId));
    if (typeof message.migrate_to_chat_id === "number") {
      for (const { botId, link } of links) {
        if (!link.groups?.some((group) => group.chatId === chatId)) continue;
        this.deps.settings.setTelegram(person, botId, { ...link, groups: link.groups.map((group) => group.chatId === chatId ? { ...group, chatId: message.migrate_to_chat_id! } : group) });
      }
      return;
    }
    const text = message.text ?? "";
    if (!text) return;
    const code = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{6,64})\s*$/.exec(text.trim())?.[1];
    const asked = code ? links.find(({ link }) => link.groupLink?.code === code && link.groupLink.expiresAt > this.deps.now()) : undefined;
    if (asked) {
      const { teamId } = asked.link.groupLink!;
      const team = this.deps.teams.find(person, teamId);
      if (!team) return;
      for (const { botId, link } of links) {
        const kept = link.groups?.filter((group) => group.chatId !== chatId) ?? [];
        if (botId === asked.botId) {
          this.deps.settings.setTelegram(person, botId, { ...link, groups: [...kept, { chatId, teamId, title: message.chat.title ?? "" }], groupLink: undefined });
        } else if (kept.length !== (link.groups?.length ?? 0)) {
          this.deps.settings.setTelegram(person, botId, { ...link, groups: kept });
        }
      }
      await say(this.deps.language(person) === "fr"
        ? `Ce groupe est lié à l'équipe « ${team.name} » dans Sagax. Les messages écrits ici arrivent dans sa conversation.`
        : `This group is linked to the team "${team.name}" in Sagax. Messages written here arrive in its conversation.`);
      return;
    }
    // the linking command itself, seen again by another of the person's bots
    if (/^\/start(@\w+)?(\s|$)/.test(text)) return;
    const linked = links.flatMap(({ link }) => link.groups ?? []).find((group) => group.chatId === chatId);
    const team = linked && this.deps.teams.find(person, linked.teamId);
    if (!team) return;
    const name = [message.from?.first_name, message.from?.last_name].filter(Boolean).join(" ");
    this.deps.teams.post(team.threadId, { author: name, text, sendId: `telegram:${chatId}:${message.message_id}` });
  }
}
