// Expose the subscriber's own lazy factory only in this isolated server process.
import { registerHooks } from "node:module";
if (!process.send || !process.env.SAGAX_DATA_DIR || process.env.SAGAX_DATA_DIR !== process.env.HOME) {
  throw new Error("Expected an isolated server");
}
const entry = new URL("../index.ts", import.meta.url).href;
// server/index.ts keeps the leaf host; the subscriber call lives in its wiring module.
const wiring = new URL("../host/events-wiring.ts", import.meta.url).href;
// A seam that no longer matches exactly once must name itself, not surface later as a missing function.
function rewriteOnce(source, anchor, replacement) {
  if (source.split(anchor).length !== 2) throw new Error("Runtime host seam changed: " + anchor);
  return source.replace(anchor, () => replacement);
}
registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (url === entry) {
      const anchor = "function getLeafHost()";
      return { ...result, source: rewriteOnce(String(result.source), anchor, "export " + anchor) };
    }
    if (url === wiring) {
      const anchor = "installMainRuntimeEventSubscriber(bus, ";
      return { ...result, source: "export let runtimeHost;\n" + rewriteOnce(String(result.source), anchor, anchor + "runtimeHost = ") };
    }
    return result;
  },
});
const { getLeafHost } = await import(entry);
const { runtimeHost } = await import(wiring);
const host = runtimeHost();
const thread = "fixture-thread";
const { deliverLatePermission } = await import("../index-leaves/deliverLatePermission.ts");
const { replayPermission } = await import("../runtime-events/request-opened.ts");
const { consumeRemoteExecApproval } = await import("../remote-support/remote-session-exec.ts");

// Only replace delivery to the engine. Use the two different production hosts
// and a fresh event host for every attempt, as the dispatcher does.
const leaf = getLeafHost();
const tool = "agents.remote_session_exec";
const summary = "Run command";
async function answer(behavior, command) {
  const requestId = "card-" + behavior;
  const card = { requestId, requestType: "permission", tool, subtitle: summary, toolInput: JSON.stringify({ command }) };
  const deliver = leaf.deliverLateCardTurn;
  try {
    leaf.deliverLateCardTurn = async () => {};
    await deliverLatePermission(leaf, {
      auth: {}, owner: { id: "bot", name: "Helper" }, threadId: thread, requestId, behavior, cardMessage: { id: requestId, card },
    });
  } finally {
    leaf.deliverLateCardTurn = deliver;
  }
}
async function retry(requestId, command) {
  const h = runtimeHost();
  const input = JSON.stringify({ command });
  h.noteRemoteExecRequest(thread, requestId, input);
  const event = { threadId: thread, requestId, tool, summary, input, requiresExplicitApproval: true };
  const adapter = { respondToRequest: async () => "allowed-once" };
  return replayPermission(h, event, adapter, undefined, undefined, null);
}
await answer("allow", "echo fixture");
const changed = await retry("changed", "echo other");
const accepted = await retry("same", "echo fixture");
const approval = {
  changed, accepted,
  otherCommand: consumeRemoteExecApproval(thread, "echo other"),
  otherThread: consumeRemoteExecApproval("another-thread", "echo fixture"),
  first: consumeRemoteExecApproval(thread, "echo fixture"),
  second: consumeRemoteExecApproval(thread, "echo fixture"),
  repeated: await retry("again", "echo fixture"),
};
await answer("deny", "echo denied");
approval.denied = await retry("denied", "echo denied");
approval.afterDenial = consumeRemoteExecApproval(thread, "echo denied");
process.send({
  generation: host.activeInternalGenerationByThread instanceof Map && host.activeInternalGenerationByThread === leaf.activeInternalGenerationByThread,
  pending: host.agentPendingApproval?.("bot", thread, { rootOnly: true })?.open?.length === 0,
  paid: host.billsEachUse?.({ access: "api" }) === true,
  account: typeof host.limitFailoverConfig === "function" && host.limitFailoverConfig("missing") === undefined,
  audience: typeof host.roomAskAudienceFor === "function" && host.roomAskAudienceFor(thread, null) === undefined,
  cards: host.postedCardTurns === leaf.postedCardTurns && typeof host.postedCardTurns?.turnEnded === "function",
  replay: host.savedSteps === leaf.savedSteps && typeof host.savedSteps?.dispatch?.answering === "function",
  timing: host.turnCounters?.(thread)?.firstResponseMs === null,
  routineCards: leaf.signInCards === host.signInCards && typeof leaf.signInCards?.pendingKeyed === "function",
  sandbox: leaf.userSandboxAvailable?.() === Boolean(leaf.userSandbox),
  approval,
});
