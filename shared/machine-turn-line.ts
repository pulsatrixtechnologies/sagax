// Rows a conversation shows while a turn waits on, or fails on, a person's
// computer (server/workers.ts machineTurnNote and the hold paths). The server
// stores English words every client can show; the app draws `tool.machineTurn`
// in the reader's language (src/lib/activity-runs.ts), like shared/solo-goal-line.ts.
import type { LineWords } from "./workspace-line.ts";

export type MachineTurnStage =
  | "offline"
  | "notTaken"
  | "busy"
  | "modelNotHere"
  | "modelFollow"
  | "cannotHold"
  | "hostMoved"
  | "runTimeout"
  | "serverRestart";

export interface MachineTurnLine {
  stage: MachineTurnStage;
  /** Named only when every reader of the thread owns that computer (the
   * owner's own 1:1). Absent: a neutral phrase. */
  deviceName?: string;
  model?: string;
  botName?: string;
  /** The model the conversation uses on that computer after a follow. */
  mine?: string;
}

/** English fallback name for older clients that do not draw `tool.machineTurn`. */
export function machineTurnLineName(line: MachineTurnLine): string {
  return `notice: ${machineTurnLineWords(line, (key, vars) => englishMachineTurn(key, vars))}`;
}

/** Activity tool payload the server stores. */
export function machineTurnTool(line: MachineTurnLine, ok: boolean): { name: string; ok: boolean; machineTurn: MachineTurnLine } {
  return { name: machineTurnLineName(line), ok, machineTurn: line };
}

/** One line in a reader's words. */
export function machineTurnLineWords(line: MachineTurnLine, say: LineWords): string {
  const named = Boolean(line.deviceName?.trim());
  const device = (line.deviceName ?? "").trim().slice(0, 80);
  const model = (line.model ?? "").trim().slice(0, 200) || "that model";
  const bot = (line.botName ?? "").trim().slice(0, 80) || "This bot";
  const mine = (line.mine ?? "").trim().slice(0, 200) || "its own model";
  switch (line.stage) {
    case "offline":
      return named
        ? say("machineTurn.offlineNamed", { device })
        : say("machineTurn.offline");
    case "notTaken":
      return named
        ? say("machineTurn.notTakenNamed", { device })
        : say("machineTurn.notTaken");
    case "busy":
      return named
        ? say("machineTurn.busyNamed", { device })
        : say("machineTurn.busy");
    case "modelNotHere":
      return named
        ? say("machineTurn.modelNotHereNamed", { device, model })
        : say("machineTurn.modelNotHere", { model });
    case "modelFollow":
      return named
        ? say("machineTurn.modelFollowNamed", { device, model, bot, mine })
        : say("machineTurn.modelFollow", { model, bot, mine });
    case "cannotHold":
      return say("machineTurn.cannotHold", { bot });
    case "hostMoved":
      return say("machineTurn.hostMoved");
    case "runTimeout":
      return named
        ? say("machineTurn.runTimeoutNamed", { device })
        : say("machineTurn.runTimeout");
    case "serverRestart":
      return say("machineTurn.serverRestart");
    default:
      return say("machineTurn.notTaken");
  }
}

function englishMachineTurn(key: string, vars?: Record<string, string>): string {
  const device = vars?.device ?? "that computer";
  const model = vars?.model ?? "that model";
  const bot = vars?.bot ?? "This bot";
  const mine = vars?.mine ?? "its own model";
  switch (key) {
    case "machineTurn.offlineNamed":
      return `${device} is off. This bot answers when that computer is on, or run this bot on the organization server.`;
    case "machineTurn.offline":
      return "The computer this bot runs on is off. This bot answers when that computer is on, or run this bot on the organization server.";
    case "machineTurn.notTakenNamed":
      return `${device} did not take this turn: its Sagax app is not answering. Ask again once it is running, or run this bot on the organization server.`;
    case "machineTurn.notTaken":
      return "The computer this bot runs on did not take this turn: its Sagax app is not answering. Ask again once it is running, or run this bot on the organization server.";
    case "machineTurn.busyNamed":
      return `${device} is busy with another turn. This one starts when that turn finishes.`;
    case "machineTurn.busy":
      return "The computer this bot runs on is busy with another turn. This one starts when that turn finishes.";
    case "machineTurn.modelNotHereNamed":
      return `${device} does not have ${model}: this bot's model is not on it. Pick a model that computer has, or run this bot on the organization server.`;
    case "machineTurn.modelNotHere":
      return `That computer does not have ${model}: this bot's model is not on it. Pick a model that computer has, or run this bot on the organization server.`;
    case "machineTurn.modelFollowNamed":
      return `This conversation's model (${model}) is not on ${device}, which ${bot} runs on. It uses ${mine} there now.`;
    case "machineTurn.modelFollow":
      return `This conversation's model (${model}) is not on the computer ${bot} runs on. It uses ${mine} there now.`;
    case "machineTurn.cannotHold":
      return `${bot} runs on a computer, and this message could not be sent to it. Ask again, or run this bot on the organization server.`;
    case "machineTurn.hostMoved":
      return "This bot moved to the organization server while this turn was waiting. Send the message again.";
    case "machineTurn.runTimeoutNamed":
      return `${device} accepted this turn and never finished it. Ask again, or run this bot on the organization server.`;
    case "machineTurn.runTimeout":
      return "The computer accepted this turn and never finished it. Ask again, or run this bot on the organization server.";
    case "machineTurn.serverRestart":
      return "The organization server restarted while this turn was running. Send the message again.";
    default:
      return key;
  }
}

/** May this thread name the computer? Only the owner's own 1:1, where every
 * reader owns that computer. A room, or another person's thread, stays neutral. */
export function machineTurnMayNameDevice(input: {
  botThreadId?: string | null;
  threadId: string;
  hostUserId?: string | null;
  deviceUserId?: string | null;
}): boolean {
  if (!input.botThreadId || input.botThreadId !== input.threadId) return false;
  if (input.hostUserId && input.deviceUserId && input.hostUserId !== input.deviceUserId) return false;
  return true;
}
