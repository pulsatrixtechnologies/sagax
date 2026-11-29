// Continuous voice call on Apple Watch (#5649, D-20261128-031): hold-to-talk
// stays the default; a Call button starts a continuous call. Preferred path is
// the paired iPhone's CallController through WCSession. Alone (phone
// unreachable, watch has network), the watch runs chunked turns on the same
// WatchTalk path (transcribeRecording, voiceCall, MessageSpeaker). Accounts
// and paid-key fallback follow the phone's voice status (#5586).
import Foundation

public enum WatchCall {
    /// A continuous-call id of the watch. Distinct from hold-to-talk's
    /// `watch-` (WatchTalk.callPrefix) and from the phone's `call-` /
    /// `ptt-`, so the server and the transcript card can tell them apart.
    public static let callPrefix = "watch-call-"
    /// Longest one spoken turn on the watch-alone path before it is sent.
    public static let maxTurnSeconds: Double = 20
    /// Silence after speech that ends a turn on the watch-alone path.
    public static let silenceSeconds: Double = 1.2
    /// Loudness floor (VoiceNoteRecording.level 0...1) that counts as speech.
    public static let speechFloor: Double = 0.02
    /// Speech must last at least this long before silence can end the turn.
    public static let minSpeechSeconds: Double = 0.35
    /// How often the recorder's levels are sampled (VoiceNoteRecorder tick).
    public static let levelInterval: TimeInterval = 0.08

    /// Continuous call is offered when the phone's live call would run on the
    /// realtime voice (`realtimeCallReady`). Hold-to-talk stays on
    /// `WatchTalk.offersHold` (`available`, any STT). Nil status offers nothing.
    public static func offersContinuous(_ status: VoiceModeStatus?) -> Bool {
        status?.realtimeCallReady == true
    }

    public static func callId() -> String { callPrefix + UUID().uuidString.lowercased() }

    /// Whether the recent metering says this turn should end: speech was
    /// heard, then silence for `silenceSeconds`, or the turn hit `maxTurnSeconds`.
    public static func shouldEndTurn(
        levels: [Double],
        elapsedSeconds: Double,
        sampleInterval: TimeInterval = levelInterval,
        maxSeconds: Double = maxTurnSeconds,
        silence: Double = silenceSeconds,
        floor: Double = speechFloor,
        minSpeech: Double = minSpeechSeconds
    ) -> Bool {
        guard elapsedSeconds >= minSpeech else { return false }
        if elapsedSeconds >= maxSeconds { return true }
        guard sampleInterval > 0, silence > 0 else { return false }
        let need = Int(ceil(silence / sampleInterval))
        guard levels.count >= need else { return false }
        let tail = levels.suffix(need)
        guard tail.allSatisfy({ $0 < floor }) else { return false }
        let earlier = levels.dropLast(need)
        return earlier.contains { $0 >= floor }
    }
}

/// WCSession keys the watch and the phone share for a continuous call relay
/// (#5649): start asks the phone's CallController; end hangs it up.
public enum WatchCallRelay {
    public static let startKey = "sagax.watch.call.start"
    public static let endKey = "sagax.watch.call.end"
    public static let endedKey = "sagax.watch.call.ended"
    public static let botIdKey = "botId"
    public static let threadIdKey = "threadId"
    public static let okKey = "ok"
    public static let errorKey = "error"

    public static func startMessage(botId: String, threadId: String) -> [String: Any] {
        [startKey: true, botIdKey: botId, threadIdKey: threadId]
    }

    public static func endMessage() -> [String: Any] { [endKey: true] }

    public static func parseStart(_ message: [String: Any]) -> (botId: String, threadId: String)? {
        guard message[startKey] as? Bool == true,
              let botId = message[botIdKey] as? String, !botId.isEmpty,
              let threadId = message[threadIdKey] as? String, !threadId.isEmpty
        else { return nil }
        return (botId, threadId)
    }

    public static func isEnd(_ message: [String: Any]) -> Bool {
        message[endKey] as? Bool == true
    }

    public static func isEndedNotice(_ message: [String: Any]) -> Bool {
        message[endedKey] as? Bool == true
    }
}
