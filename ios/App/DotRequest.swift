import Foundation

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
