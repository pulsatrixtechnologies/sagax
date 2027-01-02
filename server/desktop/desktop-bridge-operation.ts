/** The operation schema of a desktop bridge call and what each action needs:
 * moved out of desktop-bridge.ts (file-size ratchet) without a behavior
 * change. desktop-bridge.ts re-exports every name below. */
import { z } from "zod";

import { LOCAL_MODEL_JSON_BYTES, localModelJsonLimit } from "../../electron/local-models.mjs";

// oxlint-disable-next-line no-control-regex
export const NO_CONTROL = /^[^\u0000-\u001f\u007f]*$/;

/** The capabilities a desktop reports at registration (desktop-bridge-registration.ts
 * plugs this schema into desktopBridgeRegistration). It lives here, not in
 * desktop-bridge.ts, so this file never imports its parent: the pair used to
 * import each other and madge counted the cycle (#8824). */
export const desktopBridgeCapabilities = z.object({
  shell: z.boolean(), files: z.boolean(), fetch: z.boolean(), browser: z.boolean(), computer: z.boolean(), localVm: z.boolean(),
  /** Optional so a desktop that predates local models still registers. */
  localModels: z.boolean().optional(),
  /** The Apple apps of a Mac (electron/mac-apps.mjs). Optional for older desktops. */
  macApps: z.boolean().optional(),
  /** The media paths of the person's local servers (images, speech,
   * transcription, voices; D-20261129-059). A desktop without it is never
   * sent one (`request`). */
  localMedia: z.boolean().optional(),
  /** A local chat of up to 32 MiB, its answer streamed back in blocks
   * (#5922). A desktop without it takes 1 MB of chat JSON and answers in
   * one body (`request` refuses it a larger chat). */
  localChatStream: z.boolean().optional(),
  agentSessions: z.boolean().optional(),
  /** write_file with `exclusive` creates a file and never replaces one
   * (#8850). A desktop without it is sent no returned file. */
  returnRead: z.boolean().optional(),
  chunkedReturn: z.boolean().optional(),
  exclusiveWrite: z.boolean().optional(),
}).strict();
export type DesktopBridgeCapabilities = z.infer<typeof desktopBridgeCapabilities>;

// The Apple apps of the person's Mac (Messages, Mail, Calendar, Contacts,
// Reminders, Notes) are one action, "mac_app": the server's bots call them on
// the person's own Mac through their signed-in desktop app, which runs them
// with osascript/JXA (electron/mac-apps.mjs) when the person turned that app on
// there. In solo mode the same tools run in-process (server/imessage/imessage-mcp.ts).
export const DESKTOP_BRIDGE_ACTIONS = [
  "run_command", "read_file", "write_file", "list_files", "search_files", "fetch_url", "browse",
  "computer_tools", "computer_call", "vm_status", "vm_start", "vm_run_command", "vm_create", "stage_file",
  // Unpack a staged archive next to it (electron/archive-extract.mjs).
  "extract_archive",
  // The person's own Local VM from their Computer tab (desktop-bridge-routes.ts).
  "vm_stop", "vm_pause", "vm_resume", "vm_setup", "vm_install", "vm_screenshot", "vm_computer_call",
  // One allowlisted call to a loopback model the desktop published (endpoint id, never a URL).
  "local_model",
  // The in-chat terminal the person opened on their computer or its Local VM
  // (server/desktop/desktop-terminal.ts): the app connects back with the ticket.
  "terminal_open", "vm_terminal_open",
  // One Apple app tool on the person's Mac (tool_name + bounded arguments).
  "mac_app", "agent_sessions",
] as const;
export type DesktopBridgeAction = (typeof DESKTOP_BRIDGE_ACTIONS)[number];

/** The chat paths a local_model call carries (the model picker). The
 * organization server's proxy carries exactly these, plus the media paths
 * below (server/desktop/desktop-local-models.ts). */
export const LOCAL_MODEL_CHAT_PATHS = ["/models", "/chat/completions", "/messages"] as const;
/** GAP-5a (#9211): the one path that downloads a model onto the computer.
 * Only local-model-transfers.ts sends it, for an Ollama endpoint; the chat
 * proxy (desktop-local-models.ts) never carries it. Keep in step with PATHS
 * in electron/local-models.mjs (electron/local-models.node-test.mjs checks). */
export const LOCAL_MODEL_PULL_PATH = "/api/pull";
/** The media paths of D-20261129-059: the person's images and voice by
 * their own computer. Keep in step with LOCAL_MEDIA_PATHS in
 * electron/local-models.mjs (electron/local-models.node-test.mjs checks). */
export const LOCAL_MEDIA_HTTP_PATHS = ["/images/generations", "/audio/speech", "/audio/transcriptions", "/voices", "/audio/voices", "/systemone"] as const;
/** What any result may weigh, read before the job it answers is known. */
export const DESKTOP_RESULT_BYTES = 4_000_000;
/** A local model's result: a 12 MB image or an 8 MB spoken answer in base64. */
export const LOCAL_MODEL_RESULT_BYTES = 16 * 1024 * 1024;

