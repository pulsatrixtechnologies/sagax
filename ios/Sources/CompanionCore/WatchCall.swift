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
    /// Phone-connected calls leave "Connected" on the watch when no phone
    /// signal arrives for this long (the hang-up was lost off WCSession).
    /// A live call resets the window with `phoneAliveInterval` heartbeats.
    public static let phoneConnectedStaleSeconds: TimeInterval = 60
    /// How often the phone tells the watch a relayed call is still up.
    public static let phoneAliveInterval: TimeInterval = 20

    /// True when a phone-connected call has had no signal for `stale` seconds.
    public static func phoneConnectedExpired(
        lastHeard: Date,
        now: Date,
        stale: TimeInterval = phoneConnectedStaleSeconds
    ) -> Bool {
        now.timeIntervalSince(lastHeard) >= stale
    }

    /// Continuous call is offered when the phone's live call would run
    /// (`callRoute`: the provider the person chose, or the realtime voice).
    /// Hold-to-talk stays on
    /// `WatchTalk.offersHold` (`available`, any STT). Nil status offers nothing.
    public static func offersContinuous(_ status: VoiceModeStatus?) -> Bool {
        status?.callRoute != nil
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

    public enum TurnStep: Equatable, Sendable {
        /// keep listening
        case listen
        /// the person finished: send what was heard
        case end
        /// the microphone is not recording and is not about to: nothing will
        /// ever be heard (permission refused, the microphone could not start)
        case micStopped
    }

    /// One look at the microphone during a turn of the watch-alone call.
    /// While the microphone is still starting its meters are the ones of the
    /// turn before (they ended on a silence, or at the longest turn): read
    /// then, they ended every turn after the first at once, with nothing
    /// recorded, in a loop that never let the watch draw again (#5989).
    public static func turnStep(micStarting: Bool, micRecording: Bool, levels: [Double], elapsedSeconds: Double) -> TurnStep {
        if micStarting { return .listen }
        guard micRecording else { return .micStopped }
        return shouldEndTurn(levels: levels, elapsedSeconds: elapsedSeconds) ? .end : .listen
    }
}

/// WCSession keys the watch and the phone share for a continuous call relay
/// (#5649): start asks the phone's CallController; end hangs it up.
public enum WatchCallRelay {
    public static let startKey = "sagax.watch.call.start"
    public static let endKey = "sagax.watch.call.end"
    public static let endedKey = "sagax.watch.call.ended"
    /// Unix time (seconds) of the last "call still up" heartbeat.
    public static let aliveKey = "sagax.watch.call.alive"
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

    /// Unix time of a phone heartbeat, if this payload carries one.
    /// WCSession may deliver the number as Double or NSNumber.
    public static func aliveStamp(_ message: [String: Any]) -> TimeInterval? {
        if let stamp = message[aliveKey] as? Double { return stamp }
        if let stamp = message[aliveKey] as? NSNumber { return stamp.doubleValue }
        return nil
    }

    /// Application context with the hang-up flag set. Pairing keys stay.
    /// A pending heartbeat is dropped so the watch cannot treat the hang-up
    /// as a fresh signal.
    public static func contextMarkingEnded(_ existing: [String: Any]) -> [String: Any] {
        var context = existing
        context[endedKey] = true
        context.removeValue(forKey: aliveKey)
        return context
    }

    /// Application context with the hang-up flag cleared (a new call started).
    public static func contextClearingEnded(_ existing: [String: Any]) -> [String: Any] {
        var context = existing
        context.removeValue(forKey: endedKey)
        return context
    }

    /// Application context stamped alive. Nil when a hang-up is already
    /// pending, so a late heartbeat cannot wipe the ended flag.
    public static func contextMarkingAlive(_ existing: [String: Any], at stamp: TimeInterval) -> [String: Any]? {
        guard !isEndedNotice(existing) else { return nil }
        var context = existing
        context[aliveKey] = stamp
        return context
    }

    /// Call keys a pairing refresh must copy so it does not drop a hang-up
    /// or the latest heartbeat. An ended flag wins over a heartbeat.
    public static func callKeys(from existing: [String: Any]) -> [String: Any] {
        if isEndedNotice(existing) { return [endedKey: true] }
        if let stamp = aliveStamp(existing) { return [aliveKey: stamp] }
        return [:]
    }
}
