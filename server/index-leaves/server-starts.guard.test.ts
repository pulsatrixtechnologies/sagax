// Every place of the server that starts a turn, and what says whether that turn is confined
// (server/index-leaves/botmailConfined.ts). A turn no gesture of the person started must ask the one place that decides,
// `botmailConfined.setOff` (or `goesOn`, for a turn that goes on with the one before it): a new start, or one more in a
// file listed here, fails this test until it is read and put in its group.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const SERVER = fileURLToPath(new URL("..", import.meta.url));
const STARTS = [
  "startTurn", "startGroupTurn", "startParallelTask", "startOrQueueOpenedThread", "startOrQueueDirectMessage", "startAgentPrompt", "startMeetingSummary",
  "askBotAndWait", "runGroupMemberTurn", "queueSteeredMessage", "queueChannelMessage", "acceptDirectSend", "resendUserMessage",
  "offerProactive", "enqueueProactive", "enqueueWebhook", "runNow", "startProactiveWake", "enqueueExternal", "enqueueContinuation", "dispatchSecretResume", "wakeAfterAgentReply",
];
/** Called as they are or only if there (`startTurn?.(`); a wake offered to the waker itself; a routine the server makes,
 * whose runs start by themselves. */
const CALL = new RegExp(`(?<!function |get |[\\w"'\`])(?:${STARTS.join("|")}|[Pp]roactiveWaker[?!]?\\.offer|[Rr]outines(?:\\(\\))?[?!]?\\.create|manager\\.create)(?:\\?\\.)?\\(`, "g");

/** Asks `setOff` or `goesOn` for a start no gesture of the person made: how many starts the file has, and how many times it
 * asks. */
const ASKS: Record<string, [starts: number, asks: number]> = {
  "index-leaves/deliverMcpResult.ts": [2, 1], "index-leaves/dispatchDelegationWake.ts": [1, 1], "index-leaves/offerPeerNotice.ts": [1, 1], "index-leaves/offerRoomPostToBots.ts": [1, 1],
  "index-leaves/reportIncident.ts": [2, 1], "index-leaves/resumeHeldSteersAfterCrash.ts": [1, 1], "index-leaves/resumeTurnsCutByRestart.ts": [2, 2], "index-leaves/runHeavyTeam.ts": [1, 1],
  "index-leaves/scheduleFinishUntilRound.ts": [1, 1], "index-leaves/scheduleSoloGoalRound.ts": [1, 1], "index-leaves/scheduleUnfinishedTurn.ts": [1, 1],
  "routes/internal-rooms-compare.ts": [1, 1], "routes/internal-rooms-engine.ts": [1, 1],
  // a request to another bot, its answer that comes back, the return line of a message, the later turn of a request
  "index-leaves/startAgentPrompt.ts": [2, 1], "index-leaves/agentReplyWakes.ts": [2, 3], "index-leaves/resumeSenderOfReply.ts": [2, 1], "index-leaves/runRootTurn.ts": [1, 1],
  // what a call, a meeting or a conversation listened to leaves to sum up, with a voice from outside (outsideVoice.ts)
  "index-leaves/startMeetingSummary.ts": [2, 1],
  // the person's answer to a card for a secret, and a call or a purchase that wakes the bot late
  "index-leaves/dispatchSecretResume.ts": [3, 3],
  // the turn that parked, once the computer it waited for is free
  "index-leaves/dispatchComputerResume.ts": [2, 2],
  // a message left at a phone line's reception: its turn, and the card the server draws when no turn could (the email's and the text's wakes say it themselves)
  "mail/inbound-area.ts": [4, 2],
  // the failed run's wake and the checklist's lines ask; a wait's follow-up was booked by an ordinary turn (a confined one is refused it), and a room's goal is a routine of the person's
  "routines/readiness-deps.ts": [6, 2],
  // ask: a run started again after a limit, the card check, the look into a failed routine, the comments of a published page.
  // The others: queues drained (the line says it), work handed out by an ordinary turn, the person's own sends and routines, and wrappers.
  "index.ts": [9, 2],
  "host/automation-wiring.ts": [2, 2],
  "host/engines-wiring.ts": [1, 2],
};
/** The same line starts again: the verdict saved on it is taken back. */
const SAME_LINE: Record<string, number> = {
  "engines/refused-account-fallback.ts": 1, "index-leaves/continueComputerSelection.ts": 1, "index-leaves/limitFailoverResend.ts": 1, "index-leaves/resendUserMessage.ts": 1,
  "index-leaves/scheduleVoiceCallWatchdog.ts": 1, "runtime-events/runtime-lifecycle.ts": 1, "runtime-events/turn-completed.ts": 1, "turns/peer-limit-retry.ts": 1, "turns/start-turn-finish.ts": 4,
};
/** The person's words, press or answer: read from the line itself, or from the card it settles. */
const PERSON: Record<string, number> = {
  "index-leaves/acceptDirectSend.ts": 5, "index-leaves/deliverLateQuestionAnswer.ts": 3, "index-leaves/answerProactiveProposal.ts": 1, "index-leaves/dispatchTeamSetupResume.ts": 2,
  "index-leaves/routeSteeredMessage.ts": 2, "index-leaves/startCallBrainTurn.ts": 3, "index-leaves/startDuplexCallTurn.ts": 1,
  "index-leaves/startOrQueueDirectMessageNow.ts": 2, "index-leaves/startParallelTask.ts": 2, "listening/listening-turn.ts": 2, "org/org-admin-routines.ts": 2, "routes/bots-messages-edit.ts": 2,
  "routes/bots-messages-send.ts": 10, // one of them the line nothing proves the sender of: its own mark confines it (`unproven`)
  "routes/groups-http-messages.ts": 2, "routes/routines-http.ts": 2, "routines/routine-problem-answer.ts": 2, "routines/routine-requests.ts": 3, // a routine they confirm on its card
  "scheduled-sends/scheduled-room-message-service.ts": 2, // the words they scheduled: their line, posted when due
  "reach-me/host.ts": 2, // moved out of index.ts (#10495): their prompt typed in the Grok bridge's unified chat, their message to the bot on Teams
  "turns/start-turn-prepare-validate.ts": 1, "voice/realtime-call.ts": 2,
};
/** Work a turn hands out: a confined turn is refused it (mail/bot-inbound-mail.ts), so an ordinary one asked. */
const HANDED_OUT: Record<string, number> = {
  "index-leaves/askBotAndWait.ts": 1, "index-leaves/startOrQueueOpenedThread.ts": 2, "index-leaves/wakeFromCloudAgentCompletion.ts": 1,
  "routes/internal-retry-thread.ts": 1, "routes/internal-rooms-threads.ts": 4, "index-leaves/delegateOnRuntime.ts": 1, "index-leaves/importLegacyDelegations.ts": 1, "routes/routine-run-internal.ts": 2,
  "agent-api/host.ts": 1, // moved out of index.ts (#10507): send_prompt from one bot to another, its own leaf asks (index-leaves/startAgentPrompt.ts)
  "internal-routes/host.ts": 5, // moved out of index.ts (#9953, lot L8): coordinate_bots, the bot chat route and the routine run route hand the work out
};
/** A routine the server makes: from the person's own choice in their settings, a package, a copy or a new bot; or one whose
 * check says of each run whose work it found (`confined`, routines/routine-precheck.ts). */
