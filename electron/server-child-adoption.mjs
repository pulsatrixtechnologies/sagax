// The desktop owns a timed-out boot's child until it answers or exits (#6833).
// One place decides that for every caller (the boot path, a recovery restart,
// an environment switch), so a pending child can never look dead to one caller
// while another caller still owns it. The health probe arrives as `poll` and
// the capability check as `authorize`: this module decides WHO adopts a kept
// slow child and WHEN, never how the child is probed.
import { authorizeDesktopServerBoot, pollServerIdentity } from "./server-boot-probe.mjs";

// A child kept while it only takes longer than the probe's budget: poll once
// more with the listening grace, then adopt it as the server (#6833).
export async function adoptWhenReady({
  proc,
  port,
  listening,
  bootTimeoutMs,
  listeningGraceMs,
  capability,
  isCurrent,
  isShuttingDown,
  adopt,
  poll = pollServerIdentity,
  authorize = authorizeDesktopServerBoot,
  log = () => {},
  onChildReadable = () => {},
}) {
  const isOver = () => !isCurrent(proc) || isShuttingDown();
  let late;
  try {
    late = await poll({
      port,
      pid: () => proc.pid,
      bootTimeoutMs,
      isExited: isOver,
      isListening: listening.heard,
      listeningGraceMs,
    });
  } catch {
    late = { outcome: "timeout" };
  }
  // A superseded adoption (the switch already reaped the child) says nothing:
  // that caller owns the outcome from here.
  if (isOver()) return "superseded";
  if (late.outcome === "ready") {
    const identity = await authorize({
      proc, port, probe: Promise.resolve(late), identity: late, log,
      capability,
      isCurrent,
      shuttingDown: isShuttingDown,
      onChildReadable,
    });
    // adopt() only takes a child it still owns; a false answer means someone
    // else took it meanwhile and that caller handles the outcome.
    if (identity.outcome === "ready" && !isOver() && adopt(proc, port)) return "adopted";
  }
  return "failed";
}