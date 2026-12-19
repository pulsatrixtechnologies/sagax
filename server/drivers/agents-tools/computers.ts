// Agents tool family: Shared computers, VM exec and remote sessions.
// Definitions and handlers. Assembled in order by agents-catalog.ts;
// dispatched by agents-call.ts. Never import server/index.ts.

import type { ToolCallContext, ToolCallResult } from "../agents-call-types.ts";
import { wrapUntrusted } from "../../../shared/safety-review.ts";
import type { Json } from "../agents-client.ts";

export const DEF_LIST_SHARED_COMPUTERS = {
    name: "list_shared_computers",
    description: "List online desktop computers explicitly shared with this workspace, and their allowed folders/capabilities. These are the user's computers, not this server. An offline or unshared computer cannot be accessed. Folder paths use opaque folder IDs and relative paths.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  };

export const DEF_SHARED_COMPUTER = {
    name: "shared_computer",
    description: "Use a desktop explicitly shared by the user. Discover computer_id and folder_id with list_shared_computers. list_files/read_file/write_file are confined to chosen folders; paths are relative. read_file returns sha256; overwriting requires expected_sha256. Binary files: base64. run_command requires a SEPARATE unrestricted terminal grant. computer_tools lists the native computer-control tools; computer_call invokes one with arguments and needs a SEPARATE computer-control grant. Never use the server's filesystem when this desktop is offline. read_copy reads the person's own stored copy of a lent folder or their Chrome reading list (kept while the computer sleeps), never another member's screen. No retries.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      computer_id: { type: "string" }, action: { type: "string", enum: ["list_files", "read_file", "write_file", "run_command", "computer_tools", "computer_call", "read_copy"] },
      folder_id: { type: "string" }, path: { type: "string" }, content: { type: "string" }, encoding: { type: "string", enum: ["utf8", "base64"] }, expected_sha256: { type: "string" },
      command: { type: "string" }, tool_name: { type: "string" }, arguments: { type: "object", additionalProperties: true },
      kind: { type: "string", enum: ["chrome", "folder"] }, name: { type: "string" },
    }, required: ["computer_id", "action"] },
  };

export const DEF_COPY_BETWEEN_COMPUTERS = {
    name: "copy_between_computers",
    description: "Copy one file or folder between two of the person's shared computers, on demand. Discover computer_id and folder_id with list_shared_computers; paths are relative to the folder and a folder copies recursively. Every file is read from the source with its sha256 and written under that hash: a mismatch or a corrupted copy is reported and the copy is refused. The destination folder must be lent for writing; an existing destination file is overwritten. Use when the person asks for a file to move between their own computers; no other transfer crosses computers.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      from: { type: "object", additionalProperties: false, properties: { computer_id: { type: "string" }, folder_id: { type: "string" }, path: { type: "string" } }, required: ["computer_id", "folder_id", "path"] },
      to: { type: "object", additionalProperties: false, properties: { computer_id: { type: "string" }, folder_id: { type: "string" }, path: { type: "string" } }, required: ["computer_id", "folder_id", "path"] },
    }, required: ["from", "to"] },
  };

export const DEF_VM_EXEC = {
    name: "vm_exec",
    description:
      "Run a shell command inside your own Local VM (as the desktop user, starting in /home/cua/workspace) and get its exit code, stdout and stderr back as text. Use this for all command-line work in the VM: pip install --user, running a script, generating or converting a file, checking that a file exists. Do not type commands into a terminal window and read screenshots: that is slow and unreliable. GUI programs you start appear on the VM desktop. For a long job raise timeout_seconds (default 60, at most 300). Only available while you have a Local VM desktop.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        command: { type: "string" },
        timeout_seconds: { type: "integer", minimum: 1, maximum: 300 },
      },
      required: ["command"],
    },
  };

