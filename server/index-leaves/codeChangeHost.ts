import { isAbsolute, join } from "node:path";
import { matchOwnerRule } from "../approvals/owner-approval.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { BotRecord, Store } from "../store.ts";
import { insideFolderRoots } from "../people/member-folders.ts";
import { reviewCustomRules } from "../rules/custom-rules-review.ts";
import type { CodeChangeScope } from "../widgets/code-change.ts";
import type { Surface } from "../../shared/surface.ts";

interface Host {
  store: Pick<Store, "taskByThread" | "groupByThread">;
  TASK_WORKSPACES_DIR: string;
  IDENTITY: { kind: string };
  memberFolderRoots(principal: string): string[];
  ownerApprovals: { rulesOf(principal: string, botId: string): Parameters<typeof matchOwnerRule>[0] };
  customRules: { rulesOf(principal: string, botId: string): Parameters<typeof reviewCustomRules>[0] };
  ruleProductsOf(botId: string): Parameters<typeof reviewCustomRules>[4];
  serverHome(): string;
  delegatedRequest(): unknown;
  isBotActSession(session: Extract<RequestAuth, { kind: "session" }>["session"]): boolean;
  actorPrincipalId(auth: RequestAuth): string;
  localPrincipalId(): string;
  turnSpeakerPrincipals: { get(threadId: string): string | undefined };
  computerSelectionTurns: ReadonlyMap<string, { selected?: Surface; mounted?: Surface }>;
  isInternalTurn(threadId: string): boolean;
}

export function createCodeChangeHost(getHost: () => Host) {
  /** The folder pinned for the turn, or the task's own default. */
  function threadFolderForSkills(bot: BotRecord, threadId: string): string | null {
    const { store, TASK_WORKSPACES_DIR } = getHost();
    const task = store.taskByThread(bot.id, threadId);
    if (task && "cwd" in task && task.cwd !== undefined) return task.cwd;
    return bot.cwd ?? join(TASK_WORKSPACES_DIR, bot.id, threadId);
  }

  function codeChangeScope(bot: BotRecord, threadId: string, principal: string | undefined): CodeChangeScope | undefined {
    const host = getHost();
    if (!principal || !host.store.taskByThread(bot.id, threadId) || host.store.groupByThread(threadId)) return undefined;
    const root = threadFolderForSkills(bot, threadId);
    if (!root || !isAbsolute(root) || (host.IDENTITY.kind === "perspicax" && !insideFolderRoots(root, host.memberFolderRoots(principal)))) return undefined;
    return { principal, root, refuse: (path) => {
      const call = {
        tool: "Edit", summary: "Apply a proposed code change",
        input: JSON.stringify({ path, file_path: path }), hints: { readOnly: false },
      };
      const custom = reviewCustomRules(host.customRules.rulesOf(principal, bot.id), call, bot.id, host.serverHome(), host.ruleProductsOf(bot.id));
      const rule = matchOwnerRule(host.ownerApprovals.rulesOf(principal, bot.id), { ...call, ownerId: principal, botId: bot.id, cwd: root });
      return custom.decision.kind === "deny" || rule?.behavior === "deny";
    } };
  }

  function codeChangeScopeForTurn(bot: BotRecord, threadId: string) {
    const host = getHost();
    const placement = host.computerSelectionTurns.get(threadId);
    const surface = placement?.selected ?? placement?.mounted;
    if ((surface && surface !== "local") || host.isInternalTurn(threadId)) return undefined;
    return codeChangeScope(bot, threadId, host.IDENTITY.kind === "perspicax" ? host.turnSpeakerPrincipals.get(threadId) : host.localPrincipalId());
  }

  function codeChangePrincipal(auth: RequestAuth): string | undefined {
    const host = getHost();
    if (host.delegatedRequest() || (auth.kind === "session" && (auth.session.ephemeral || host.isBotActSession(auth.session)))) return undefined;
    return host.IDENTITY.kind === "perspicax" ? host.actorPrincipalId(auth) : host.localPrincipalId();
  }

  return { threadFolderForSkills, codeChangeScopeForTurn, codeChangeScope, codeChangePrincipal };
}
