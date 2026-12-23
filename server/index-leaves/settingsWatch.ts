/** Holds the engines' settings files as they are around each action of a confined turn [D-20261222-025], for every engine:
 * the rule is in server/workspace/engine-settings-watch.ts; here are the events it follows, the places it looks at for a
 * turn, and what the person and the bot are told when an action changed one. An ordinary turn goes through untouched. */
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { existsSync } from "node:fs";

import { tellOwnWrites } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import type { ProviderInstance, RuntimeEvent, SendTurnInput } from "../contracts.ts";
import type { TurnGuard } from "../harness/bus.ts";
import { folderPlace, homePlaces, ownPlaces, SAGAX_SETTINGS, type SettingsPlace } from "../workspace/engine-settings-files.ts";
import { reachesEngineSettings } from "../workspace/engine-settings-reach.ts";
import type { PutBack } from "../workspace/engine-settings-state.ts";
import { createSettingsWatch, nothingPutBack, type WatchedTurn } from "../workspace/engine-settings-watch.ts";
import { TASK_WORKSPACES_DIR, workspaceDir } from "../workspace/workspace.ts";

type Host = Record<string, any>;
type Env = Record<string, string | undefined>;
type Started = Extract<RuntimeEvent, { type: "item.started" }>;
const NAMED_MAX = 5;
const inside = (path: string, folder: string): boolean => path === folder || path.startsWith(folder + sep);
/** A folder and those above it an engine reads too: up to the project's own, a home or the disk. */
function foldersAbove(folder: string): string[] {
  const found: string[] = [];
  for (let at = resolve(folder); at !== resolve(homedir()); at = dirname(at)) {
    found.push(at);
    if (existsSync(join(at, ".git")) || dirname(at) === at) break;
  }
  return found;
}

/** Every environment an engine of this server starts with: its own, and the account this turn runs on. */
function environments(host: Host, access: SendTurnInput["access"]): Env[] {
  const envs: Env[] = [process.env];
  for (const { environment, config } of Object.values(host.instanceConfigs(host.cfg)) as Array<{ environment?: Env; config?: { configDir?: unknown } }>) {
    const env = { ...process.env, ...environment };
    try { envs.push(typeof config?.configDir === "string" && config.configDir.trim() ? { ...env, CLAUDE_CONFIG_DIR: host.resolveClaudeConfigDir(config.configDir, env) } : env); } catch { envs.push(env); }
  }
  if (access) {
    const { environment, claudeConfigDir, codexHome, engineHome } = access;
    envs.push({
      ...process.env, ...environment, ...(claudeConfigDir ? { CLAUDE_CONFIG_DIR: claudeConfigDir } : {}), ...(codexHome ? { CODEX_HOME: codexHome } : {}),
      ...(engineHome ? { GROK_HOME: join(engineHome, ".grok"), KIMI_CODE_HOME: engineHome, GEMINI_CLI_HOME: engineHome, PI_CODING_AGENT_DIR: engineHome } : {}),
    });
  }
  return envs;
}

/** The places looked at for a turn. */
export function watchedPlaces(host: Host, turn: { botId: string; cwd?: string; access?: SendTurnInput["access"] }): Pick<WatchedTurn, "own" | "shared" | "others"> {
  const root = workspaceDir(turn.botId);
  const cwd = resolve(turn.cwd ?? root);
  const others = new Map<string, SettingsPlace>();
  for (const place of [...environments(host, turn.access).flatMap(homePlaces), ...[...foldersAbove(root), ...foldersAbove(cwd)].map((folder) => folderPlace(folder))]) others.set(`${place.root}\0${place.files[0]?.[0]}`, place);
  return {
    own: [...ownPlaces(turn.botId), ...(cwd !== root && inside(cwd, join(TASK_WORKSPACES_DIR, turn.botId)) ? [folderPlace(cwd, true)] : [])],
    shared: [SAGAX_SETTINGS], others: [...others.values()],
  };
}

/** What the bot is told: in the running turn when its engine takes words there, else at the head of its next one. */
const botNote = (files: string, lost: boolean): string => `[Sagax: a turn started by an email or a phone message cannot change an engine's settings files, and an action of it did: ${files}. ${lost ? "They were taken out of the engine's way" : "They are back as they were"}, and the action counts as refused. Do not try another way; the person can make this change themselves.]`;

