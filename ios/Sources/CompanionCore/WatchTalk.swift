// Push-to-talk on Apple Watch (#5129, D-20261120-004): hold the mic, speak,
// let go. The words are heard by the app's own speech to text (the voice
// notes' `/voice/transcribe`, `transcribeRecording`), go to the bot as a
// call turn (`voiceCall`, like the phone's Push to Talk, so the bot answers
// in its spoken register), and the answer is shown in the watch's chat and
// read aloud by the app's own reader (MessageSpeaker) in the bot's voice.
// Continuous call (Call button) is WatchCall (#5649): same STT / voiceCall /
// speak path when the watch is alone; the phone's CallController when near.
//
// What is decided here, apart from the microphone and the speaker: the call
// id, when the bot's turn still runs, and which voice settings apply.
import Foundation

public enum WatchTalk {
    public enum Phase: CaseIterable, Equatable {
        case idle, listening, hearing, sending, waiting, speaking

        public var showsTypingIndicator: Bool { self == .waiting }

        public var showsListeningDisk: Bool {
            switch self {
            case .listening, .hearing, .sending: true
            case .idle, .waiting, .speaking: false
            }
        }
    }

    /// A call id of the watch: never `ptt-`, which the server answers as a
    /// phone Push to Talk push (server/push/ptt.ts).
    public static let callPrefix = "watch-"
    /// How long the watch waits for an answer to say aloud; the text still
    /// lands in the chat after it.
    public static let answerWait: TimeInterval = 180
    /// How often the watch looks for the answer while it waits.
    public static let answerPoll: TimeInterval = 1.5

    /// Holding to talk is offered as soon as one speech to text engine of the
    /// server hears this person for this bot (`/voice/transcribe`: xAI or
    /// OpenAI, the next one taking over when one fails, empty credits
    /// included), never xAI alone: `available` of `/voice/status`
    /// (server/voice/voice-mode.ts), the verdict the phone's voice notes
    /// read (Session.transcribeVoiceNote). The watch has no speech
    /// recognizer of its own (no Speech framework on watchOS); the answer is
    /// read by any voice the person has (MessageSpeaker: their provider, the
    /// computer's voice, else the watch's own). `provider` and `realtime`
    /// say nothing here: the first is always "xai", the second is the call's.
    public static func offersHold(_ status: VoiceModeStatus?) -> Bool {
        status?.available == true
    }

    public static func callId() -> String { callPrefix + UUID().uuidString.lowercased() }
    public static func utteranceId() -> String { "utt-" + UUID().uuidString.lowercased() }

    /// The turn of this conversation still runs. A wait on a teammate is not
    /// the bot's own work (the roster's rule); a wait on the person counts,
    /// and `Walkie.settledReply` then says only its question.
    public static func turnRuns(_ bot: Bot?, threadId: String) -> Bool {
        guard let bot else { return false }
        if let thread = bot.statusThreads.first(where: { $0.threadId == threadId }) {
            return thread.isWorking && !thread.isWaitingOnTeammate
        }
        return bot.busy == true && bot.waitingOnTeammate != true
    }

    /// The person's voice settings as their app keeps them on the server
    /// (the call seeds the phone from the same preference); the defaults
    /// when there are none.
    public static func voiceSettings(preferences: [String: String]) -> VoiceModeSettings {
        VoiceModeSettings.decode(preferences[VoiceModeSettings.storageKey])
    }
}
