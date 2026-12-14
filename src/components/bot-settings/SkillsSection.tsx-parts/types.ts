export interface ManagedSkill {
  template?: boolean;
  name: string;
  uses?: number;
  description: string;
  enabled: boolean;
  source: string;
  warnings: string[];
  /** Present under features.skillsLibrary (and for engine-native skills always):
   * where the bot reads this skill from. Private shadows me, library and native
   * on name collision. "native": loaded by the engine from a folder of its own. */
  origin?: "private" | "library" | "me" | "native";
  /** Shared skills: bots that still link to the one copy. */
  assignedBots?: Array<{ id: string; name: string }>;
}

/** What the extracted row and menu renderers need from SkillsSection. */
export interface SkillRowActions {
  libraryOn: boolean;
  skillWrites: boolean;
  working: string;
  openSkill: (skill: ManagedSkill, startEditing?: boolean) => void;
  toggle: (skill: ManagedSkill) => unknown;
  share: (skill: ManagedSkill, target: "me") => unknown;
  unshare: (skill: ManagedSkill) => unknown;
  remove: (skill: ManagedSkill, keep?: boolean) => unknown;
  /** Open the skill on its Review changes view (changed after its review). */
  reviewSkill: (skill: ManagedSkill) => void;
}

/** What the extracted rows' hook needs from the Skills section's own state
 * hook (`useManagedSkills`). Its members are listed here, as
 * `SkillRowActions` above does for the renderers: the parts folder may not
 * import the section that imports it. */
export interface ManagedSkills {
  skills: ManagedSkill[];
  working: string;
  setWorking: (name: string) => void;
  error: string;
  setError: (message: string) => void;
  /** the skill waiting for its review, and the text that changed */
  reviewing: { skill: ManagedSkill; text: string } | null;
  setReviewing: (review: { skill: ManagedSkill; text: string } | null) => void;
  refresh: (cancelled?: () => boolean) => Promise<unknown>;
  toggle: (skill: ManagedSkill) => Promise<unknown>;
  enableReviewed: () => Promise<unknown>;
  share: (skill: ManagedSkill, scope: "me" | "organization") => Promise<unknown>;
  unshare: (skill: ManagedSkill) => Promise<unknown>;
  assignmentBusy: { current: boolean };
  putAssignments: (name: string, remove?: boolean) => Promise<unknown>;
}
