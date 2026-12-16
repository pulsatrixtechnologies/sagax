// The control channel registry. Each relay (clip, audio, screens) registers
// its cap here from its own file, so a future lot adds one file and never
// touches the session or the route. The registry starts empty; the relays
// land in later lots.
export interface ControlChannel {
  /** Cap name the channel answers for ("clip", "audio", "screens"). */
  cap: string;
}

export interface RemoteControlChannels {
  register(cap: string, channel: ControlChannel): void;
  /** The caps registered so far, in registration order, once each. */
  caps(): string[];
}

export function createRemoteControlChannels(): RemoteControlChannels {
  const channels = new Map<string, ControlChannel>();
  return {
    register(cap, channel) { channels.set(cap, channel); },
    caps() { return [...channels.keys()]; },
  };
}