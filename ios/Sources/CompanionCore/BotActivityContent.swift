import Foundation

/// Mutable Live Activity state shared by the app and widget. An activity is
/// per bot, but its current request may belong to any of that bot's threads.
public struct BotActivityContent: Codable, Hashable, Sendable {
    public var face: String
    public var kind: String
    public var headline: String
    public var line: String
    /// Optional to decode activities created before thread-aware routing.
    /// Never fall back to the activity's immutable, original thread.
    public var threadId: String?
    public var requestId: String?
    public var options: [String]
    /// #2909: the short label of each option, in order, when the server
    /// sent them (optional: older servers and local frames have none).
    public var optionLabels: [String]?
    public var isPermission: Bool
    public var since: Date

    public init(
        face: String,
        kind: String,
        headline: String,
        line: String,
        threadId: String,
        card: OptionCard?,
        since: Date
    ) {
        self.face = face
        self.kind = kind
        self.headline = headline
        self.line = line
        self.threadId = threadId
        self.requestId = card?.isPending == true ? card?.requestId : nil
        // Compact surfaces cannot show the reviewed SKILL.md. Keep the
        // alert, but require opening chat before answering a skill request.
        self.options = card?.isPending == true && card?.readBeforeAnswer != true ? (card?.options ?? []) : []
        self.optionLabels = nil
        self.isPermission = card?.isPermission ?? false
        self.since = since
    }

    /// #2909: the buttons the activity shows, each titled whole, or none
    /// (Open only) when the options cannot all be shown whole.
    public var answerButtons: [NotificationChoiceLabels.Answer] {
        NotificationChoiceLabels.answers(
            for: options, given: optionLabels, limit: NotificationChoiceLabels.compactMax
        ) ?? []
    }

    /// The widget and intent handler use the same exact request target.
    /// Legacy content can remain visible, but cannot offer approval buttons.
    public var approvalThreadId: String? {
        guard kind == "needsYou", let threadId, !threadId.isEmpty,
              let requestId, !requestId.isEmpty, !answerButtons.isEmpty else { return nil }
        return threadId
    }

    /// A rendered button can outlive the ask it displayed. Refuse stale or
    /// legacy intent payloads rather than approving another thread's request.
    public func canAnswer(threadId: String, requestId: String, choice: String, isPermission: Bool) -> Bool {
        approvalThreadId == threadId && self.requestId == requestId
            && options.contains(choice) && self.isPermission == isPermission
    }
}
