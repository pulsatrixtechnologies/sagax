/** The private page actions' wiring (#3413 lot 7, D-20261209-043), moved out of
 * server/index.ts: the person's own Perspicax session, the held confirmation
 * card, and the publication check of the declared actions. */
import type { PageAction } from "../../shared/page-actions.ts";
import { checkPageActionCatalog } from "../pages/page-action-perspicax.ts";
import type { BotRecord } from "../store.ts";
import type { PerspicaxMcp } from "../perspicax/perspicax-mcp.ts";
import type { PageActionTransport } from "../routes/page-actions.ts";

type Viewer = Parameters<NonNullable<PageActionTransport["confirm"]>>[0];

export interface PageActionsHostDeps {
  dataDir: string;
  mcp: () => PerspicaxMcp | null;
  bot: (viewer: Viewer) => BotRecord | undefined;
  thread: (botId: string) => string | undefined;
  hold: (card: { botId: string; threadId: string; tool: string; summary: string; fingerprint: string; toolInput: string }) => ReturnType<NonNullable<PageActionTransport["confirm"]>>;
  invalidate: (pageId: string, person: string) => void;
}

export function pageActionsHost(deps: PageActionsHostDeps): PageActionTransport & { dataDir: string; invalidate(pageId: string, person: string): void } {
  return {
    dataDir: deps.dataDir,
    session: (person, botId, work, confirm) => deps.mcp()?.withRoutineSession(person, botId, AbortSignal.timeout(120_000), work, "session", confirm) ?? Promise.resolve(null),
    confirm: (viewer, { tool, summary, fingerprint, args }) => {
      const bot = deps.bot(viewer);
      return bot ? deps.hold({ botId: bot.id, threadId: deps.thread(bot.id) ?? bot.threadId, tool, summary, fingerprint, toolInput: args }) : Promise.resolve("deny");
    },
    invalidate: deps.invalidate,
  };
}

export const validatePageActions = (mcp: () => PerspicaxMcp | null) => async (person: string, botId: string, actions: readonly PageAction[]) =>
  !!(person && await mcp()?.withRoutineSession(person, botId, AbortSignal.timeout(20_000), (session) => checkPageActionCatalog(session, actions), "session").catch(() => false));

/** The reader's own Primary Bot (else their first visible bot): the one whose
 * engine answers a page's model question and whose level a page's change follows. */
export function pageReaderBotOf(store: { primaryBotOf(owner: string): BotRecord | undefined; bots: readonly BotRecord[] }, ownerOf: (bot: BotRecord) => string, viewer: { principalId?: string; computerOwner?: boolean }): BotRecord | undefined {
  const owner = viewer.computerOwner ? "" : (viewer.principalId ?? "").trim().toLowerCase();
  if (!viewer.computerOwner && !owner) return undefined;
  return store.primaryBotOf(owner) ?? store.bots.find((candidate) => !candidate.hidden && ownerOf(candidate) === owner);
}

/** Drawing proposals run without tools, on the requesting editor's own bot. */
export function pageDrawingBot(
  readerBot: (viewer: { principalId?: string; computerOwner: boolean }) => BotRecord | undefined,
  engineFor: (id: string, purpose: string) => {
    generateText(prompt: string, options: { noThinking: boolean; signal: AbortSignal }): Promise<string>;
  } | null,
) {
  return (viewer: { principalId?: string; computerOwner: boolean }) => {
    const bot = readerBot(viewer);
    if (!bot) return;
    return {
      name: bot.name,
      async ask(prompt: string) {
        const engine = engineFor(bot.id, "page-model");
        if (!engine) throw new Error("No drawing model");
        return engine.generateText(prompt, { noThinking: true, signal: AbortSignal.timeout(60000) });
      },
    };
  };
}
