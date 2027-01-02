// Conversation header zone order helpers (D-20261127-004, #5443 PR2).

import { orderedOf } from "./ordered-of";
import type { ZoneLayout } from "./types";
import { CONVERSATION_HEADER_COMPONENT_IDS } from "./types";

const CONTROL_IDS = ["share", "watchScreen", "botPanel", "exportMenu", "liveCall", "tasks", "pinRail", "threadReturn", "focusPins"] as const;

export function conversationHeaderHidden(zone: ZoneLayout, id: string): boolean {
  return zone.hidden.includes(id);
}

/** Right-side control ids in zone order, skipping hidden and unknown. */
export function conversationHeaderControlOrder(zone: ZoneLayout): string[] {
  return orderedOf(zone, CONTROL_IDS);
}

export function conversationHeaderTitleVisible(zone: ZoneLayout): boolean {
  return !zone.hidden.includes("title");
}

export function isConversationHeaderComponent(id: string): boolean {
  return (CONVERSATION_HEADER_COMPONENT_IDS as readonly string[]).includes(id);
}

/** The two alternate views share the header. Moving a control past the
 * switch changes the side it occupies when its view takes the window. */
export function focusPlacement(zone: ZoneLayout, id: "pinRail" | "threadReturn") {
  if (zone.hidden.includes(id)) return "hidden";
  const order = conversationHeaderControlOrder({ ...zone, hidden: [] });
  return order.indexOf(id) < order.indexOf("focusPins") ? "start" : "end";
}
