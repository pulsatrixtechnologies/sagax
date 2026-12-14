// The bot list on Apple Watch (#5128): each of the person's bots with its
// state and its last message, read by the phone's own roster rules, so the
// watch never says something the phone's list would not.
//
//   state: `Bot.rosterStatus(hasPendingCard:)`, the phone row's mark: a bot
//     that stopped for the person (a card to answer), a bot at work, or a
//     bot standing by (a teammate wait included, as the phone paints it).
//   last message: `rosterPreviewLine`, the line under a chat's name on the
//     phone, folded by the same transcript rules (no tool step, no digest).
//
// Pure: the watch view only lays it out.
import Foundation

/// What a watch row says about its bot.
public enum WatchBotState: Equatable, Sendable {
    /// Standing by: nothing runs and nothing waits on the person.
    case standingBy
    /// A conversation of the bot is mid-turn.
    case working
    /// The bot stopped for the person: a card waits for an answer.
    case cardToAnswer

    public init(_ status: RosterRowStatus) {
        switch status {
        case .idle: self = .standingBy
        case .working: self = .working
        case .waitingOnYou: self = .cardToAnswer
        }
    }
}

/// One bot's row on the watch.
public struct WatchBotRow: Equatable, Identifiable, Sendable {
    public let bot: Bot
    public let state: WatchBotState
    /// The line under the name on the phone; empty before the first message.
    public let preview: String
    /// When that conversation last moved (ms since 1970), nil when it never has.
    public let lastAt: Double?

    /// Keep the conversation timestamp separate from the bot's own reply.
    public let spokenAt: Double?
    public let lastWords: String

    public var pose: OwlState {
        switch state {
        case .cardToAnswer: return .alert
        case .working: return bot.activity == "thinking" ? .thinking : .working
        case .standingBy:
            if bot.waitingOnTeammate == true { return .thinking }
            if bot.unread { return .success }
            return OwlState.forMaus(bot.mascotExpression)
        }
    }

    public var id: String { bot.id }

    public init(bot: Bot, state: WatchBotState, preview: String, lastAt: Double?, lastWords: String = "", spokenAt: Double? = nil) {
        self.bot = bot
        self.state = state
        self.preview = preview
        self.lastAt = lastAt
        self.lastWords = lastWords
        self.spokenAt = spokenAt
    }
}

/// What the watch home shows (#6474). The waiting inbox is not a gate:
/// it stays one row once `.roster` is on screen.
public enum WatchHomeGate: Equatable, Sendable {
    /// The paired phone has not handed over a session.
    case notConnected
    /// A session is here and the fleet has not answered yet.
    case loading
    /// The fleet request never reached the server.
    case serverUnreachable
    /// The server answered with a refusal or a body this build could not read.
    case couldNotLoad
    /// The fleet answered and this person has no bot.
    case noBot
    /// The person's bots are on screen. Waiting is one row among them.
    case roster
}

public enum WatchRoster {
    /// Newest messages per bot the list asks for: enough for the preview's
    /// fold to find the bot's last words behind a few tool steps.
    public static let messagesPerBot = 6

    /// Bots the watch lists. The fleet is already this session's list, the
    /// same one the phone shows, so a second owner filter is not applied.
    /// Hidden bots stay out. A recorded owner is kept: a personal computer
    /// stores a principal id on each bot, and the watch session does not
    /// carry that id. Dropping those bots leaves only the waiting inbox.
    public static func listed(_ bots: [Bot]) -> [Bot] {
        bots.filter { $0.hidden != true }
    }

    /// The home, from the session and the last fleet attempt. A failed
    /// refresh after a list was shown keeps `.roster` (the rows stay).
    /// - Parameter activeCards: display cards on screen (#6827). A card
    ///   whose sender is hidden leaves no page, and an empty deck shows the
    ///   same as no card: the gate counts pages, not cards.
    public static func home(hasClient: Bool, loaded: Bool, failed: Bool, unreachable: Bool, count: Int, activeCards: Int = 0) -> WatchHomeGate {
        if !hasClient { return .notConnected }
        if !loaded {
            if !failed { return .loading }
            return unreachable ? .serverUnreachable : .couldNotLoad
        }
        // A deck with pages is the home even with no bot kept (#6827): the
        // stack draws ahead of the hub, and the hub is one button away.
        if activeCards > 0 { return .roster }
        if count == 0 { return .noBot }
        return .roster
    }

    /// A fleet request that never got an answer. A refusal, and a body this
    /// build could not read, are not "the server is unreachable".
    public static func serverUnreachable(_ error: Error) -> Bool {
        guard let api = error as? APIError else { return error is URLError }
        if case let .transport(detail) = api {
            return detail != "The computer sent something this app couldn't read."
        }
        return false
    }

    /// Turning the crown browses without changing the kept bot.
    public static func page(in rows: [WatchBotRow], current: String?, kept: String) -> String? {
        WatchChosenBot.retainedId(storedId: current, rows: rows)
            ?? WatchChosenBot.retainedId(storedId: kept, rows: rows)
            ?? rows.first?.id
    }

    /// The rows, in the order given (the list keeps the server's order).
    /// - Parameters:
    ///   - transcripts: the fleet hydrated as the phone does it.
    ///   - cardBots: bots with a card waiting on the person (the watch's
    ///     "To answer" list, the same one the inbox shows).
    ///   - detail: how much working-out a preview may show; the watch chat
    ///     shows none, so neither does its list.
    public static func rows(
        _ bots: [Bot],
        transcripts: CompanionState,
        cardBots: Set<String>,
        detail: ActivityDetail = .forToolCalls(false)
    ) -> [WatchBotRow] {
        bots.map { bot in
            let messages = transcripts.visibleTranscript(forThread: bot.threadId)
            let reply = messages.last {
                $0.role == .bot && ($0.kind == .text || $0.kind == .options)
                    && !isSettledPermission($0) && !previewText(of: $0).isEmpty
            }
            return WatchBotRow(
                bot: bot,
                state: WatchBotState(bot.rosterStatus(hasPendingCard: cardBots.contains(bot.id))),
                preview: rosterPreviewLine(messages, detail: detail).text,
                lastAt: messages.last?.at,
                lastWords: reply.map(previewText(of:)) ?? "",
                spokenAt: reply?.at
            )
        }
    }
}

public enum WatchMore: Hashable, Sendable {
    case listen, call, history, waiting, changeBot

    public static func actions(callAvailable: Bool) -> [Self] {
        var items: [Self] = [.listen]
        if callAvailable { items.append(.call) }
        return items + [.history, .waiting, .changeBot]
    }
}
