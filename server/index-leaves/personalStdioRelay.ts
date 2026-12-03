import { SandboxStdioRelay, StdioRelayError } from "../sandbox/sandbox-stdio-mcp.ts";
import { stdioStartLogFragment } from "../sandbox/stdio-mcp-start-detail.ts";
import { stdioMcpStartFailureNotice } from "../sandbox/stdio-mcp-warm-unattended.ts";
import type { UserSandboxManager } from "../sandbox/user-sandbox-manager.ts";
import type { Store } from "../store.ts";

export function createPersonalStdioRelay(
  userSandbox: Pick<UserSandboxManager, "stdioStream"> | null,
  store: Pick<Store, "groupByThread" | "appendMessage">,
  languageOfPerson: (principalId: string) => string,
): SandboxStdioRelay {
  return new SandboxStdioRelay({
    open: (principalId, spec, botId) => {
      if (!userSandbox) throw new StdioRelayError("This server has no server environments.", "unavailable");
      // reportEnded: this server understands sagaxStdioEnded; an older server
      // omits the flag and a newer daemon sends no end frame.
      return userSandbox.stdioStream(principalId, { ...spec, reportEnded: true }, botId);
    },
    // once per failed start; the next turns do not mount it (#3181). The
    // person is told once in the conversation that asked for it (#5976):
    // bilingual detail, My connections fix line, only when that thread is
    // known (never a fallback post in their first bot), and as a plain
    // notice so it does not duplicate a failed tool step row.
    onStartFailure: ({ principalId, server, threadId, error, detail, endDetail, secrets }) => {
      // One line: person, exit code (or signal) and the first stderr line when
      // the relay kept them; the full scrubbed why stays in the notice / row.
      const fragment = endDetail
        ? stdioStartLogFragment(endDetail, secrets ?? [])
        : error.message.split("\n")[0]!;
      console.warn(`[mcp] "${server}" stopped before its first answer in the server environment of ${principalId}; not started again for 30 min: ${fragment}`);
      if (typeof threadId !== "string" || !threadId.length) return;
      // A room (or any shared thread) gets status only; the stderr tail stays
      // on the owner's connections row and Test.
      const noticeDetail = store.groupByThread(threadId) ? { status: detail.status } : detail;
      // #6000: one wording in the person's language (same fix path as
      // step.mcpProblem.fix), never English and French in the same row.
      const notice = stdioMcpStartFailureNotice(server, noticeDetail, languageOfPerson(principalId));
      try {
        store.appendMessage(threadId, {
          role: "bot",
          kind: "activity",
          tool: {
            name: notice.name,
            ok: false,
            output: notice.output,
          },
        });
      } catch { /* a notice must never block the turn */ }
    },
  });
}
