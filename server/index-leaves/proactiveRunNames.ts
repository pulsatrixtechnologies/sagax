// PROACTIVE_RUN_NAMES. Pure move from server/index.ts.
import type { ProactiveSource } from "../proactive/proactive-wake.ts";

export const PROACTIVE_RUN_NAMES: Record<ProactiveSource, string> = {
  mail: "email",
  calendar: "calendar",
  run: "failed run",
  bot: "bot post",
  peer: "teammate message",
  webhook: "webhook",
  sms: "text",
  suggestion: "daily suggestion",
  screen: "screen",
  watch: "Pulsatrix watch"
};
