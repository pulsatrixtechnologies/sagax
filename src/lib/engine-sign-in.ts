// What an engine's sign-in is, decided in one place: whether an installed
// engine is missing its account session, whose device-code page a driver's
// code belongs on, when a device flow is unavailable for good, and which
// links a CLI may print that are safe to open. The engine setup, the sign-in
// components and the engine rows all read these; none of them may import the
// others for it.
import { ApiError, type InstanceInfo } from "@/state/store";
import type { DeviceSignInProvider } from "../../shared/device-sign-in";

/** Installed but missing the cloud account session. */
export function needsSignIn(instance: InstanceInfo | undefined): boolean {
  return instance?.snapshot.state === "available" && instance.snapshot.authenticated === false;
}

/** Whose page an engine's device code is entered at. Cursor is a page
 * without a code (`open-link`); it is not mapped here. */
export function deviceSignInProvider(driverKind: string): DeviceSignInProvider {
  if (driverKind === "grokAgent") return "grok";
  if (driverKind === "kimiAgent") return "kimi";
  if (driverKind === "minimaxCodeAgent") return "minimax";
  return "codex";
}

/** One sign-in of an engine's CLI, as the server reports it. */
export interface DeviceSignInStatus {
  phase: "waiting" | "succeeded" | "failed" | "expired" | "cancelled";
  flowId: string | null;
  authorizationUrl: string | null;
  userCode?: string;
  expiresAt: string | null;
  message?: string;
}

/** The device flow cannot run here at all (no route, no permission), as
 * opposed to a busy or rate-limited provider, which the person retries. */
export function deviceFlowUnavailable(cause: unknown): boolean {
  return cause instanceof ApiError && [401, 403, 404, 410].includes(cause.status);
}

/** The ChatGPT plan's own authorize page, or null for anything else. Never
 * turn arbitrary process output into a sign-in link; the server validates
 * this address before returning a device challenge. */
export function chatgptPlanLink(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.origin === "https://auth.openai.com" && url.pathname === "/api/accounts/authorize" &&
      !url.username && !url.password && !url.hash ? url.href : null;
  } catch { return null; }
}