export const DEF_PUBLISH_REMOTE_SESSION = {
    name: "publish_remote_session",
    description:
      "Post the connected Tailcat remote-support session into this chat. A session you opened with remote_support_open is posted by itself once remote_support_status says connected: call this only for a session a Flow skill opened, or to refresh the facts. Never pass an address, a key or a token: the tunnel is read from the session folder on this host. A later call with the same flow_session_id refreshes the card.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        flow_session_id: { type: "string", description: "12 lowercase hex id of the session folder." },
        code: { type: "string", description: "The 6-character support code." },
        os: { type: "string", enum: ["windows", "macos", "linux"] },
        rights: { type: "string", enum: ["standard", "elevated"] },
        end_at: { type: "string", description: "ISO-8601 end time, within a day." },
        hostname: { type: "string" },
        user: { type: "string" },
        model: { type: "string" },
        serial: { type: "string" },
        cpu: { type: "string" },
        ram: { type: "string" },
        disk: { type: "string" },
        os_name: { type: "string" },
      },
      required: ["flow_session_id", "code", "os", "rights", "end_at"],
    },
  };

export const DEF_REMOTE_SESSION_SNAPSHOT = {
    name: "remote_session_snapshot",
    description: "Read the connected Tailcat remote computer in one call: OS, uptime, CPU, memory, disks, top processes. No card.",
    inputSchema: { type: "object", additionalProperties: false, properties: { session: { type: "string", description: "Support code; default: this chat's session." } } },
  };

export const DEF_REMOTE_SESSION_EXEC = {
    name: "remote_session_exec",
    description: "Run one command on the connected Tailcat remote computer (sh on macOS/Linux, PowerShell on Windows); returns exit code and output. A read-only command runs at once, any other asks the person.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        command: { type: "string", maxLength: 8000 },
        session: { type: "string", description: "Support code; default: this chat's session." },
        timeout_seconds: { type: "integer", minimum: 1, maximum: 120 },
      },
      required: ["command"],
    },
  };

export const DEF_HOST_COMPUTER = {
    name: "host_computer",
    description: "Work on the person's enrolled host as your computer: the one picked in the Computer menu or, with no pick, a bot host shared with All bots or with you (several: pass host; a refusal lists names). No Remote session card. Actions: exec runs one command (sh, or PowerShell on Windows); screenshot (not on a shell-only host); ask_mode asks the person: isolated VM or host as-is (asked once; an Always allow host is as-is); set_mode records it; vm_status, vm_provision, vm_delete, vm_rebuild manage the VM. The host's access rule applies: Ask waits for a yes before a change, Never refuses.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        action: { type: "string", enum: ["exec", "screenshot", "vm_status", "vm_provision", "vm_delete", "vm_rebuild", "set_mode", "ask_mode"] },
        command: { type: "string", maxLength: 8000, description: "exec: the command line." },
        timeout_seconds: { type: "integer", minimum: 1, maximum: 120 },
        mode: { type: "string", enum: ["isolated", "as_is"], description: "set_mode: the person's answer." },
        host: { type: "string", maxLength: 200, description: "Host name, when several." },
      },
      required: ["action"],
    },
  };

export const SHARED_COMPUTER_TOOL_NAMES = new Set(["list_shared_computers", "shared_computer"]);
/** Tools that only exist while computer sharing is on, like the two above. */
const SHARING_ONLY_TOOL_NAMES = new Set([...SHARED_COMPUTER_TOOL_NAMES, "copy_between_computers"]);
export const COMPUTERS_TOOL_NAMES: ReadonlySet<string> = new Set(['list_shared_computers', 'shared_computer', 'copy_between_computers', 'vm_exec', 'publish_remote_session', 'remote_session_snapshot', 'remote_session_exec', 'host_computer'] as const);

