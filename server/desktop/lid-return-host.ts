// The conversation side of a lid-close return (#8850), from what the server
// already has: whether a conversation is still there for that person, and
// the activity rows that say what came back. Given to DesktopBridges at
// construction (server/index.ts).
import type { LidReturnHost } from "./lid-return.ts";
import { lidReturnLines } from "./lid-return-text.ts";

type Bot = { id: string };
type Host = {
  store: {
    bot(id: string): Bot | undefined;
    taskByThread(botId: string, threadId: string): unknown;
    groupByThread(threadId: string): unknown;
    appendMessage(threadId: string, message: { role: "bot"; kind: "activity"; tool: { name: string; ok: boolean } }): unknown;
  };
  languageOfPerson(person: string): string;
  botThreadReadable(bot: Bot, threadId: string, viewerId: string): boolean;
  groupVisible(group: unknown, viewerId: string): boolean;
};

export function createLidReturnHost(getHost: () => unknown): LidReturnHost {
  const host = () => getHost() as Host;
  const threadOpen: LidReturnHost["threadOpen"] = ({ person, botId, threadId }) => {
    const { store, botThreadReadable, groupVisible } = host();
    const bot = store.bot(botId);
    if (!bot) return false;
    // A room's conversation: still a room this person sees. Else the bot's
    // own conversation: still there, and still this person's to read.
    const group = store.groupByThread(threadId);
    if (group) return groupVisible(group, person);
    return Boolean(store.taskByThread(botId, threadId)) && botThreadReadable(bot, threadId, person);
  };
  return {
    threadOpen,
    announce(input) {
      if (!threadOpen(input)) return;
      const { store, languageOfPerson } = host();
      for (const line of lidReturnLines(input.report, languageOfPerson(input.person))) {
        store.appendMessage(input.threadId, { role: "bot", kind: "activity", tool: { name: line.text, ok: line.ok } });
      }
    },
  };
}
