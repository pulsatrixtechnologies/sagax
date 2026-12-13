// The first-reply title, outside server/index.ts so that file stays under
// its line pin. The model is the owner-aware summary writer: the list that
// owner already sees, or the bot's own model when none is chosen.
import { setTitleAfterReplySettler, settleTitleAfterReply } from "../threads/title-after-reply.ts";
import { resolveTitleChoice, titleEngineFor, type TitleHost } from "../threads/owner-title-writer.ts";

export function installTitleAfterReply(getHost: () => TitleHost): void {
  setTitleAfterReplySettler((job) => {
    const host = getHost();
    void settleTitleAfterReply(job, {
      titlesEnabled: () => host.personalFeatureOn(
        "llmThreadTitles",
        host.llmThreadTitlesEnabled(host.cfg),
        host.vaultPrincipalForThread(job.threadId),
      ),
      currentTitle: () => job.groupId
        ? host.store.groupTaskByThread(job.groupId, job.threadId)?.title
        : host.store.taskByThread(job.botId, job.threadId)?.title,
      writer: () => resolveTitleChoice(host, job.botId),
      generate: async (choice, excerpt) => {
        const bot = host.store.bot(job.botId);
        if (!bot) return null;
        const engine = titleEngineFor(host, bot, choice);
        if (!engine?.generateText) return null;
        return host.generateThreadTitle(engine, excerpt, "first-reply");
      },
      write: (title) => {
        if (job.groupId) host.store.retitleGroupTask(job.groupId, job.threadId, job.snippet, title);
        else host.store.retitleTask(job.botId, job.threadId, job.snippet, title);
      },
    });
  });
}
