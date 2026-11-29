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
    private static var heartbeat: Task<Void, Never>?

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
                    clearEndedNotice()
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
        stopHeartbeat()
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
            stopHeartbeat()
            notifyWatchEnded()
        }
        startHeartbeat()
    }

    /// Reachable: sendMessage. Otherwise (and on send failure) queue the same
    /// flag with transferUserInfo and application context, merged so a pairing
    /// refresh does not drop it. Context is also pushed up front: a reachable
    /// phone can still fail to wake the watch app.
    static func notifyWatchEnded() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        pushEndedContext(on: session)
        let ended = [WatchCallRelay.endedKey: true]
        guard session.activationState == .activated, session.isReachable else {
            session.transferUserInfo(ended)
            return
        }
        session.sendMessage(ended, replyHandler: { _ in }, errorHandler: { _ in
            Task { @MainActor in
                // A new watch call may have started before this failure landed.
                guard !fromWatch else { return }
                session.transferUserInfo(ended)
                pushEndedContext(on: session)
            }
        })
    }

    /// Drop a sticky ended flag before the next call, so a later pairing
    /// context does not look like a hang-up of the new call.
    private static func clearEndedNotice() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated else { return }
        guard session.applicationContext[WatchCallRelay.endedKey] != nil else { return }
        try? session.updateApplicationContext(WatchCallRelay.contextClearingEnded(session.applicationContext))
    }

    private static func pushEndedContext(on session: WCSession) {
        guard session.activationState == .activated else { return }
        try? session.updateApplicationContext(WatchCallRelay.contextMarkingEnded(session.applicationContext))
    }

    private static func startHeartbeat() {
        heartbeat?.cancel()
        heartbeat = Task { @MainActor in
            while !Task.isCancelled, fromWatch, CallController.shared.active {
                try? await Task.sleep(for: .seconds(WatchCall.phoneAliveInterval))
                guard !Task.isCancelled, fromWatch, CallController.shared.active else { return }
                notifyWatchAlive()
            }
        }
    }

    private static func stopHeartbeat() {
        heartbeat?.cancel()
        heartbeat = nil
    }

    /// Reset the watch's stale timer. sendMessage when the watch is reachable;
    /// application context when it is not (latest stamp wins, pairing keys kept).
    private static func notifyWatchAlive() {
        guard fromWatch, CallController.shared.active, WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated else { return }
        let stamp = Date().timeIntervalSince1970
        if session.isReachable {
            session.sendMessage([WatchCallRelay.aliveKey: stamp], replyHandler: nil, errorHandler: { _ in
                Task { @MainActor in pushAliveContext(on: session) }
            })
            return
        }
        pushAliveContext(on: session)
    }

    private static func pushAliveContext(on session: WCSession) {
        guard fromWatch, CallController.shared.active else { return }
        guard session.activationState == .activated else { return }
        let stamp = Date().timeIntervalSince1970
        guard let context = WatchCallRelay.contextMarkingAlive(session.applicationContext, at: stamp) else { return }
        try? session.updateApplicationContext(context)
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
