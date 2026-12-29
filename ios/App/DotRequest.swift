import Foundation
import AppIntents
import CompanionCore

struct DotRequest: Equatable {
    let id = UUID()
    let connection: String
    let bot: String
    let action: DotOperation
}

extension ChatView {
    func takeDotAction() {
        guard let request = session.pendingDot, request.connection == session.connection?.id,
              case let .bot(bot) = current, request.bot == bot.id else { return }
        session.pendingDot = nil
        switch request.action {
        case .write: composerFocused = true
        case .dictate:
            if !call.active && !dictation.isListening && !micDisabled { tapMic() }
        case .call:
            if !call.active { startVoiceMode() }
        }
    }
}

/// The Shortcuts action has only the three human choices. The account and
/// bot that a widget pins to its button never appear as editable parameters.
struct DotShortcut: AppIntent {
    static var title: LocalizedStringResource = "Open Dot"
    static var openAppWhenRun: Bool = true
    @Parameter(title: "Action", default: .write) var operation: DotOperation

    @MainActor
    func perform() async throws -> some IntentResult {
        var intent = OpenDotIntent()
        intent.operation = operation
        _ = try await intent.perform()
        return .result()
    }
}

extension OpenDotIntent {
    /// Opens the Primary Bot's conversation with the action asked for, once the session is live.
    @MainActor static func installOpener() {
        open = { operation, destination in
            let session = SessionHub.session
            session.connect()
            for _ in 0..<60 where session.status != .live || session.state.bots.isEmpty {
                try await Task.sleep(nanoseconds: 250_000_000)
            }
            guard session.status == .live, let connection = session.connection?.id,
                  let bot = DotIdentity.primary(session.state.bots, viewer: session.account?.principalId),
                  destination == nil || destination == target(connection, bot.id) else { return }
            let action = CallController.shared.active ? DotOperation.write : operation
            session.openBot(id: bot.id)
            session.pendingDot = DotRequest(connection: connection, bot: bot.id, action: action)
        }
    }
}
