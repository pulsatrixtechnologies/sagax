import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb, type VerificationServer } from "../scripts/control-omb.ts";
import { removeTempDir } from "./testing/cleanup.ts";
import { readHandoffs } from "./testing/handoff-rows.ts";

const TOKEN = "external-runtime-busy-fixture-0123456789abcdef";

// An idle external caller consults a peer that is busy (docs/runtime-contract.md
// §2 admission, §9). A consultation is coordinate_bots(consult: true) on
// the runtime: the person's approval is asked once, before anything is
// queued; the row then waits for the peer's slot, runs when it frees, and
// the gateway reads the answer through assignment_status. Its own engine
// never runs. Both orders of "busy" and "approval" end the same way.
it.each(["already busy", "became busy during approval"])(
  "queues an idle external caller's ask behind a peer that is %s, without losing or repeating approval",
  async scenario => {
    const scratch = mkdtempSync(join(tmpdir(), "omb-external-busy-"));
    const gate = join(scratch, "finish-peer");
    const prompts = join(scratch, "prompts.jsonl");
    let fixture: VerificationServer | undefined;
    const evidence: unknown[] = [];
    try {
      fixture = await launchVerificationServer({ ...process.env, FAKE_CLAUDE_MODE: "slow",
        FAKE_CLAUDE_SLOW_FINISH_GATE: gate, FAKE_CLAUDE_PROMPTS: prompts });
      const session = fixture;
      const control = (...args: string[]) => runControlOmb([...args, "--url", session.info.url]) as Promise<any>;
      const api = async (method: string, path: string, body?: unknown, runtime = false): Promise<any> => {
        const response = await fetch(session.info.url + path, {
          method, headers: { "content-type": "application/json", ...(runtime ? { authorization: `Bearer ${TOKEN}` } : { origin: session.info.url }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const value = await response.json();
        expect(response.ok, `${method} ${path}: ${JSON.stringify(value)}`).toBe(true);
        return value;
      };
      const source = (await control("new-bot", "--name", "External gateway")).bot;
      const peer = (await control("new-bot", "--name", "Occupied peer")).bot;
      const sourceThread = source.activeTaskId;
      const peerThread = peer.activeTaskId;
      const messages = async (threadId: string): Promise<any[]> => (await api("GET", `/api/threads/${threadId}/messages?limit=100`)).messages;
      const sourceCards = async () => (await messages(sourceThread)).filter(message => ["ask_bot", "delegate_bot"].includes(message.card?.tool));
      /** The runtime's request line in the peer's work thread, attributed to the gateway. */
      const peerRequests = async (threadId: string) => (await messages(threadId))
        .filter(message => message.roomRequest?.phase === "request" && message.from?.botId === source.id);
      const sourceState = async () => (await api("GET", "/api/bots?messages=0")).bots.find((bot: any) => bot.id === source.id);
      const receipt = (id: string) => api("GET", `/api/internal/assignment-status?id=${id}`, undefined, true);
      const withholdAfterRevocation = async (id: string) => {
        await api("PATCH", `/api/bots/${source.id}`, { peers: [] });
        const response = await fetch(`${session.info.url}/api/internal/assignment-status?id=${id}`, { headers: { authorization: `Bearer ${TOKEN}` } });
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ error: "Result withheld: team access changed while the teammate was working" });
        await api("PATCH", `/api/bots/${source.id}`, { peers: [peer.id], acknowledgePeerScope: true });
      };
      // Lot 3: the ask is a runtime consultation on the caller's poll root.
      const waiting = (id: string) => readHandoffs(session.info.dataDir).find((node) => node.id === id)?.status === "queued";
      // A new bot starts at Full access (#2111), which pre-approves peer
      // contact: this case is about the card, so the gateway runs at Ask.
      await api("PATCH", `/api/bots/${source.id}`, { approvePeerComms: true, approvalMode: "ask" });
      writeFileSync(join(session.info.dataDir, "external-runtimes.json"), JSON.stringify({ [source.id]: { token: TOKEN, threadId: sourceThread } }), { mode: 0o600 });
      const requestText = `Only this queued request: ${scenario}`;
      const occupy = async () => {
        await control("send", "--bot", peer.id, "--task", peerThread, "--text", "Keep this unrelated turn running until the fixture gate opens.");
        await expect.poll(() => existsSync(prompts) && readFileSync(prompts, "utf8").includes("Keep this unrelated turn running"), { timeout: 15_000 }).toBe(true);
      };
      const approve = async (card: any) => api("POST", `/api/threads/${sourceThread}/respond`, { requestId: card.card.requestId, behavior: "allow" });
      // Lot 3: a review-gated external ask is not held open on the card. It
      // is answered at once with a task id, waits queued for the person's
      // card (asked once, as ask_bot), and runs once the card allows it and
      // the peer is free, whichever comes last.
      if (scenario === "already busy") await occupy();
      const queued = await api("POST", "/api/internal/ask-bot", { toBotId: peer.id, message: requestText }, true);
      expect(queued).toMatchObject({ busy: true, taskId: expect.any(String) });
      evidence.push({ scenario, queued, sourceThread, peerThread });
      await expect.poll(async () => (await sourceCards()).length, { timeout: 15_000 }).toBe(1);
      const [card] = await sourceCards();
      expect(card.card.tool).toBe("ask_bot");
      expect(await peerRequests(peerThread)).toHaveLength(0);
      // The ask can also land while occupy() is still on its way: the card
      // is read while the peer's turn has not started. Then the peer is
      // still free when it arrives and the ask is a real consultation (the
      // aside lane needs a busy peer). Both orders end queued.
      if (scenario === "became busy during approval") void occupy();
      await approve(card);
      // Allowed, but the peer is busy or being occupied: it waits queued,
      // nothing is lost.
      await expect.poll(() => waiting(queued.taskId), { timeout: 15_000 }).toBe(true);
      expect(await peerRequests(peerThread)).toHaveLength(0);
      expect((await sourceState()).busy).toBeFalsy();
      expect((await messages(sourceThread)).filter(message => message.role === "user")).toHaveLength(0);
      evidence.push({ scenario, queued, waitingOnBusy: true, beforeRelease: await sourceCards() });
      if (scenario === "became busy during approval") {
        await expect.poll(() => existsSync(prompts) && readFileSync(prompts, "utf8").includes("Keep this unrelated turn running"), { timeout: 15_000 }).toBe(true);
      }

      writeFileSync(gate, "release only the isolated provider");
      await expect.poll(async () => (await receipt(queued.taskId)).assignment?.status, { timeout: 20_000 }).toBe("completed");
      expect((await receipt(queued.taskId)).assignment.result).toContain(requestText);
      expect((await control("wait", "--bot", peer.id, "--task", peerThread)).status).toBe("settled");
      // The gateway polls this receipt; the source bot's own engine never runs.
      expect((await control("wait", "--bot", source.id, "--task", sourceThread)).status).toBe("settled");
      expect((await messages(sourceThread)).filter(message => message.role === "bot" && message.turnId && !message.from)).toEqual([]);
      // Delivered once, where the runtime ran it (the peer's work thread).
      expect(await peerRequests(peerThread)).toHaveLength(0);
      const workThread = readHandoffs(session.info.dataDir).find((node) => node.id === queued.taskId)!.threadId;
      const requests = (await messages(workThread)).filter(message => message.roomRequest?.phase === "request");
      expect(requests).toHaveLength(1);
      expect(requests[0].text).toContain(requestText);
      expect((await sourceCards()).map(card => ({ tool: card.card.tool, answered: card.card.answered })))
        .toEqual([{ tool: "ask_bot", answered: "allow" }]);
      await withholdAfterRevocation(queued.taskId);
      evidence.push({ receipt: await receipt(queued.taskId), sourceMessages: await messages(sourceThread), peerMessages: await messages(peerThread) });
    } finally {
      try {
        if (fixture) {
          const bots = await fetch(`${fixture.info.url}/api/bots?messages=0`).then(response => response.json()).catch(() => null);
          evidence.push({ finalBots: bots });
          writeFileSync(`${fixture.info.logPath}.external-busy.json`, JSON.stringify(evidence, null, 2));
          console.info("External runtime busy evidence saved.");
        }
      } finally {
        try { await fixture?.close(); }
        finally { await removeTempDir(scratch); }
      }
    }
  },
  60_000,
);
