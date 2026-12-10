import Foundation

/// How a teammate's work ended, as the data its result row carries
/// (shared/handoff-outcome.ts, `tool.outcome`): the status, the reason as a
/// code, the wait that ran out, the work thread, the message that held the
/// question the work waited on, and who asked. A row stored before the
/// record existed has none and keeps reading as its stored words.
public struct HandoffOutcome: Codable, Hashable, Sendable {
    public struct Asker: Codable, Hashable, Sendable {
        public var botId: String
        public var name: String

        public init(botId: String, name: String) {
            self.botId = botId
            self.name = name
        }
    }

    /// "completed", "failed", "cancelled" or "expired".
    public var status: String
    /// Why it did not complete ("no_answer", "stalled", "refused", ...).
    public var reason: String?
    /// The wait that ran out, in ms, for "no_answer".
    public var waitMs: Double?
    public var threadId: String
    public var questionMessageId: String?
    public var askedBy: Asker?

    public init(status: String, reason: String? = nil, waitMs: Double? = nil, threadId: String, questionMessageId: String? = nil, askedBy: Asker? = nil) {
        self.status = status
        self.reason = reason
        self.waitMs = waitMs
        self.threadId = threadId
        self.questionMessageId = questionMessageId
        self.askedBy = askedBy
    }

    /// A status this app says in words: work that did not complete.
    public var isUnfinished: Bool {
        status == "failed" || status == "cancelled" || status == "expired"
    }
}

/// The desktop's words for a hand-off that did not complete
/// (src/lib/handoff-outcome-words.ts): the same catalog keys, so the chat
/// row and the conversation list say what the desktop says.
public enum HandoffOutcomeWords {
    static let expired: [String: String] = [
        "question_gone": "chat.handoffOutcome.expired.questionGone",
        "never_started": "chat.handoffOutcome.expired.neverStarted",
        "not_resumed": "chat.handoffOutcome.expired.notResumed",
    ]
    static let failed: [String: String] = [
        "stalled": "chat.handoffOutcome.failed.stalled",
        "interrupted": "chat.handoffOutcome.failed.interrupted",
        "budget": "chat.handoffOutcome.failed.budget",
        "provider_error": "chat.handoffOutcome.failed.providerError",
        "denied": "chat.handoffOutcome.failed.denied",
        "incomplete": "chat.handoffOutcome.failed.incomplete",
    ]

    /// "0 ms", "51 s", "1 m 40 s", "4 h", "2 h 5 m": language neutral, as
    /// the desktop's formatDuration (src/lib/usage-trace.ts).
    public static func duration(_ ms: Double) -> String {
        guard ms.isFinite, ms >= 0 else { return "" }
        if ms < 1_000 { return "\(Int(ms.rounded())) ms" }
        let seconds = Int(min((ms / 1_000).rounded(), 1e12))
        if seconds < 60 { return "\(seconds) s" }
        let minutes = seconds / 60
        if minutes < 60 { return seconds % 60 == 0 ? "\(minutes) m" : "\(minutes) m \(seconds % 60) s" }
        let hours = minutes / 60
        return minutes % 60 == 0 ? "\(hours) h" : "\(hours) h \(minutes % 60) m"
    }

    /// What happened to the work, as the words after the names of its row.
    /// Empty for work that completed.
    public static func say(_ outcome: HandoffOutcome, words: StepWords) -> String {
        switch outcome.status {
        case "cancelled":
            return words.t("chat.handoffOutcome.cancelled.plain")
        case "expired":
            if outcome.reason == "no_answer" {
                if let wait = outcome.waitMs, wait.isFinite, wait > 0 {
                    return words.t("chat.handoffOutcome.expired.noAnswerIn", ["duration": duration(wait)])
                }
                return words.t("chat.handoffOutcome.expired.noAnswer")
            }
            return words.t(outcome.reason.flatMap { expired[$0] } ?? "chat.handoffOutcome.expired.plain")
        case "failed":
            if outcome.reason == "refused" { return words.t("chat.handoffOutcome.refused.plain") }
            return words.t(outcome.reason.flatMap { failed[$0] } ?? "chat.handoffOutcome.failed.plain")
        default:
            return ""
        }
    }

    /// The conversation list's line. `own`: the line sits on the row of the
    /// bot that did the work, whose name is already there, so it says who
    /// the work was for; otherwise whose work it was.
    public static func preview(_ outcome: HandoffOutcome, worker: String?, own: Bool, words: StepWords) -> String {
        let said = say(outcome, words: words)
        let asker = outcome.askedBy?.name.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if own, !asker.isEmpty { return words.t("sidebar.preview.handoffOutcome", ["asker": asker, "outcome": said]) }
        let name = worker?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return words.t("sidebar.preview.handoffOutcomeAlone", ["bot": name.isEmpty ? words.t("chat.askLine.aTeammate") : name, "outcome": said])
    }
}
