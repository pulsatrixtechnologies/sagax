// Where a turn of a bot starts (#7933). One rule, read in one place: the
// server's turn start calls it (server/turns/start-turn-prepare-admit.ts),
// and a routine's settings, its editor and its check call it through
// shared/routine-run-place.ts, so a page says what a run will do.
// In order: a place the turn is forced or pinned to, the bot's own order
// (shared/bot-order-turn.ts), the person's saved order, then Auto
// (shared/auto-start.ts). A computer the person's own words name is settled
// by the turn in front of all this, and is not decided here. Pure.
import { autoStartTarget, workspaceStart, type AutoStart, type FixedWorksOn } from "./auto-start.ts";
import { admitBotOrder, type AdmitBotOrder } from "./bot-order-turn.ts";
import { turnOrderChoice, type ComputerOrderDevice, type ComputerOrderKind } from "./computer-order.ts";
import type { SelectedComputer } from "./execution-target.ts";

export interface TurnWorksOn { auto: boolean; fixed?: FixedWorksOn }

export interface TurnStartInput {
  /** An organization server. Elsewhere the turn keeps the Works on it came with. */
  organization: boolean;
  /** A cloud-only bot, a cloud routine or a team computer holds the turn in the cloud. */
  forcedCloud: boolean;
  /** The turn has a person whose computers and order apply. */
  person: boolean;
  /** The turn has someone to work for. Without one, Auto starts nowhere. */
  principal: boolean;
  bot: { computer?: string | null; computerOrder?: readonly string[] | null };
  /** The Works on the turn came with: the bot's setting, or the conversation's pin. */
  worksOn: TurnWorksOn;
  /** That Works on is a pin from the Computer menu. */
  pinned: boolean;
  /** The place the thread was opened with. Read only when the turn is Auto. */
  wanted: () => SelectedComputer | null;
  personOrder: readonly string[] | null;
  devices: readonly ComputerOrderDevice[];
  kind: ComputerOrderKind;
  sandboxConfigured: boolean;
  /** Their app is connected on a computer they did not set to Never. Read only when the turn is Auto. */
  desktopConnected: () => boolean;
  /** That computer may work with nobody there to answer a card. Read only when the turn is Auto. */
  desktopUnattended: () => boolean;
  browserAvailable: boolean;
  /** The Auto rule, when a test of the turn start replaces it. */
  autoStart?: typeof autoStartTarget;
}

export interface TurnStart {
  /** The Works on the turn runs with, after the bot's own order. */
  works: TurnWorksOn;
  /** Where a pinned or Cloud Works on makes the turn start, when that is a start and not a lock. */
  pinnedStart: SelectedComputer | null;
  /** The bot's own order, when it has one that applies. */
  admission: AdmitBotOrder | null;
  /** The place the turn wanted: the pinned start, else the thread's workspace. */
  wanted: SelectedComputer | null;
  /** The step the person's saved order gives, when the bot has no order of its own. */
  order: { first: "this_computer" | "cloud" | null; key: string | null } | null;
  /** Where an Auto turn starts. Null: the turn is not Auto, and `works.fixed` is its place. */
  start: AutoStart | null;
}

export function turnStart(input: TurnStartInput): TurnStart {
  const pinnedStart = input.organization ? workspaceStart(input.worksOn, { forced: input.forcedCloud, pinned: input.pinned }) : null;
  let works: TurnWorksOn = pinnedStart ? { auto: true } : input.worksOn;
  const theirs = input.organization && input.person;
  const admission = !input.forcedCloud && theirs
    ? admitBotOrder({ bot: input.bot, works, personOrder: input.personOrder, devices: input.devices, kind: input.kind, sandboxConfigured: input.sandboxConfigured })
    : null;
  if (admission) works = admission.works;
  const wanted = pinnedStart ?? (works.auto ? input.wanted() : null);
  const order = !admission && works.auto && theirs
    ? turnOrderChoice(input.personOrder, input.devices, input.kind, input.sandboxConfigured)
    : null;
  const start = works.auto && input.organization && input.principal ? (input.autoStart ?? autoStartTarget)({
    wanted,
    routine: input.kind === "routine",
    personAsked: input.kind === "asked",
    desktopConnected: input.desktopConnected(),
    desktopUnattended: input.desktopUnattended(),
    sandboxConfigured: input.sandboxConfigured,
    browserAvailable: input.browserAvailable,
    ...(admission?.order ? { order: admission.order } : order ? { order: { first: order.first } } : {}),
  }) : null;
  return { works, pinnedStart, admission, wanted, order, start };
}