export function settingsWatchOf(getHost: () => Host): TurnGuard {
  /** The turns under way, as they were sent. */
  const sent = new Map<string, { instance?: ProviderInstance; botId: string; cwd?: string; access?: SendTurnInput["access"] }>();
  const notes = new Map<string, string>();
  /** What each ordinary turn does now: its running calls, and those that wait for the person. */
  const beside = new Map<string, { running: Map<string, Started>; asking: Set<string> }>();
  const watch = createSettingsWatch({ aside: () => join(DATA_DIR, "set-aside", new Date().toISOString().slice(0, 19).replaceAll(":", "-")), found: (threadId, put) => tell(threadId, put) });
  tellOwnWrites(watch);

  function named(botId: string | undefined, paths: readonly string[]): string {
    const roots = botId ? [join(TASK_WORKSPACES_DIR, botId), workspaceDir(botId)] : [];
    const shown = [...new Set(paths.map((path) => {
      const root = roots.find((one) => inside(path, one));
      return root ? relative(root, path) : inside(path, homedir()) ? join("~", relative(homedir(), path)) : path;
    }))];
    return [...shown.slice(0, NAMED_MAX), ...(shown.length > NAMED_MAX ? [`+${shown.length - NAMED_MAX}`] : [])].join(", ");
  }

  /** The person reads it in the conversation, the bot in its turn (`now`) or in the next one. */
  function tell(threadId: string, put: PutBack, now = false): string | null {
    if (nothingPutBack(put)) return null;
    const host = getHost();
    const turn = sent.get(threadId);
    const bot = host.store.botByThread(threadId) ?? (turn && host.store.bot(turn.botId));
    const lost = put.lost.length > 0;
    const files = named(bot?.id ?? turn?.botId, [...put.lost, ...put.back]);
    const note = botNote(files, lost);
    try {
      const words = host.serverApprovalWords(host.languageOfPerson(bot ? host.approvalOwnerId(bot, threadId) : undefined));
      const line = words.t(lost ? "approval.confined.settingsLost" : "approval.confined.settingsBack", { files });
      host.store.appendMessage(threadId, { role: "bot", kind: "activity", ...(bot && host.store.groupByThread(threadId) ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}), tool: { name: line, ok: false } });
      host.appendDecision(host.DATA_DIR, { threadId, botId: bot?.id, botName: bot?.name, tool: "engine-settings", summary: files, decision: "auto-denied", source: "confined" });
    } catch (error) { host.reportBackgroundError(error); }
    const adapter = turn?.instance?.adapter;
    if (now && adapter?.capabilities.queueing && adapter.steer) {
      void adapter.steer(threadId, note).then((outcome) => { if (outcome === "refused") notes.set(threadId, note); }, host.reportBackgroundError);
    } else notes.set(threadId, note);
    return note;
  }

  function confine(threadId: string): void {
    const botId = sent.get(threadId)?.botId ?? getHost().store.botByThread(threadId)?.id;
    if (!botId) return;
    const turn = sent.get(threadId) ?? { botId };
    sent.set(threadId, turn);
    beside.delete(threadId);
    tell(threadId, watch.confined({ threadId, botId, ...watchedPlaces(getHost(), turn) }));
    for (const other of beside.keys()) besideActs(other);
  }

  /** An ordinary turn acts, or no longer does: what it changes meanwhile is its own. */
  function besideEvent(event: RuntimeEvent): void {
    const { threadId } = event;
    if (["turn.completed", "session.exited"].includes(event.type)) return restsBeside(threadId);
    const acts = beside.get(threadId) ?? { running: new Map<string, Started>(), asking: new Set<string>() };
    if (event.type === "item.started" && event.itemType === "tool" && event.itemId) acts.running.set(event.itemId, event);
    else if (event.type === "item.completed" && event.itemType === "tool" && event.itemId) acts.running.delete(event.itemId);
    else if (event.type === "request.opened" && event.requestId && !event.questions?.length) acts.asking.add(event.requestId);
    else if (event.type === "request.resolved" && event.requestId) acts.asking.delete(event.requestId);
    else return;
    beside.set(threadId, acts);
    besideActs(threadId);
  }
  const restsBeside = (threadId: string): void => { beside.delete(threadId); watch.besideEnds(threadId); };
  function besideActs(threadId: string): void {
    const acts = beside.get(threadId);
    if (!acts || watch.idle()) return;
    if (acts.running.size > acts.asking.size) watch.besideBegins(threadId, { botId: sent.get(threadId)?.botId, plainly: [...acts.running.values()].some(plainly) });
    else watch.besideEnds(threadId);
  }
  function plainly(event: Started): boolean {
    const botId = sent.get(event.threadId)?.botId;
    if (!botId) return false;
    let args: unknown;
    try { args = JSON.parse(event.input ?? ""); } catch { /* cut, or none */ }
    return reachesEngineSettings({ tool: event.tool ?? event.title, paths: event.files, ...(event.summary ? { command: { command: event.summary } } : {}), args }, botId, getHost().isReadOnlyCommand);
  }

  /** What the guard could not do is said on the server, and never holds an event nor an ordinary turn. */
  const safely = <T>(work: () => T, otherwise: T): T => { try { return work(); } catch (error) { getHost().reportBackgroundError(error); return otherwise; } };
  const guard: TurnGuard = {
    starts(instance, input) {
      const { threadId, botId } = input;
      if (!botId || input.warmOnly) return { input, sent: () => undefined };
      sent.set(threadId, { instance, botId, cwd: input.cwd, access: input.access });
      beside.delete(threadId);
      let done = (): void => undefined;
      if (getHost().botmailConfined(threadId)) confine(threadId);
      else {
        tell(threadId, watch.over(threadId));
        tell(threadId, watch.ordinaryStarts(botId));
        // what an engine is given as it starts is Sagax's, or its own
        watch.besideBegins(threadId, { botId, plainly: false });
        done = () => { if (beside.has(threadId)) besideActs(threadId); else watch.besideEnds(threadId); };
      }
      const note = input.harnessCommand ? undefined : notes.get(threadId);
      if (note) notes.delete(threadId);
      return { input: note ? { ...input, text: `${note}\n\n${input.text}` } : input, sent: done };
    },
    asks(threadId, requestId, item) {
      if (watch.watches(threadId)) { watch.asks(threadId, requestId, item); return; }
      beside.get(threadId)?.asking.add(requestId);
      besideActs(threadId);
    },
    answers(threadId, requestId, allowed) {
      if (!watch.watches(threadId)) { if (beside.get(threadId)?.asking.delete(requestId)) besideActs(threadId); }
      else if (allowed) tell(threadId, watch.begins(threadId, { request: requestId }), true);
      else watch.refused(threadId, requestId);
    },
    passes(event) {
      const { threadId } = event;
      const asking = event.type === "request.opened" && event.requestType === "permission" && !event.questions?.length ? event : undefined;
      const asks = asking?.requestId;
      // a conversation may become confined while a turn of it runs
      if (asks && !watch.watches(threadId) && getHost().botmailConfined(threadId)) confine(threadId);
      if (!watch.watches(threadId)) { besideEvent(event); return event; }
      if (asks) guard.asks(threadId, asks, asking?.heldItemId);
      else if (event.type === "item.started" && event.itemType === "tool") tell(threadId, watch.begins(threadId, { item: event.itemId }), true);
      else if (event.type === "item.completed" && event.itemType === "tool") {
        const note = tell(threadId, watch.ends(threadId, event.itemId), true);
        for (const other of beside.keys()) besideActs(other);
        if (note) return { ...event, ok: false, output: note };
      } else if (event.type === "turn.completed" || event.type === "session.exited" || (event.type === "runtime.error" && event.terminal)) tell(threadId, watch.over(threadId));
      return event;
    },
  };
  return {
    starts(instance, input) {
      // a confined turn that cannot be watched does not start
      return getHost().botmailConfined(input.threadId) ? guard.starts(instance, input) : safely(() => guard.starts(instance, input), { input, sent: () => undefined });
    },
    asks: (threadId, requestId, item) => safely(() => { guard.asks(threadId, requestId, item); }, undefined),
    answers: (threadId, requestId, allowed) => safely(() => { guard.answers(threadId, requestId, allowed); }, undefined),
    passes: (event) => safely(() => guard.passes(event), event),
  };
}
