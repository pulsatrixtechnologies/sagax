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

    public func replyTime(now: Date = .now, calendar: Calendar = .current) -> String? {
        guard let spokenAt, spokenAt > 0 else { return nil }
        let date = Date(timeIntervalSince1970: spokenAt / 1000)
        var format = Date.FormatStyle().hour().minute()
        format.timeZone = calendar.timeZone
        let time = date.formatted(format)
        guard !calendar.isDate(date, inSameDayAs: now) else { return time }
        var day = Date.FormatStyle().day().month(.defaultDigits)
        day.timeZone = calendar.timeZone
        return date.formatted(day) + " " + time
    }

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

/// Piecewise linear stops from the watch prototype's spring. The rise
/// crosses a change of scroll container, so sample one clock throughout.
public enum WatchRise {
    public static let duration = 0.62
    private static let stops: [(Double, Double)] = [
        (0, 0), (0.0105, 0.009), (0.021, 0.035), (0.044, 0.141),
        (0.129, 0.723), (0.167, 0.938), (0.186, 1.017), (0.205, 1.077),
        (0.224, 1.121), (0.243, 1.149), (0.257, 1.159), (0.271, 1.163),
        (0.285, 1.161), (0.299, 1.154), (0.328, 1.129), (0.396, 1.051),
        (0.431, 1.017), (0.4705, 0.991), (0.51, 0.977), (0.538, 0.974),
        (0.571, 0.975), (0.698, 0.997), (0.769, 1.003), (0.838, 1.004), (1, 1)
    ]

    public static func progress(_ elapsed: Double) -> Double {
        let t = max(0, elapsed / duration)
        for (a, b) in zip(stops, stops.dropFirst()) where t <= b.0 {
            return a.1 + (b.1 - a.1) * (t - a.0) / (b.0 - a.0)
        }
        return 1
    }
}

/// The page and chat stay mounted together until the return settles.
public struct WatchFlight: Equatable, Sendable {
    public let travel: Double
    public let chat: Double
    public var page: Double { 1 - chat }

    public init(elapsed: Double, returning: Bool) {
        let spring = WatchRise.progress(elapsed)
        let t = min(1, max(0, elapsed / 0.26))
        let fade = t * t * (3 - 2 * t)
        travel = returning ? 1 - spring : spring
        chat = returning ? 1 - fade : fade
    }

    public static let resting = Self(elapsed: 0, returning: false)
}
