// [M-20261210-002] [D-20261210-007] The questions read for an expired
// teammate's work, by the id of their message. Shared by every line and
// sheet that shows one. The words come from the work thread through the
// route that guards it, so a person who cannot read that thread must not
// keep them: a refused read and a page with no question drop the stored
// reading, and a sign-out or a new connection clears the store.
import Combine
import Foundation

/// The page of a work thread around one message. `CompanionClient` is the
/// real one; a test passes its own.
public protocol HandoffQuestionClient: Sendable {
    func messagesAround(threadId: String, messageId: String) async throws -> [Message]
}

extension CompanionClient: HandoffQuestionClient {
    public func messagesAround(threadId: String, messageId: String) async throws -> [Message] {
        try await messages(threadId: threadId, around: messageId, limit: 20).messages
    }
}

/// The questions read so far. Held while the conversation is on screen.
/// Leaving it drops the already-read mark, so the next open reads again
/// and an answer given on another device shows without relaunching. The
/// stored words do not outlive the right to read the work thread.
@MainActor
public final class HandoffQuestions: ObservableObject {
    public static let shared = HandoffQuestions()

    @Published public private(set) var readings: [String: HandoffQuestion.Reading] = [:]
    private var read: Set<String> = []

    public init() {}

    /// Reads the question through the work thread's route. A thread the
    /// person cannot read (refused, gone) drops whatever this message id
    /// kept and is not tried again until the conversation reopens. A page
    /// that no longer holds the question does the same. Only a connection
    /// that failed is tried again on the next appearance.
    public func load(_ outcome: HandoffOutcome, viewerId: String?, client: any HandoffQuestionClient) async {
        guard let id = outcome.questionMessageId, !read.contains(id) else { return }
        read.insert(id)
        do {
            let messages = try await client.messagesAround(threadId: outcome.threadId, messageId: id)
            if let reading = HandoffQuestion.reading(messages, questionMessageId: id, viewerId: viewerId) {
                readings[id] = reading
            } else {
                readings[id] = nil
            }
        } catch APIError.status {
            readings[id] = nil
        } catch {
            read.remove(id)
        }
    }

    /// The conversation left the screen. The reading stays so the line does
    /// not flash empty; the next open reads the work thread again.
    public func reopen(_ questionMessageId: String) {
        read.remove(questionMessageId)
    }

    /// The person's late answer went out: the action is not offered twice.
    public func answered(_ id: String) {
        readings[id]?.answered = true
    }

    /// Drops every question and every already-read mark. Called where the
    /// screen store is cleared (sign-out, a forgotten account, a new
    /// connection, a switch of account) so the next person on the device
    /// does not see a question they cannot read.
    public func clear() {
        readings = [:]
        read = []
    }
}
