// Per-send options the desktop composer sets beside the text.
import Foundation

/// The message a button of the app was pressed on: the server reads what that
/// message is, however old (`pressedOn`, server/messages/written-by.ts). An
/// older server ignores it.
public struct PressedMessage: Codable, Hashable, Sendable {
    public var threadId: String
    public var messageId: String

    public init(threadId: String, messageId: String) {
        self.threadId = threadId
        self.messageId = messageId
    }

    var body: [String: String] { ["threadId": threadId, "messageId": messageId] }
}

public struct SendOptions: Codable, Hashable, Sendable {
    /// Quote this message (`replyToId`): a flat reference for the inline
    /// quote, unrelated to branch ancestry.
    public var replyToId: String?
    /// Bots only: what the send does while the bot is working. Nil leaves
    /// the server default (steer); `.auto` lets the bot route it.
    public var busyMode: BusySendMode?
    /// Rooms only: "goal" runs the line as a bounded room goal (`/goal`).
    public var goal: Bool
    /// Bots only: the page open over the conversation (`dataContext.page`,
    /// shared/data-context.ts withPageContext). The server keeps it only for
    /// the sender's own page of that bot.
    public var page: PageContextRef?
    /// Bots only: whether this phone shows one conversation per bot
    /// (threads hidden). The server then treats the thread as a segment of
    /// that stream (`singleStream`, server/streams/single-stream.ts), as the
    /// desktop's sends do. Nil says nothing (an older caller).
    public var singleStream: Bool?
    /// The person wrote the words: the message field, the voice, a shared
    /// note. False for every other send (a button, a suggestion). Nil says
    /// nothing: a send an older version of the app kept.
    public var typed: Bool?
    /// The message a button or a question's card is on; read only when the
    /// person did not write the words.
    public var pressedOn: PressedMessage?

    public init(replyToId: String? = nil, busyMode: BusySendMode? = nil, goal: Bool = false, page: PageContextRef? = nil, singleStream: Bool? = nil, typed: Bool? = false, pressedOn: PressedMessage? = nil) {
        self.replyToId = replyToId
        self.busyMode = busyMode
        self.goal = goal
        self.page = page
        self.singleStream = singleStream
        self.typed = typed
        self.pressedOn = pressedOn
    }

    /// Adds the fields the destination's route reads, and nothing else:
    /// `busyMode` belongs to the bot route, `mode` to the room route.
    func apply(to body: inout [String: Any], destination: MessageDestination) {
        if let replyToId, !replyToId.isEmpty { body["replyToId"] = replyToId }
        if let typed { body["typed"] = typed }
        if typed == false, let pressedOn { body["pressedOn"] = pressedOn.body }
        switch destination {
        case .bot:
            // auto travels as its own field: an older server ignores it and
            // joins the running turn, where an unknown busyMode would be a 400
            if busyMode == .auto { body["routeWhileBusy"] = true }
            else if let busyMode { body["busyMode"] = busyMode.rawValue }
            if let page, page.isDrawable { body["dataContext"] = ["page": page.body] }
            if let singleStream { body["singleStream"] = singleStream }
        case .room:
            if goal { body["mode"] = "goal" }
        }
    }
}
