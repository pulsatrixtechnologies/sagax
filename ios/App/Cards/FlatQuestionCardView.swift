import CompanionCore
import SwiftUI

/// A bot's flat ask (ask_person, a first-run quiz, a question in a room or a
/// bot-to-bot thread): the desktop's `OptionCard.tsx` on the shared
/// `QuestionSheet`. A tap on a row is the answer; the "Other" row opens a
/// field. Once answered the card stays with the pick marked.
/// Permission asks and proposals keep `CardView`.
struct FlatQuestionCardView: View {
    let chat: Chat
    let message: Message
    @EnvironmentObject private var session: Session
    @Environment(\.desktopChatText) private var desktop
    @State private var answering = false
    @State private var other = false
    @State private var custom = ""
    /// The server settles the card after a round trip; the answer sent is
    /// held here so a second tap in that gap sends nothing.
    @State private var sent: String?
    @FocusState private var fieldFocused: Bool

    /// Which cards this view draws: a live ask or an open first-run quiz, no
    /// tool, no proposal (the same rule as `isPersistentQuestionCard` in
    /// shared/ask-question.ts).
    static func draws(_ message: Message) -> Bool {
        guard let card = message.card else { return false }
        // a proactive proposal (2026-10-30): its two choices, no Other row
        if ProactiveProposalRules.isProposal(card) { return true }
        return (card.requestId != nil || OptionCardRules.offersQuizChoices(message))
            && card.tool == nil && card.questions.isEmpty && card.skillRequest == nil && card.routineRequest == nil
            && card.profileRequest == nil && card.modelRequest == nil && card.ruleRequest == nil && card.teamSetupRequest == nil
            && card.tighteningRequest == nil && card.held == nil && card.adminApproval != true
    }

    private var hidden: Bool {
        OptionCardRules.hidesOnboardingCard(message, in: session.visibleTranscript(forThread: chat.threadId))
    }

    // M-20261210-001: the card's words drawn with the linked copies it carries (CardRecordText.swift)
    var body: some View {
        cardBody.cardRecordTexts(message.card)
    }

    @ViewBuilder private var cardBody: some View {
        if let card = message.card, !hidden {
            let colors = QuestionSheetColors(desktop: desktop)
            let proposal = ProactiveProposalRules.isProposal(card)
            // #3471: skipped or expired, it is closed too, never live again
            let fold = WaitingCardSkip.fold(card)
            let settled = ((card.requestId != nil || proposal) && (card.answered != nil || fold != nil)) || sent != nil
            let closed = fold != nil || (card.answered != nil && card.answeredText == nil && (card.answered == "deny" || card.answered == "unavailable"))
            let given = settled && !closed ? (card.answeredText ?? sent ?? (card.answered == "answer" || card.answered == "allow" ? "" : card.answered ?? "")) : ""
            let reading = AskQuestionAnswer.picks(in: given, labels: card.options)
            if colors.duet, settled {
                DuetAnsweredLine(
                    question: card.title,
                    answer: closed ? fold.map(WaitingCardWords.fold) ?? String(localized: "Closed without an answer")
                        : given.isEmpty ? String(localized: "Answered") : given,
                    closed: closed)
                    .accessibilityIdentifier("flat-question-\(message.id)")
            } else {
            // #3471: the one quiet × skips a waiting question or proposal
            // (never a refusal): it folds into "Skipped, no answer"
            let quiz = OptionCardRules.isOnboardingCard(message)
            QuestionSheet(
                colors: colors, title: card.title,
                onDismiss: !settled && (quiz || WaitingCardSkip.waits(card)) && !answering ? { quiz ? putAway() : skip() } : nil,
                dismissLabel: quiz ? String(localized: "Dismiss") : WaitingCardWords.skip,
                dismissId: quiz ? "card-dismiss-\(message.id)" : "card-skip-\(message.id)", hasOther: !settled && !proposal
            ) {
                if !card.subtitle.isEmpty {
                    CardMarkdown(source: card.subtitle)
                        .foregroundStyle(colors.inkSecondary)
                }
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(Array(card.options.enumerated()), id: \.offset) { position, option in
                        QuestionSheetRow(
                            colors: colors, index: position, label: option,
                            on: settled ? reading.picked.contains(option) : false,
                            settled: settled, disabled: answering
                        ) { answer(card, option) }
                    }
                    if !settled && !proposal {
                        QuestionSheetRow(
                            colors: colors, index: card.options.count, label: String(localized: "Other answer"),
                            on: other, disabled: answering, other: true
                        ) {
                            other.toggle()
                            fieldFocused = other
                        }
                    }
                }
                if !settled && !proposal && (other || card.options.isEmpty) {
                    QuestionSheetField(
                        colors: colors,
                        placeholder: "Type your own answer",
                        text: $custom,
                        focus: $fieldFocused,
                        canSend: !custom.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !answering
                    ) { answer(card, custom) }
                }
                if closed {
                    QuestionSheetNote(colors: colors, text: fold.map(WaitingCardWords.fold) ?? String(localized: "Closed without an answer"), closed: true)
                } else if settled && (!reading.rest.isEmpty || (reading.picked.isEmpty && given.isEmpty)) {
                    QuestionSheetNote(colors: colors, text: reading.rest.isEmpty ? String(localized: "Answered") : reading.rest)
                }
            }
            .accessibilityIdentifier("flat-question-\(message.id)")
            }
        }
    }

    private func skip() {
        guard sent == nil, !answering else { return }
        answering = true
        fieldFocused = false
        Task {
            await session.skipOptionCard(message, in: chat)
            answering = false
        }
    }

    /// A first-run quiz is closed, not skipped: nothing waits on it.
    private func putAway() {
        guard sent == nil, !answering else { return }
        answering = true
        fieldFocused = false
        Task {
            await session.dismissOptionCard(message, in: chat)
            answering = false
        }
    }

    private func answer(_ card: OptionCard, _ choice: String) {
        let text = choice.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !answering, sent == nil else { return }
        sent = text
        answering = true
        fieldFocused = false
        Task {
            if OptionCardRules.isOnboardingCard(message) {
                // no request behind a quiz: the pick goes out as a message
                await session.answerChatQuestion(message, in: chat, pick: text)
            } else {
                await session.answer(chat: chat, card: card, choice: text)
            }
            answering = false
        }
    }

}