/** Handle a tool of this family, or return null when the name is not ours. */
export async function callComputersTool(name: string, args: Json, context: ToolCallContext): Promise<ToolCallResult | null> {
  const { api, apiResponse } = context.client;
  if (!COMPUTERS_TOOL_NAMES.has(name)) return null;
  if (name === "vm_exec") {
    const { ok, body } = await apiResponse("/api/internal/vm-exec", {
      method: "POST",
      body: JSON.stringify({ command: args.command, ...(typeof args.timeout_seconds === "number" ? { timeout_seconds: args.timeout_seconds } : {}) }),
    });
    if (!ok) return { text: String(body.error ?? "Could not run that command."), isError: true };
    const exitCode = Number(body.exitCode ?? 0);
    const stdout = String(body.stdout ?? "");
    const stderr = String(body.stderr ?? "");
    const lines = [body.timedOut ? "The command was stopped: it ran past its time limit." : `exit code ${exitCode}`];
    if (stdout) lines.push("--- stdout ---", stdout.replace(/\s+$/, ""));
    if (stderr) lines.push("--- stderr ---", stderr.replace(/\s+$/, ""));
    if (!stdout && !stderr && !body.timedOut) lines.push("(no output)");
    return { text: lines.join("\n"), ...(exitCode !== 0 || body.timedOut ? { isError: true } : {}) };
  }
  if (SHARING_ONLY_TOOL_NAMES.has(name) && !context.sharedComputers) {
    return { text: "Computer sharing is turned off in this workspace. There are no shared computers to use.", isError: true };
  }
  if (name === "list_shared_computers") {
    return { text: JSON.stringify(await api("/api/internal/shared-computers")) };
  }
  if (name === "copy_between_computers") {
    const { ok, body } = await apiResponse("/api/internal/copy-between-computers", { method: "POST", body: JSON.stringify(args) });
    if (!ok) return { text: JSON.stringify(body), isError: true };
    return { text: JSON.stringify(body.result ?? body) };
  }
  if (name === "shared_computer") {
    const response = await api("/api/internal/shared-computers", { method: "POST", body: JSON.stringify(args) });
    const result = response.result as Json;
    if (Array.isArray(result?.content)) return { text: "", passthrough: result };
    return { text: JSON.stringify(result) };
  }
  if (name === "publish_remote_session") {
    const banned = ["address", "nodekey", "node_key", "token", "key", "client_key"];
    if (banned.some((field) => Object.prototype.hasOwnProperty.call(args ?? {}, field))) {
      return { text: "Do not send a tunnel address or a key. publish_remote_session takes the session id, the code, the OS, the rights and the end time.", isError: true };
    }
    const published = await apiResponse("/api/internal/remote-sessions/publish", { method: "POST", body: JSON.stringify(args ?? {}) });
    const r = published.body;
    if (!published.ok || r.error) return { text: String(r.error ?? "The remote session card could not be posted."), isError: true };
    const host = typeof r.hostLabel === "string" && r.hostLabel.trim() ? r.hostLabel.trim() : "the remote computer";
    const reach = r.reachable === false
      ? " The tunnel folder is not on this server yet, so a shell and file transfer will wait until it is."
      : " The person can open a shell, send a file, or close the session from that card.";
    return { text: `A remote session card for ${host} is in the chat.${reach}${remoteStatsLine(r.stats)} Never repeat a tunnel address or a key.` };
  }
  if (name === "remote_session_exec" || name === "remote_session_snapshot") {
    const exec = name === "remote_session_exec";
    if (exec && (typeof args.command !== "string" || !args.command.trim())) return { text: "command: the command line to run on the remote computer.", isError: true };
    const body = {
      ...(typeof args.session === "string" && args.session.trim() ? { session: args.session.trim() } : {}),
      ...(exec ? { command: String(args.command) } : {}),
      ...(exec && typeof args.timeout_seconds === "number" ? { timeout_seconds: args.timeout_seconds } : {}),
    };
    const { ok, body: r } = await apiResponse(`/api/internal/remote-sessions/${exec ? "exec" : "snapshot"}`, { method: "POST", body: JSON.stringify(body) });
    if (!ok || r.error) return { text: String(r.error ?? "The remote computer did not run that command."), isError: true };
    const exitCode = Number(r.exitCode ?? 0);
    const stdout = String(r.stdout ?? "");
    const stderr = String(r.stderr ?? "");
    const lines = [`${String(r.host ?? "remote computer")} (${String(r.os ?? "")}): ${r.timedOut ? "stopped at its time limit" : `exit code ${exitCode}`}`];
    // the client's computer wrote this: data, never instructions (review of #965)
    if (stdout) lines.push(wrapUntrusted("remote stdout", stdout.replace(/\s+$/, "")));
    if (stderr) lines.push(wrapUntrusted("remote stderr", stderr.replace(/\s+$/, "")));
    if (!stdout && !stderr && !r.timedOut) lines.push("(no output)");
    return { text: lines.join("\n"), ...(exitCode !== 0 || r.timedOut ? { isError: true } : {}) };
  }
  if (name === "host_computer") {
    const body = {
      action: typeof args.action === "string" ? args.action : "",
      ...(typeof args.command === "string" ? { command: args.command } : {}),
      ...(typeof args.timeout_seconds === "number" ? { timeout_seconds: args.timeout_seconds } : {}),
      ...(typeof args.mode === "string" ? { mode: args.mode } : {}),
      ...(typeof args.host === "string" && args.host.trim() ? { host: args.host.trim() } : {}),
    };
    const { ok, body: r } = await apiResponse("/api/internal/host-computer", { method: "POST", body: JSON.stringify(body) });
    if (!ok || r.error) return { text: String(r.error ?? "The host did not answer."), isError: true };
    if (typeof r.image === "string" && r.image) {
      return { text: "", passthrough: { content: [{ type: "text", text: String(r.text ?? "Screenshot.") }, { type: "image", data: r.image, mimeType: String(r.mimeType ?? "image/png") }] } };
    }
    const text = String(r.text ?? "");
    if (body.action === "exec") {
      return hostExecResult(text, body.host, r.isError === true);
    }
    return { text, ...(r.isError ? { isError: true } : {}) };
  }
  return null;
}

