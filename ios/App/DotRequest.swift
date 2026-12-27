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
