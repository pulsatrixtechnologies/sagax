export interface BotWorkRules {
  /** Skill learning (Bot settings > Skills): after a failure or a
   * correction while a skill is in play, the bot revises that skill; after a
   * long task that went well, it proposes a new one (server/skills/skill-review.ts).
   * On unless explicitly false. */
  skillLearning?: boolean;
  skillEditors?: "self" | "primary" | "peers";
  maxReplyActions?: number | null;
}
