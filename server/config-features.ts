// The `features` switches that only decide what the apps show: each reader
// says whether a screen, a row or a button is offered. Moved out of
// server/config.ts (which re-exports them) to keep that file under its size
// pin (scripts/testing/file-size-ratchet.test.ts). Switches that change what
// the server itself does stay beside the rest of the config.
import type { AppConfig } from "./config.ts";

export function showToolCallsEnabled(cfg: AppConfig): boolean {
  return cfg.features?.showToolCalls === true;
}

/** A routine's turns are posted in the conversation that receives its card.
 * Off by default, so scheduled work stays in a hidden thread. */
export function routinesInConversationEnabled(cfg: AppConfig): boolean {
  return cfg.features?.routinesInConversation === true;
}

/** The sidebar's Templates entry. Off by default (experimental). */
export function vpsComputerEnabled(cfg: AppConfig): boolean {
  return cfg.features?.vpsComputer === true;
}

export function boatComputerEnabled(cfg: AppConfig): boolean {
  return cfg.features?.boatComputer === true;
}

/** Settings > Decision model. Off unless explicitly enabled. The decider
 * itself is unchanged: this only shows or hides that Settings section. */
export function decisionModelEnabled(cfg: AppConfig): boolean {
  return cfg.features?.decisionModel === true;
}

/** The Data window and the chat header's Data button. Off unless
 * explicitly enabled in Settings > Developer > Experimental features. */
/** The meeting notetaker. Off by default (experimental); the server
 * enforces it: no join_meeting tool, and the meeting routes, the internal
 * route and the card's answer refuse while it is off. */
export function meetingNotetakerEnabled(cfg: AppConfig): boolean {
  return cfg.features?.meetingNotetaker === true;
}

export function dataWindowEnabled(cfg: AppConfig): boolean {
  return cfg.features?.dataWindow === true;
}

/** Settings > General shows Routines in the conversation and Group turns.
 * Off unless explicitly enabled; display only, never their values. */
export function routineGroupSettingsEnabled(cfg: AppConfig): boolean {
  return cfg.features?.routineGroupSettings === true;
}

export function templatesEnabled(cfg: AppConfig): boolean {
  return cfg.features?.templates === true;
}

/** My profile (#6129): the Tools menu pages drawn as one profile page in
 * every app. Off unless an explicit `true`, with no Settings row, while the
 * redesign lands in lots; tests and galleries turn it on through the config
 * (PATCH /api/config `{"features": {"profilePage": true}}`). */
export function profilePageEnabled(cfg: AppConfig): boolean {
  return cfg.features?.profilePage === true;
}