export const desktopBridgeOperation = z.object({
  action: z.enum(DESKTOP_BRIDGE_ACTIONS),
  path: z.string().max(4096).optional(),
  content: z.string().max(1_500_000).optional(),
  encoding: z.enum(["utf8", "base64"]).optional(),
  /** stage_file can carry the server's largest accepted video in chunks. */
  offset: z.number().int().min(0).optional(),
  max_bytes: z.number().int().min(1).max(1_000_000).optional(),
  command: z.string().max(100_000).optional(),
  cwd: z.string().max(4096).optional(),
  timeout_seconds: z.number().min(1).max(600).optional(),
  pattern: z.string().max(1000).optional(),
  glob: z.string().max(400).optional(),
  url: z.string().max(4096).optional(),
  screenshot: z.boolean().optional(),
  tool_name: z.string().max(100).optional(),
  arguments: z.record(z.string(), z.unknown()).optional(),
  container: z.string().max(200).optional(),
  /** stage_file, extract_archive: the file name in the desktop's attachments folder. */
  name: z.string().max(255).optional(),
  final: z.boolean().optional(),
  /** write_file: create the file, and fail when the name exists (a link
   * included) instead of replacing it. */
  transfer: z.string().uuid().optional(),
  position: z.number().int().nonnegative().optional(),
  returnRead: z.literal(true).optional(),
  exclusive: z.literal(true).optional(),
  /** local_model: an endpoint id the desktop published. Not a URL. */
  endpoint: z.string().max(40).optional(),
  http_method: z.enum(["GET", "POST"]).optional(),
  http_path: z.enum([...LOCAL_MODEL_CHAT_PATHS, LOCAL_MODEL_PULL_PATH, ...LOCAL_MEDIA_HTTP_PATHS]).optional(),
  /** local_model JSON body. Never logged. */
  json: z.string().optional(),
  /** local_model: a transcription's multipart body in base64 (3 MB of
   * audio at most). Never logged. */
  body_base64: z.string().max(4_000_000).regex(/^[A-Za-z0-9+/]*={0,2}$/).optional(),
  /** local_model: that body's type, its boundary included. */
  content_type: z.string().max(200).regex(NO_CONTROL).optional(),
  /** run_command, vm_run_command: the command variables the person exposed
   * to this bot (server/vault/credential-command-env.ts), merged into the
   * command's environment on the desktop. Never logged. */
  env: z.record(z.string().regex(/^[A-Z_][A-Z0-9_]{0,63}$/), z.string().max(100_000)).optional(),
  /** #2828: the asking bot's own temporary folder on the desktop and in the
   * Local VM (a hash of the bot, never its id). The person's other bots'
   * folders stay within reach (#3582). */
  tmp_scope: z.string().regex(/^[a-f0-9]{16}$/).optional(),
}).strict().refine(operation => operation.action === "read_file" || (operation.offset ?? 0) <= 1024 * 1024 * 1024,
  { path: ["offset"], message: "Invalid staging offset" }).refine((operation) => operation.json === undefined || Buffer.byteLength(operation.json) <= localModelJsonLimit(operation), { path: ["json"], message: "The local model request is too large." });
export type DesktopBridgeOperation = z.infer<typeof desktopBridgeOperation>;

/** A local_model call to a media path, or carrying a media body: only a
 * desktop that registered `localMedia` is sent one. */
export function isLocalMediaOperation(operation: DesktopBridgeOperation): boolean {
  return operation.action === "local_model" && ((LOCAL_MEDIA_HTTP_PATHS as readonly string[]).includes(operation.http_path ?? "")
    || operation.body_base64 !== undefined || operation.content_type !== undefined);
}

/** A local chat over the 1 MB a desktop took before `localChatStream`. */
export function isLargeLocalChat(operation: DesktopBridgeOperation): boolean {
  return operation.action === "local_model" && operation.json !== undefined && Buffer.byteLength(operation.json) > LOCAL_MODEL_JSON_BYTES;
}

/** Which capability an action needs; the desktop checks it again. */
export function desktopBridgeCapability(action: DesktopBridgeAction): keyof DesktopBridgeCapabilities {
  switch (action) {
    case "run_command": case "terminal_open": return "shell";
    case "read_file": case "write_file": case "list_files": case "search_files": case "stage_file": case "extract_archive": return "files";
    case "fetch_url": return "fetch";
    case "browse": return "browser";
    case "computer_tools": case "computer_call": return "computer";
    case "vm_status": case "vm_start": case "vm_run_command": case "vm_create":
    case "vm_stop": case "vm_pause": case "vm_resume": case "vm_setup": case "vm_install": case "vm_screenshot": case "vm_computer_call": case "vm_terminal_open": return "localVm";
    case "local_model": return "localModels";
    case "mac_app": return "macApps";
    case "agent_sessions": return "agentSessions";
  }
}