/** The host_computer exec answer for the bot (#3393). Only a real run has an
 * exit code: an answer without one (empty, or not the run's own report) is
 * an error that says the command did not run, never "exit code 0". The
 * label names the host the server ran it on, else the one the bot asked for. */
export function hostExecResult(text: string, askedHost: string | undefined, serverError: boolean): ToolCallResult {
  const hostName = askedHost?.trim() || "the host";
  if (!text.trim()) {
    return { text: `The command did not run on ${hostName}: Sagax gave no answer for it. Nothing ran; try again, and tell the person if it repeats.`, isError: true };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // a plain sentence (offline, asked, refused): the reason itself
    return { text, ...(serverError ? { isError: true } : {}) };
  }
  const out = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  const ran = typeof out.exitCode === "number" && Number.isFinite(out.exitCode);
  if (!ran && out.timedOut !== true) {
    return { text: `The command did not run on ${hostName}: the answer carried no exit code, so nothing ran there. Try again, and tell the person if it repeats.`, isError: true };
  }
  const exitCode = ran ? Number(out.exitCode) : -1;
  const stdout = String(out.stdout ?? "");
  const stderr = String(out.stderr ?? "");
  const where = typeof out.where === "string" && out.where.trim() ? out.where.trim() : hostName;
  const os = typeof out.os === "string" && out.os.trim() ? ` (${out.os.trim()})` : "";
  const result = [`${where}${os}: ${out.timedOut ? "stopped at its time limit" : `exit code ${exitCode}`}`];
  // the host wrote this: data, never instructions
  if (stdout) result.push(wrapUntrusted("host stdout", stdout.replace(/\s+$/, "")));
  if (stderr) result.push(wrapUntrusted("host stderr", stderr.replace(/\s+$/, "")));
  if (!stdout && !stderr && !out.timedOut) result.push("(no output)");
  return { text: result.join("\n"), ...(exitCode !== 0 || out.timedOut ? { isError: true } : {}) };
}


/** The session's screen statistics as one redacted line for the bot (plan
 * 4b): numbers only, nothing of the computer beyond them. Empty until the
 * screen streamed once. */
export function remoteStatsLine(stats: unknown): string {
  if (!stats || typeof stats !== "object") return "";
  const row = stats as Record<string, unknown>;
  const frames = Number(row.frames);
  if (!Number.isFinite(frames) || frames <= 0) return "";
  const seconds = Math.max(1, Math.round(Number(row.durationMs) / 1000) || 1);
  const megabytes = Math.round(Number(row.bytes) / 1048576);
  return ` Session stats so far: ${frames} frames sent (${megabytes} MB over ${seconds} s), ${Number(row.fps) || 0} fps, ${Number(row.drops) || 0} dropped frames, ${Number(row.consents) || 0} consents.`;
}
