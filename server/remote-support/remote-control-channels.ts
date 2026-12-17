// The control channel registry. Each relay (clip, audio, screens) registers
// its cap here from its own file, so a future lot adds one file and never
// touches the session or the route. The registry starts empty; the relays
// land in later lots.
export interface ControlChannel {
  /** Cap name the channel answers for ("clip", "audio", "screens"). */
  cap: string;
  /** Handle one viewer text message for this cap: true when the channel
   * consumed it (accepted or refused), false to pass it on. */
  onMessage?(record: Record<string, unknown>): boolean;
}

export interface RemoteControlChannels {
  register(cap: string, channel: ControlChannel): void;
  /** The caps registered so far, in registration order, once each. */
  caps(): string[];
  /** Call the channels the viewer agreed to, in registration order; the
   * first that consumes the message wins. */
  dispatch(record: Record<string, unknown>, agreed: readonly string[]): boolean;
}

export function createRemoteControlChannels(): RemoteControlChannels {
  const channels = new Map<string, ControlChannel>();
  return {
    register(cap, channel) { channels.set(cap, channel); },
    caps() { return [...channels.keys()]; },
    dispatch(record, agreed) {
      for (const [cap, channel] of channels) {
        if (!agreed.includes(cap) || !channel.onMessage) continue;
        if (channel.onMessage(record)) return true;
      }
      return false;
    },
  };
}