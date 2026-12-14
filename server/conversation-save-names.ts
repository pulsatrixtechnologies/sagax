type SavedTask = { threadId: string; modelSelection?: unknown };
type TaskList = { tasks?: readonly SavedTask[] };

/** Only `true` is a pin. false/undefined must not land in bots.json or groups.json. */
export function persistedPin<T extends { pinned?: boolean }>(task: T): T {
  if (task.pinned === true) return task;
  if (!("pinned" in task)) return task;
  const { pinned: _pinned, ...rest } = task;
  return rest as T;
}

type BotTask = { threadId: string; busy?: unknown; activity?: unknown; turnStartedAt?: unknown; pinned?: boolean };

export function persistedBotTask(task: BotTask) {
  const { busy: _busy, activity: _activity, turnStartedAt: _turnStartedAt, ...rest } = task;
  return persistedPin(rest);
}

export class ConversationSaveNames {
  /** Conversation ids the next save of each file says it changed. */
  private pendingBotIds = new Set<string>();
  private pendingGroupIds = new Set<string>();
  /** Ids the last save that landed named, sorted. A failed save leaves these. */
  lastNamedIds: readonly string[] = [];
  /** The same, per file: a save names only the rows of the file it wrote, so
   * the two files never overwrite each other's names. */
  lastBotSaveIds: readonly string[] = [];
  lastGroupSaveIds: readonly string[] = [];
  /** Copies of every persisted conversation, in tests only, so an edit that forgot its id fails. */
  private namingCheck = false;
  private botTaskJson: Map<string, string> | null = null;
  private groupTaskJson: Map<string, string> | null = null;

  noteBotId(id: string): void {
    this.pendingBotIds.add(id);
  }

  noteGroupId(id: string): void {
    this.pendingGroupIds.add(id);
  }

  private botTaskText(task: BotTask): string {
    return JSON.stringify(persistedBotTask(task));
  }

  groupTaskText(task: { threadId: string; pinned?: boolean }): string {
    return JSON.stringify(persistedPin(task));
  }

  private taskDigest(tasks: readonly { threadId: string }[] | undefined, text: (task: { threadId: string }) => string): Map<string, string> {
    const map = new Map<string, string>();
    for (const task of tasks ?? []) map.set(task.threadId, text(task));
    return map;
  }

  botTaskDigest(tasks: readonly { threadId: string }[] | undefined): Map<string, string> {
    return this.taskDigest(tasks, (task) => this.botTaskText(task));
  }

  groupTaskDigest(tasks: readonly { threadId: string }[] | undefined): Map<string, string> {
    return this.taskDigest(tasks, (task) => this.groupTaskText(task));
  }

  private noteTaskDiff(before: Map<string, string>, tasks: readonly { threadId: string }[] | undefined, text: (task: { threadId: string }) => string, pending: Set<string>): void {
    const after = this.taskDigest(tasks, text);
    for (const [id, json] of after) if (before.get(id) !== json) pending.add(id);
    for (const id of before.keys()) if (!after.has(id)) pending.add(id);
  }

  noteBotTasks(before: Map<string, string>, tasks: readonly { threadId: string }[] | undefined): void {
    this.noteTaskDiff(before, tasks, (task) => this.botTaskText(task), this.pendingBotIds);
  }

  noteGroupTasks(before: Map<string, string>, tasks: readonly { threadId: string }[] | undefined): void {
    this.noteTaskDiff(before, tasks, (task) => this.groupTaskText(task), this.pendingGroupIds);
  }

  /** A fixture that replaces a task list and then saves names those ids. */
  nameConversations(ids: readonly string[]): void {
    for (const id of ids) {
      this.pendingBotIds.add(id);
      this.pendingGroupIds.add(id);
    }
  }

  private assertNamed(snap: Map<string, string>, tasks: readonly { threadId: string }[], text: (task: { threadId: string }) => string, pending: Set<string>): void {
    const seen = new Set<string>();
    for (const task of tasks) {
      seen.add(task.threadId);
      if (snap.get(task.threadId) !== text(task) && !pending.has(task.threadId)) {
        throw new Error("A save changed a conversation it did not name.");
      }
    }
    for (const id of snap.keys()) {
      if (!seen.has(id) && !pending.has(id)) throw new Error("A save changed a conversation it did not name.");
    }
  }

  private savedOverrides = new Set<string>();

  /** Following the default also persists picks made in place since the last
   * save, including an explicit pick equal to the default that stays put. */
  noteModelOverrides(tasks: readonly SavedTask[]): void {
    for (const task of tasks) {
      if (this.savedOverrides.has(task.threadId) !== (task.modelSelection !== undefined)) this.noteBotId(task.threadId);
    }
  }

  guardBotSave(bots: readonly TaskList[]): void {
    if (!this.namingCheck || !this.botTaskJson) return;
    this.assertNamed(this.botTaskJson, bots.flatMap((bot) => bot.tasks ?? []), (task) => this.botTaskText(task), this.pendingBotIds);
  }

  finishBotSave(bots: readonly TaskList[], overrides: Set<string>): void {
    this.savedOverrides = overrides;
    this.lastNamedIds = [...this.pendingBotIds].sort();
    this.lastBotSaveIds = this.lastNamedIds;
    this.pendingBotIds.clear();
    if (this.namingCheck) this.botTaskJson = this.botTaskDigest(bots.flatMap((bot) => bot.tasks ?? []));
  }

  guardGroupSave(groups: readonly TaskList[]): void {
    if (!this.namingCheck || !this.groupTaskJson) return;
    this.assertNamed(this.groupTaskJson, groups.flatMap((group) => group.tasks ?? []), (task) => this.groupTaskText(task), this.pendingGroupIds);
  }

  finishGroupSave(groups: readonly TaskList[]): void {
    this.lastNamedIds = [...this.pendingGroupIds].sort();
    this.lastGroupSaveIds = this.lastNamedIds;
    this.pendingGroupIds.clear();
    if (this.namingCheck) this.groupTaskJson = this.groupTaskDigest(groups.flatMap((group) => group.tasks ?? []));
  }

  armNamingCheck(bots: readonly TaskList[], groups: readonly TaskList[]): void {
    for (const bot of bots) {
      for (const task of bot.tasks ?? []) {
        if (task.modelSelection !== undefined) this.savedOverrides.add(task.threadId);
      }
    }
    this.namingCheck = process.env.VITEST === "true";
    if (!this.namingCheck) return;
    this.botTaskJson = this.botTaskDigest(bots.flatMap((bot) => bot.tasks ?? []));
    this.groupTaskJson = this.groupTaskDigest(groups.flatMap((group) => group.tasks ?? []));
    this.pendingBotIds.clear();
    this.pendingGroupIds.clear();
  }
}
