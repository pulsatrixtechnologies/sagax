import en from "../../src/locales/en.json" with { type: "json" };
import type { DepartmentPlan } from "../../shared/team-setup.ts";
import type { TeamComputers } from "../computer/team-computers.ts";
import { changeEmptySection, departmentRegistry, readSections, saveDepartmentRegistry } from "../rooms/section-context.ts";
import type { BotRecord } from "../store-records.ts";
import type { DepartmentState, ProposingTurn } from "./department-plan.ts";

interface DepartmentHost<Room> {
  bots: BotRecord[];
  groups: Room[];
  sectionKey(section?: string): string;
  saveBots(bots: BotRecord[]): void;
  saveGroups(groups: Room[]): void;
  changeEmptySection(name: string, next: string): string | undefined;
  emit(event: { type: "bot"; botId: string } | { type: "group"; groupId: string } | { type: "sections" }): void;
}

export class SoloDepartments<Room extends { id: string; section?: string; busyBotId?: string | null; threadId?: string; tasks?: Array<{ threadId: string }> }> {
  private readonly host: DepartmentHost<Room>;
  constructor(host: DepartmentHost<Room>) { this.host = host; }

  read(computers: TeamComputers): DepartmentState {
    const registry = departmentRegistry();
    return {
      rows: registry.map(({ name }) => ({ name, items: [
        ...this.host.bots.filter(bot => this.host.sectionKey(bot.section) === name).map(bot => "bot:" + bot.id),
        ...this.host.groups.filter(room => this.host.sectionKey(room.section) === name).map(room => "group:" + room.id),
        ...(computers.forSection(name) ? ["computer"] : []),
      ] })),
      registry,
      grants: this.host.bots.filter(bot => bot.managedSections).map(bot => [bot.id, bot.managedSections!]),
    };
  }

  write(next: DepartmentState,
    renames: DepartmentPlan["renameTeams"], computers: TeamComputers, proposing?: ProposingTurn) {
    if (!next.registry) throw new Error("Missing department registry");
    const rename = new Map(renames.map(({ from, to }) => [from, to]));
    const grants = new Map(next.grants);
    const proposes = (room: Room) => room.busyBotId === proposing?.botId &&
      (room.threadId === proposing?.threadId || room.tasks?.some(task => task.threadId === proposing?.threadId));
    const bots = this.host.bots.map(bot => {
      const section = rename.get(this.host.sectionKey(bot.section));
      const managedSections = grants.get(bot.id);
      if (!section && !managedSections) return bot;
      if (bot.id !== proposing?.botId && (section || bot.managedSections?.some(name => rename.has(name))) && (bot.busy || bot.tasks?.some(task => task.busy))) {
        throw new Error(en["approval.departments.busy"]);
      }
      return { ...bot, ...(section ? { section } : {}), ...(managedSections ? { managedSections } : {}) };
    });
    const groups = this.host.groups.map(room => {
      const section = rename.get(this.host.sectionKey(room.section));
      if (!section) return room;
      if (room.busyBotId && !proposes(room)) throw new Error(en["approval.departments.roomBusy"]);
      return { ...room, section };
    });
    const moved: typeof renames = [];
    try {
      this.host.saveBots(bots);
      this.host.saveGroups(groups);
      for (const entry of renames) if (computers.renameSection(entry.from, entry.to)) moved.push(entry);
      saveDepartmentRegistry(next.registry);
    } catch (error) {
      for (const { from, to } of moved.reverse()) computers.renameSection(to, from);
      this.host.saveBots(this.host.bots);
      this.host.saveGroups(this.host.groups);
      throw error;
    }
    bots.forEach((bot, i) => { if (bot !== this.host.bots[i]) Object.assign(this.host.bots[i], bot); });
    groups.forEach((group, i) => { if (group !== this.host.groups[i]) Object.assign(this.host.groups[i], group); });
    for (const bot of bots) if (grants.has(bot.id) || renames.some(entry => entry.to === bot.section)) this.host.emit({ type: "bot", botId: bot.id });
    for (const room of groups) if (renames.some(entry => entry.to === room.section)) this.host.emit({ type: "group", groupId: room.id });
  }

  /** Rename the same team, preserving its members and existing access grants. */
  renameSection(name: string, nextName: string, computers?: TeamComputers): string | undefined {
    if (!name || !readSections().includes(name)) return "No such team";
    nextName = nextName.trim();
    if (!nextName || nextName.length > 60 || [...nextName].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return "Team name must be 1 to 60 characters without control characters";
    if (name === nextName) return undefined;
    if (readSections().includes(nextName) || computers?.forSection(nextName)) return "A team with that name already exists";
    const members = this.host.bots.filter(bot => this.host.sectionKey(bot.section) === name);
    const rooms = this.host.groups.filter(group => this.host.sectionKey(group.section) === name);
    const affected = this.host.bots.filter(bot => members.includes(bot) || bot.managedSections?.some(section => this.host.sectionKey(section) === name));
    if (affected.some(bot => bot.busy || bot.tasks?.some(task => task.busy)) || rooms.some(group => group.busyBotId)) {
      return "Stop this team's active work before renaming the team";
    }
    // Keep the established empty-team lifecycle: old grants are revoked when
    // an empty identity is removed, so recreating it cannot restore access.
    if (!members.length && !rooms.length && !computers?.forSection(name)) return this.host.changeEmptySection(name, nextName);
    const nextBots = this.host.bots.map(bot => ({ ...bot,
      ...(members.includes(bot) ? { section: nextName } : {}),
      ...(bot.managedSections ? { managedSections: [...new Set(bot.managedSections.map(section => this.host.sectionKey(section) === name ? nextName : section))] } : {}),
    }));
    const nextGroups = this.host.groups.map(group => rooms.includes(group) ? { ...group, section: nextName } : group);
    let computerChanged = false;
    try {
      // Register the new name only after saving the records; otherwise the
      // registry's duplicate-name check would reject this same rename.
      this.host.saveBots(nextBots);
      this.host.saveGroups(nextGroups);
      computerChanged = computers?.renameSection(name, nextName) ?? false;
      changeEmptySection(name, nextName);
    } catch (error) {
      this.host.saveBots(this.host.bots);
      this.host.saveGroups(this.host.groups);
      if (computerChanged) computers!.renameSection(nextName, name);
      throw error;
    }
    // Preserve identities held by the schedulers and other store consumers.
    for (let i = 0; i < nextBots.length; i++) Object.assign(this.host.bots[i], nextBots[i]);
    for (let i = 0; i < nextGroups.length; i++) Object.assign(this.host.groups[i], nextGroups[i]);
    for (const bot of affected) this.host.emit({ type: "bot", botId: bot.id });
    for (const room of rooms) this.host.emit({ type: "group", groupId: room.id });
    this.host.emit({ type: "sections" });
    return undefined;
  }
}
