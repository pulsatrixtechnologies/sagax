// Full-duplex is on for every channel. The switch is gone. The server
// runs that path unless SAGAX_VOICE_FULL_DUPLEX=0. A stored off is ignored.

/** Rev 3 marked a person's own choice. The choice is no longer read. */
export const FULL_DUPLEX_REV = 3;

export interface VoiceBuildChannel {
  /** Vite DEV / unpackaged Electron */
  dev?: boolean;
  /** iOS TestFlight (sandbox receipt) */
  testFlight?: boolean;
  /** App Store or an explicit public channel */
  publicRelease?: boolean;
}

/** Full-duplex is on for every channel. */
export function defaultFullDuplex(_channel: VoiceBuildChannel = {}): boolean {
  return true;
}

function envFlag(name: string): boolean {
  try {
    const meta = import.meta as { env?: Record<string, unknown> };
    if (meta.env?.[name] === true || meta.env?.[name] === "true") return true;
  } catch {
    /* no import.meta.env */
  }
  try {
    if (typeof process !== "undefined" && process.env?.[name] === "1") return true;
  } catch {
    /* no process */
  }
  return false;
}

/** This computer's channel. Tests pass an explicit object instead. */
export function thisVoiceBuild(): VoiceBuildChannel {
  return {
    dev: envFlag("DEV"),
    publicRelease: envFlag("SAGAX_PUBLIC_RELEASE"),
  };
}
