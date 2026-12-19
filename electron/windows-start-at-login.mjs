// Windows start at sign-in, behind the same choice as the Mac login item
// (electron/open-at-login.mjs). The person accepts or declines once. Accepting
// writes the current-user Run key. When that write is refused, a logon
// scheduled task is the fallback. Declining removes both. Nothing is written
// until the choice is on or off. The value launches this app with one
// argument so the sign-in launch is the same windowless helper as on macOS.
import { execFileSync } from "node:child_process";

/** Argument on the process the sign-in entry starts. The helper reads it. */
export const OPENED_AT_LOGIN_ARG = "--sagax-opened-at-login";

export const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
export const STARTUP_NAME = "Sagax";

/** Command line stored in the Run key and in the logon task. Null when the
 * executable path is not an absolute Windows path we can quote safely. */
export function windowsExeCommand(exePath) {
  const exe = String(exePath ?? "").trim();
  const absolute = /^[A-Za-z]:\\[^"\r\n]+$/.test(exe) || /^\\\\[^"\r\n]+$/.test(exe);
  if (!absolute || exe.endsWith("\\")) return null;
  return `"${exe}" ${OPENED_AT_LOGIN_ARG}`;
}

export function runKeyAddArgs(command) {
  return ["add", RUN_KEY, "/v", STARTUP_NAME, "/t", "REG_SZ", "/d", command, "/f"];
}

export function runKeyDeleteArgs() {
  return ["delete", RUN_KEY, "/v", STARTUP_NAME, "/f"];
}

function psSingle(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

/** A logon task for the signed-in user. Interactive logon needs no password,
 * so the fallback does not prompt. The user id is read by PowerShell. */
export function logonTaskAddArgs(exePath) {
  const script = [
    `$action = New-ScheduledTaskAction -Execute ${psSingle(exePath)} -Argument ${psSingle(OPENED_AT_LOGIN_ARG)}`,
    "$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME",
    "$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited",
    `Register-ScheduledTask -TaskName ${psSingle(STARTUP_NAME)} -Action $action -Trigger $trigger -Principal $principal -Force | Out-Null`,
  ].join("; ");
  return ["-NoProfile", "-NonInteractive", "-Command", script];
}

export function logonTaskDeleteArgs() {
  const script = `Unregister-ScheduledTask -TaskName ${psSingle(STARTUP_NAME)} -Confirm:$false`;
  return ["-NoProfile", "-NonInteractive", "-Command", script];
}

/** A delete of an entry that is already gone is success. A real refusal is not. */
export function startupDeleteSucceeded(result) {
  if (result?.ok) return true;
  const text = `${result?.stderr ?? ""}\n${result?.stdout ?? ""}`.toLowerCase();
  return /unable to find|cannot find|does not exist|no matching|introuvable|n'existe pas|aucun objet/.test(text);
}

function call(run, program, args) {
  try {
    const result = run(program, args);
    if (!result || typeof result !== "object") return { ok: false, status: 1, stdout: "", stderr: "" };
    return result;
  } catch (error) {
    return { ok: false, status: 1, stdout: "", stderr: String(error?.message ?? error) };
  }
}

/**
 * Adds or removes the Windows startup entry. `run(program, args)` executes
 * one `reg` or `schtasks` command and returns `{ ok, status, stdout, stderr }`.
 * On: the Run key, and a logon task only when the Run key is refused. A
 * leftover task is removed once the Run key is in place, so sign-in starts
 * the app once. Off: both entries are removed.
 */
export function applyWindowsStart({ choice, exePath, run }) {
  if (choice !== "on" && choice !== "off") return { applied: false, openAtLogin: false };
  if (typeof run !== "function") return { applied: false, openAtLogin: false };
  if (choice === "off") {
    const key = call(run, "reg", runKeyDeleteArgs());
    const task = call(run, "powershell.exe", logonTaskDeleteArgs());
    return { applied: startupDeleteSucceeded(key) && startupDeleteSucceeded(task), openAtLogin: false };
  }
  const command = windowsExeCommand(exePath);
  if (!command) return { applied: false, openAtLogin: false };
  const added = call(run, "reg", runKeyAddArgs(command));
  if (added.ok) {
    call(run, "powershell.exe", logonTaskDeleteArgs());
    return { applied: true, openAtLogin: true, via: "run-key" };
  }
  const task = call(run, "powershell.exe", logonTaskAddArgs(exePath));
  if (task.ok) return { applied: true, openAtLogin: true, via: "logon-task" };
  return { applied: false, openAtLogin: false };
}

/** The real `reg` / `schtasks` of this Windows session. Tests pass their own `run`. */
export function windowsCommandRunner(program, args) {
  try {
    const stdout = execFileSync(program, args, {
      windowsHide: true,
      timeout: 15_000,
      encoding: "utf8",
    });
    return { ok: true, status: 0, stdout: String(stdout ?? ""), stderr: "" };
  } catch (error) {
    return {
      ok: false,
      status: typeof error?.status === "number" ? error.status : 1,
      stdout: String(error?.stdout ?? ""),
      stderr: String(error?.stderr ?? error?.message ?? ""),
    };
  }
}