const MAKES: Record<string, number> = {
  "backup/team-backup.ts": 1, "packages/package-import.ts": 1, "routes/bots-core-create.ts": 1, "proactive/brief-routine.ts": 1, "proactive/flow-watches.ts": 1, "proactive/review-routines.ts": 1,
  "heartbeat/heartbeat.ts": 1, "index-leaves/ensureClaudeArtifactCommentsRoutine.ts": 1,
};
/** The conversation's own state decides, or the trigger of the run; or no turn at all (a warm-up, a type, another `runNow`). */
const OTHER: Record<string, number> = {
  // Mixed host registrations formerly counted together in the composition root.
  "host/administration-routes.ts": 1, "host/calls-wiring.ts": 1, "host/messaging-wiring.ts": 2,
  "host/organization-wiring.ts": 1, "host/teams-routes.ts": 2, "host/tools-wiring.ts": 5,
  "host/voice-wiring.ts": 3, "host/workspace-wiring.ts": 1,
  "engines/local-prefix-read.ts": 1, "index-leaves/prewarmThread.ts": 2, // warm-ups
  "index-leaves/outsideVoice.ts": 1, // a meeting's summary: startMeetingSummary.ts asks
  "index-leaves/runGroupGoalStep.ts": 1, "index-leaves/startGroupTurn.ts": 1,
  "turns/group-member-turn-launch-tools.ts": 1, "turns/group-member-turn-launch.ts": 2,
  "index-leaves/deliverCalendarCall.ts": 2, // an entry of the person's calendar
  "index-leaves/replayPendingProactive.ts": 1, "index-leaves/offerProactive.ts": 1, "index-leaves/startProactiveWake.ts": 1, // the event says it
  "routines/routine-pass-commit.ts": 1, "routines/routine-turn-options.ts": 2, "routines/routines.ts": 4, // the run's trigger
  "plugins/plugin-marketplaces.ts": 1, "routes/groups-http-types.ts": 1, "routes/internal-rooms-types.ts": 4,
  "runtime-coordinator.ts": 2, "runtime/coordinator-types.ts": 2, // their own definitions
};

function starts(): Record<string, number> {
  const found: Record<string, number> = {};
  for (const entry of readdirSync(SERVER, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".ts") || /\.test\.ts$|\.d\.ts$/.test(entry.name)) continue;
    const path = relative(SERVER, join(entry.parentPath, entry.name)).replaceAll("\\", "/");
    if (/(^|\/)(testing|fixtures|drivers|node_modules|routine-smoke)\//.test(path)) continue;
    const code = readFileSync(join(SERVER, path), "utf8").split("\n").filter((line) => !/^\s*(\/\/|\/?\*)/.test(line)).map((line) => line.replace(/\s\/\/ .*$/, ""));
    const count = code.reduce((sum, line) => sum + (line.match(CALL)?.length ?? 0), 0);
    if (count) found[path] = count;
  }
  return found;
}

it("knows every place that starts a turn, and which of them no gesture of the person started", () => {
  expect(starts()).toEqual({ ...Object.fromEntries(Object.entries(ASKS).map(([path, [count]]) => [path, count])), ...SAME_LINE, ...PERSON, ...HANDED_OUT, ...MAKES, ...OTHER });
});

it("those that no gesture of the person started ask the one place that decides", () => {
  const asks = (path: string) => readFileSync(join(SERVER, path), "utf8").match(/\b(?:botmailConfined|chat)\.(?:setOff|goesOn)\(/g)?.length;
  for (const [path, [, count]] of Object.entries(ASKS)) expect(asks(path), path).toBe(count);
});
