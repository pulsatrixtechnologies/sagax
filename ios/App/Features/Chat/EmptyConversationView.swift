// A conversation with nothing in it yet (chips.tsx `EmptyChat`): who the
// person is about to write to, and what they are for. It was a blank screen.
import SwiftUI
import CompanionCore

struct EmptyConversationView: View {
    @Environment(\.themePalette) var themePalette
    let chat: Chat
    /// iPad desktop shell: the desktop's words alone, at its sizes.
    @Environment(\.desktopChatText) private var desktop
    @Environment(\.dynamicTypeSize) private var typeSize
    @EnvironmentObject private var session: Session
    @ObservedObject private var people = PeopleDirectory.shared

    private var line: String {
        if case let .bot(bot) = chat {
            let about = (session.state.bot(bot.id) ?? bot).description.trimmingCharacters(in: .whitespacesAndNewlines)
            if !about.isEmpty { return about }
        }
        return String(localized: "Send a message to start the conversation.")
    }

    var body: some View {
        let scale = ChatTextScale.of(typeSize)
        VStack(spacing: 12) {
            if desktop == nil {
                ChatAvatarView(chat: chat, size: 84, background: Theme.bg)
                    .accessibilityHidden(true)
            }
            Text(verbatim: people.name(chat, session: session))
                .font(desktop?.font(17, .semibold) ?? Theme.font(17 * scale, .semibold))
                .foregroundStyle(desktop?.ink ?? Theme.textPrimary)
            Text(verbatim: line)
                .font(desktop?.font(14) ?? Theme.font(Theme.Font.bodySize * scale))
                .foregroundStyle(desktop?.inkSecondary ?? Theme.textSecondary)
                .lineLimit(6)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: 360)
        .padding(.horizontal, 32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        // a tap here still puts the keyboard away, as on the transcript
        .allowsHitTesting(false)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("chat-empty")
        .transition(.opacity)
    }
}

extension ChatView {
    /// The conversation was read from the server and holds nothing at all: no
    /// row, no earlier topic, no exchange with another bot, no turn running.
    func emptyConversationShown(
        _ transcript: [TranscriptRow], topicsAbove: [BotTask],
        lines: (leading: [BotConversation], inline: [BotConversation])
    ) -> Bool {
        transcript.isEmpty && !current.busy && heldSends.isEmpty && !finder.isOpen
            && session.state.hasLoadedPage(forThread: threadId) && session.state.hasMore[threadId] != true
            && earlierTopics.isEmpty && topicsAbove.isEmpty && lines.leading.isEmpty && lines.inline.isEmpty
    }
}
