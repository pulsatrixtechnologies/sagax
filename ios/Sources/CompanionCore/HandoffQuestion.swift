// [M-20261210-002] [D-20261210-007] "Le dire clairement partout": a
// teammate's work that expired because nobody answered its question says,
// under its names line, which question waited ("Beta was waiting for your
// answer: ...") and offers Answer now, as the desktop does
// (src/components/HandoffOutcomeNote.tsx).
//
// The result row names the question by the id of its message in the work
// thread, never by its words: they are read from that thread through the
// route that guards it (`GET /api/threads/:id/messages`), so a person who
// cannot read the thread sees neither the question nor the action.
//
// Answering is the person's own message to the teammate in that thread
// (`POST /api/bots/:id/messages`), through the standard question card. The
// bot that asked was told the work expired and gets no late answer by itself.
import Foundation

public enum HandoffQuestion {
    /// What the line reads once the work thread is read.
    public struct Reading: Hashable, Sendable {
        /// The question the work waited on, as it was asked.
        public var question: String
        /// The person already answered it in the work thread (a late answer
        /// sent here or elsewhere): the action is not offered twice.
        public var answered: Bool

        public init(question: String, answered: Bool) {
            self.question = question
            self.answered = answered
        }
    }

    /// Whether the person can still give the answer the work waited on: it
    /// expired on a question nobody answered, and the question is known
    /// (shared/handoff-outcome.ts `handoffAwaitedAnswer`).
    public static func isAwaited(_ outcome: HandoffOutcome) -> Bool {
        outcome.status == "expired" && outcome.reason == "no_answer" && !(outcome.questionMessageId ?? "").isEmpty
    }

    /// The question a message of the work thread asked the person: its
    /// card's question, the parked request's, else the question its line
    /// ends on (`NEEDS INPUT: ...`, the marker the runtime reads). A card's
    /// own question comes before its title, which is often only "Beta has a
    /// question for you".
    public static func text(of message: Message) -> String? {
        if let attention = message.attention, attention.kind == "question" {
            return joined(attention.items.map(\.text))
        }
        if let request = message.inputRequest {
            return joined([request.question])
        }
        if message.kind == .options, let card = message.card {
            return joined([card.questions.first?.question ?? ""]) ?? joined([card.subtitle]) ?? joined([card.title])
        }
        guard message.role == .bot, message.kind == .text, let text = message.text else { return nil }
        return joined(markedQuestions(text))
    }

    /// The reading of a page of the work thread, or nil when the question's
    /// message is not on it or says no question. `viewerId` is the signed-in
    /// person (`config.viewer.principalId`).
    public static func reading(_ page: [Message], questionMessageId: String, viewerId: String? = nil) -> Reading? {
        guard let asked = page.first(where: { $0.id == questionMessageId }), let question = text(of: asked) else { return nil }
        let answered = page.contains { personOwnLine($0, after: asked.at, viewerId: viewerId) }
            || asked.inputRequest?.answered == true || asked.attention?.handledAt != nil
        return Reading(question: question, answered: answered)
    }

    /// A stored user line that is the person's own answer (the server's
    /// `isPersonOwnLine` rule, on the row as it is stored): no `peerAsk`,
    /// no `from`, not relayed, and `sender` absent or this viewer. A
    /// teammate bot's follow-up is stored with `peerAsk` and no `from`.
    /// Another signed-in person's line carries `sender`.
    static func personOwnLine(_ message: Message, after at: Double, viewerId: String?) -> Bool {
        guard message.role == .user, message.at > at, message.peerAsk == nil, message.application == nil, message.from == nil, message.relayed != true else { return false }
        guard let sender = message.sender else { return true }
        let id = People.norm(sender.id)
        let viewer = People.norm(viewerId)
        return !id.isEmpty && !viewer.isEmpty && id == viewer
    }

    /// The question as the standard answerable card: the teammate asked it
    /// in its work thread, which the answer goes to; `openedBy` names the
    /// bot that handed the work over. An answered one reads as answered.
    public static func card(_ outcome: HandoffOutcome, reading: Reading, worker: IncomingAsker) -> PersonAttentionCard {
        PersonAttentionCard(
            kind: "question",
            items: [PersonAttentionItem(text: reading.question)],
            botId: worker.botId ?? "",
            botName: worker.name,
            threadId: outcome.threadId,
            sourceMessageId: outcome.questionMessageId ?? "",
            openedBy: outcome.askedBy.map { PersonAttentionCard.Opener(botId: $0.botId, name: $0.name) },
            handledAt: reading.answered ? 1 : nil
        )
    }

    /// The one sentence under the card: the bot that asked will not get the
    /// answer by itself; it goes to the teammate only.
    public static func lateAnswerNote(_ outcome: HandoffOutcome, worker: String, words: StepWords) -> String {
        let asker = outcome.askedBy?.name.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return asker.isEmpty
            ? words.t("chat.handoffOutcome.lateAnswerNoteAlone", ["bot": worker])
            : words.t("chat.handoffOutcome.lateAnswerNote", ["asker": asker, "bot": worker])
    }

    private static func joined(_ parts: [String]) -> String? {
        let kept = parts.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        return kept.isEmpty ? nil : kept.joined(separator: " ")
    }

    private static let marker = try! NSRegularExpression(pattern: #"^\s*[*_`]*NEEDS INPUT\s*:[*_`]*\s*(.+)$"#, options: [.caseInsensitive])
    private static let asks = try! NSRegularExpression(pattern: #"[?\x{FF1F}](?=\s|$|["'\x{201D}\x{00BB})\]*_])"#)
    private static let fence = try! NSRegularExpression(pattern: #"^\s*(?:```|~~~)"#)

    /// The questions a line marks for the person, outside code blocks
    /// (shared/person-attention.ts `needsInputText`): the marker's words,
    /// when they hold a letter or digit and ask something.
    static func markedQuestions(_ text: String) -> [String] {
        var inFence = false
        var out: [String] = []
        for line in text.components(separatedBy: .newlines) {
            let range = NSRange(line.startIndex..., in: line)
            if fence.firstMatch(in: line, range: range) != nil {
                inFence.toggle()
                continue
            }
            guard !inFence, let match = marker.firstMatch(in: line, range: range),
                  let words = Range(match.range(at: 1), in: line).map({ String(line[$0]).trimmingCharacters(in: .whitespaces) }),
                  words.contains(where: { $0.isLetter || $0.isNumber }),
                  asks.firstMatch(in: words, range: NSRange(words.startIndex..., in: words)) != nil,
                  !out.contains(words) else { continue }
            out.append(words)
        }
        return out
    }
}
