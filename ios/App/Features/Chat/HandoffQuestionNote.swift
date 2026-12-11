// [M-20261210-002] [D-20261210-007] Under the "Asked by [face] Alpha ·
// expired: no answer from you in 4 h" line of a teammate's work that
// expired on a question nobody answered: one quiet line of the same family,
// "Beta was waiting for your answer: <the question>", and one action,
// Answer now (the desktop's HandoffOutcomeNote.tsx).
//
// The question is read from the work thread through the route that guards
// it (`GET /api/threads/:id/messages`, the page around its message): a
// person who cannot read that thread sees neither the question nor the
// action. Answer now opens the exchange behind the name with the question
// pinned as the standard question card; the answer is the person's own
// message to the teammate in that thread (`POST /api/bots/:id/messages`),
// and one sentence says the bot that asked will not get it by itself.
import SwiftUI
import CompanionCore

/// The questions read so far, by the id of their message, shared by every
/// line and sheet that shows one. Held while the conversation is on screen.
/// Leaving it drops the "already read" mark, so the next open reads again
/// and an answer given on another device shows without relaunching.
@MainActor
final class HandoffQuestions: ObservableObject {
    static let shared = HandoffQuestions()

    @Published private(set) var readings: [String: HandoffQuestion.Reading] = [:]
    private var read: Set<String> = []

    /// Reads the question through the work thread's route. A thread the
    /// person cannot read (refused, gone) leaves nothing and is not tried
    /// again until the conversation reopens; only a connection that failed
    /// is tried again on the next appearance.
    func load(_ outcome: HandoffOutcome) async {
        guard let id = outcome.questionMessageId, !read.contains(id), let client = SessionHub.session.settingsClient else { return }
        read.insert(id)
        let viewerId = SessionHub.session.viewer?.principalId ?? SessionHub.session.roomViewer.principalId
        do {
            let page = try await client.messages(threadId: outcome.threadId, around: id, limit: 20)
            if let reading = HandoffQuestion.reading(page.messages, questionMessageId: id, viewerId: viewerId) { readings[id] = reading }
        } catch APIError.status {
            return
        } catch {
            read.remove(id)
        }
    }

    /// The conversation left the screen. The reading stays so the line does
    /// not flash empty; the next open reads the work thread again.
    func reopen(_ questionMessageId: String) {
        read.remove(questionMessageId)
    }

    /// The person's late answer went out: the action is not offered twice.
    func answered(_ id: String) {
        readings[id]?.answered = true
    }
}

/// The quiet line under the names line: the question, then Answer now.
/// Nothing until the question is read (IncomingLineView loads it).
struct HandoffQuestionLine: View {
    let outcome: HandoffOutcome
    let worker: IncomingAsker
    let answer: () -> Void
    @ObservedObject private var questions = HandoffQuestions.shared
    @Environment(\.desktopChatText) private var desktop

    var body: some View {
        let ink = ApprovalInk.of(desktop, accent: Theme.textSecondary)
        let words = StepWords.app
        let name = IncomingAskerName.of(worker)
        if let id = outcome.questionMessageId, let reading = questions.readings[id] {
            VStack(spacing: 3) {
                Text(verbatim: words.t("chat.handoffOutcome.question", ["bot": name, "question": reading.question]))
                    .foregroundStyle(ink.secondary)
                    .multilineTextAlignment(.center)
                    .lineLimit(4)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("handoff-question")
                if reading.answered {
                    Text(String(localized: "Answered"))
                        .foregroundStyle(ink.tertiary)
                        .accessibilityIdentifier("handoff-answered")
                } else {
                    Button {
                        Haptics.selection()
                        answer()
                    } label: {
                        Text(verbatim: words.t("chat.handoffOutcome.answerNow"))
                            .font(ink.font(12, .medium))
                            .foregroundStyle(ink.ink)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text(verbatim: words.t("chat.handoffOutcome.answerNowLabel", ["bot": name])))
                    .accessibilityIdentifier("handoff-answer-now")
                }
            }
            .font(ink.font(12, .regular))
            .padding(.horizontal, 16)
            .padding(.bottom, 5)
            .frame(maxWidth: .infinity, alignment: .center)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("handoff-question-note")
        }
    }
}

/// The question pinned at the top of the exchange: the standard question
/// card, answered into the work thread, and the one sentence under it.
struct HandoffLateAnswerView: View {
    let outcome: HandoffOutcome
    let worker: IncomingAsker
    @ObservedObject private var questions = HandoffQuestions.shared

    var body: some View {
        if let id = outcome.questionMessageId, let reading = questions.readings[id] {
            let named = IncomingAsker(botId: worker.botId, name: IncomingAskerName.of(worker), agent: false)
            let card = HandoffQuestion.card(outcome, reading: reading, worker: named)
            let bot = worker.botId.flatMap { SessionHub.session.state.bot($0) }
            VStack(alignment: .leading, spacing: 6) {
                AttentionCardView(
                    card: card,
                    tint: MausPalette.color(bot?.color ?? "blue"),
                    reply: reading.answered ? nil : { text in
                        try await SessionHub.session.answerAttention(card, text: text)
                        questions.answered(id)
                    },
                    messageId: id
                )
                Text(verbatim: HandoffQuestion.lateAnswerNote(outcome, worker: named.name, words: StepWords.app))
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.leading, 2)
                    .accessibilityIdentifier("handoff-late-note")
            }
            .accessibilityIdentifier("handoff-late-answer")
        }
    }
}
