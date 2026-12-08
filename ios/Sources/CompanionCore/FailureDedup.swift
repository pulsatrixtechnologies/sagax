import Foundation

/// One error per bot and cause in a conversation (the maintainer,
/// 2026-10-27): a person who sends again while a bot cannot answer must not
/// see the thread fill with the same failed row and the same access card each
/// time. The same rule as the desktop's shared/failure-dedup.ts
/// (`repeatedFailureIds`): within a thread, only the last row of each failure
/// is drawn since that bot last answered. A reply from that bot in between
/// means the cause went away, so a later failure shows again.
public enum FailureDedup {
    /// What makes two rows the same failure, or nil for any other row.
    /// A failed turn (`error: <cause>`, `tool.ok == false`) keys on its bot
    /// and its cause with the whitespace collapsed; an access card on its
    /// bot, its reason and its engine.
    public static func key(_ message: Message, threadBotId: String = "") -> String? {
        guard message.role == .bot else { return nil }
        if message.kind == .access, let access = message.access {
            let bot = nonEmpty(access.botId) ?? nonEmpty(message.from?.botId) ?? threadBotId
            return ["access", bot, access.reason, access.engine].joined(separator: "\u{0}")
        }
        guard message.kind == .activity, let tool = message.tool, tool.ok == false,
              let cause = failedTurnCause(tool.name) else { return nil }
        let bot = nonEmpty(message.from?.botId) ?? threadBotId
        return ["error", bot, collapse(cause)].joined(separator: "\u{0}")
    }

    /// The ids of rows that repeat a failure shown later in the same
    /// stretch: only the last of each is drawn.
    public static func repeatedIds(_ messages: [Message], threadBotId: String = "") -> Set<String> {
        var hidden = Set<String>()
        var latest: [String: String] = [:]
        var replies: [String] = []
        for message in messages {
            if let bot = answeredBy(message, threadBotId: threadBotId) {
                latest = latest.filter { botOf(key: $0.key) != bot }
                if let text = message.text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    replies.append(text)
                    if replies.count > recentReplies { replies.removeFirst() }
                }
                continue
            }
            guard let key = key(message, threadBotId: threadBotId) else { continue }
            if key.hasPrefix("error\u{0}"), let name = message.tool?.name, let cause = failedTurnCause(name),
               isRouteRefusal(cause) || repeatsReply(cause, replies: replies) {
                hidden.insert(message.id)
                continue
            }
            if let earlier = latest[key] { hidden.insert(earlier) }
            latest[key] = message.id
        }
        return hidden
    }

    /// The bot replies a failed row is compared with: the turn's own is among the latest.
    static let recentReplies = 8

    /// Whether a failed row's cause is only the bot's own reply, already in
    /// the thread (shared/failed-turn.ts `failedTurnRepeatsReply`): a turn
    /// the engine flagged after it answered. Such a row is never drawn; the
    /// reply above it is the answer.
    public static func repeatsReply(_ cause: String, replies: [String]) -> Bool {
        var head = cause
        for marker in ["\nIts last message, quoted:", " No tool calls were seen before it stopped.", " Before it stopped it made "] {
            if let range = head.range(of: marker) { head = String(head[..<range.lowerBound]) }
        }
        var probe = collapse(head).lowercased()
        if probe.hasSuffix("…") { probe.removeLast() }
        while let last = probe.last, last == "." || last.isWhitespace { probe.removeLast() }
        probe = String(probe.prefix(160))
        guard probe.count >= 24 else { return false }
        return replies.contains { collapse($0).lowercased().contains(probe) }
    }

    /// The reasons the server's runtime refuses a route with
    /// (shared/route-refusals.ts `ROUTE_REFUSAL`). They are the bot's to read,
    /// never the person's (M-20261207-060): a failed row stored with one of
    /// them as its cause (a server before that fix refused a bot's own turn,
    /// "Destination room includes another person's bot" in a group two
    /// people made together) is never drawn.
    static let routeRefusals: Set<String> = [
        "The addressed agent no longer exists",
        "Destination room task no longer exists",
        "Destination bot task no longer exists",
        "A confidential thread takes no part in teammate work",
        "The addressed agent is no longer a member of this room",
        "Destination room includes another person's bot",
        "Source membership or task was removed",
        "Room work cannot reach another person's bot",
        "Same-room work must stay in the originating conversation",
        "The recipient is not an allowed peer of the sender",
        "The recipient is outside the sender's owner's bots",
    ]

    /// Whether a failed row's cause is only a route refusal of the runtime.
    public static func isRouteRefusal(_ cause: String) -> Bool {
        routeRefusals.contains(collapse(cause))
    }

    /// The cause a failed-turn row carries, without its `error:` marker;
    /// nil for any other activity row (shared/failed-turn.ts).
    static func failedTurnCause(_ name: String) -> String? {
        let marker = "error:"
        guard name.hasPrefix(marker) else { return nil }
        return String(name.dropFirst(marker.count)).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func answeredBy(_ message: Message, threadBotId: String) -> String? {
        guard message.role == .bot, message.kind == .text else { return nil }
        return nonEmpty(message.from?.botId) ?? threadBotId
    }

    private static func botOf(key: String) -> String {
        let parts = key.split(separator: "\u{0}", omittingEmptySubsequences: false)
        return parts.count > 1 ? String(parts[1]) : ""
    }

    private static func collapse(_ text: String) -> String {
        text.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).joined(separator: " ")
    }

    private static func nonEmpty(_ value: String?) -> String? {
        guard let value, !value.isEmpty else { return nil }
        return value
    }
}
