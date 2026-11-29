import Combine
import CompanionCore
import Foundation
import WatchConnectivity

/// Continuous call the Apple Watch asked the phone to run (#5649): start
/// CallController for the bot+thread, hang up on the watch's end message, and
/// tell the watch when the phone hangs up itself.
@MainActor
enum WatchPhoneCall {
    private static var fromWatch = false
    private static var endObserver: AnyCancellable?

    /// Start a live call for the watch. Returns nil on success, an error key otherwise.
    static func start(botId: String, threadId: String) async -> String? {
        let session = SessionHub.session
        session.connect()
        for _ in 0..<40 {
            if let chat = chat(botId: botId, threadId: threadId, in: session) {
                fromWatch = true
                endObserver = nil
                session.openBot(id: botId)
                await CallController.shared.start(chat, session: session)
                if CallController.shared.active {
                    observePhoneHangUp()
                    return nil
                }
                fromWatch = false
                return "unavailable"
            }
            try? await Task.sleep(nanoseconds: 250_000_000)
        }
        return "bot_not_ready"
    }

    static func end() {
        guard fromWatch || CallController.shared.active else { return }
        fromWatch = false
        endObserver = nil
        if CallController.shared.active {
            CallController.shared.end()
        }
    }

    /// The phone's call UI hung up: notify the watch so its in-call screen clears.
    private static func observePhoneHangUp() {
        endObserver = CallController.shared.$target.sink { target in
            guard fromWatch, target == nil else { return }
            fromWatch = false
            endObserver = nil
            notifyWatchEnded()
        }
    }

    static func notifyWatchEnded() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated, session.isReachable else {
            session.transferUserInfo([WatchCallRelay.endedKey: true])
            return
        }
        session.sendMessage([WatchCallRelay.endedKey: true], replyHandler: { _ in }, errorHandler: { _ in
            session.transferUserInfo([WatchCallRelay.endedKey: true])
        })
    }

    private static func chat(botId: String, threadId: String, in session: Session) -> Chat? {
        guard let bot = session.state.bot(botId) else { return nil }
        if let projected = bot.projected(forThread: threadId) { return .bot(projected) }
        if bot.threadId == threadId { return .bot(bot) }
        // Home thread from the watch when the fleet snapshot has no task row yet.
        var view = bot
        view.threadId = threadId
        return .bot(view)
    }
}
