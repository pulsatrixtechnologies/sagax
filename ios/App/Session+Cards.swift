// The interactive cards' actions (feature parity package WP2). Each one is
// the desktop renderer's (store.tsx `decideRequest`, `dismissCard`,
// `stopParallelTask`, SecretRequestCard): the requests live in CompanionCore
// (Client+Cards.swift), the rules in CardActions.swift.
import Foundation
import CompanionCore

extension Session {
    /// One dock decision. "Always allow" saves the bot's grant BEFORE the
    /// answer goes out: the bot may ask again within milliseconds. `read`:
    /// the whole request was on the screen that answers. `whole`: so was the
    /// card's text (`OptionCard.wholeText`); false from a card that did not
    /// draw all of it.
    func decide(_ choice: ApprovalDockRules.Choice, on pending: PendingApproval, in chat: Chat, read: Bool = false, whole: Bool = true) async {
        var decision = ApprovalDockRules.decision(choice, for: pending, read: read, whole: whole)
        let thread = pending.answerThread(conversation: chat.threadId)
        // A step-up made for this card covers its Always allow and its
        // Allow, each once (server/auth/step-up-gate.ts): one Face ID, not two.
        var stepUp: String?
        if let key = decision.alwaysAllowKey, let botId = askingBotId(pending, in: chat) {
            await perform { client in
                stepUp = try await Self.withStepUp(client) { stepUp in
                    try await client.alwaysAllow(botId: botId, key: key, threadId: thread, stepUp: stepUp)
                }
            }
        }
        decision.stepUp = stepUp
        let answer = decision
        await perform { client in
            _ = try await Self.withStepUp(client, first: answer.stepUp) { stepUp in
                var sent = answer
                sent.stepUp = stepUp
                try await client.respond(threadId: thread, decision: sent)
            }
        }
    }

    /// Run `send`; when the server asks for the person's security key, run
    /// the step-up once and send again with it. Returns the step-up used.
    /// A step-up that did not count is retried once with a fresh one.
    @discardableResult
    static func withStepUp(_ client: CompanionClient, first: String? = nil, _ send: (String?) async throws -> Void) async throws -> String? {
        do {
            try await send(first)
            return first
        } catch let refusal as StepUpRequired {
            if refusal.failed && first == nil { throw refusal }
            let fresh = try await SecurityKeyStepUp.shared.confirm(refusal, with: client)
            try await send(fresh)
            return fresh
        }
    }

    /// "Allow all read-only (N)": one allow per read-only ask, nothing else.
    func allowAll(_ approvals: [PendingApproval], in chat: Chat) async {
        for pending in approvals {
            let decision = ApprovalDockRules.decision(.allowOnce, for: pending)
            await perform { try await $0.respond(threadId: pending.answerThread(conversation: chat.threadId), decision: decision) }
        }
    }

    /// "Cancel turn": stops the whole reply. A parallel task's cancel stops
    /// that task, never this conversation's turn.
    func cancelTurn(for pending: PendingApproval, in chat: Chat) async {
        switch chat {
        case let .bot(bot):
            if let task = pending.threadId, task != chat.threadId {
                await perform { try await $0.stopParallelTask(botId: bot.id, threadId: task) }
            } else {
                await perform { try await $0.interrupt(botId: bot.id, threadId: chat.threadId) }
            }
        case let .room(room):
            await perform { try await $0.cancelRoomTurn(groupId: room.id) }
        }
    }

    /// The bot that asked: the conversation's bot, or the room member.
    func askingBotId(_ pending: PendingApproval, in chat: Chat) -> String? {
        switch chat {
        case let .bot(bot): bot.id
        case let .room(room): pending.message.from?.botId ?? room.busyBotId
        }
    }

    /// The pending approvals of the parallel tasks this conversation runs:
    /// the pinned card's fallback when the phone has no waiting list.
    func parallelApprovals(for chat: Chat) -> [PendingApproval] {
        guard case let .bot(bot) = chat, let tasks = state.bot(bot.id)?.tasks else { return [] }
        return ApprovalDockRules.waitingParallelTasks(tasks, of: chat.threadId).flatMap { task in
            ApprovalDockRules.parallelPendings(state.visibleTranscript(forThread: task.threadId), task: task)
        }
    }

    func loadParallelApprovalThreads(for chat: Chat) async {
        guard case let .bot(bot) = chat, let tasks = state.bot(bot.id)?.tasks else { return }
        for task in ApprovalDockRules.waitingParallelTasks(tasks, of: chat.threadId) {
            await loadThreadIfNeeded(task.threadId)
        }
    }

    // MARK: Option card

    /// The X of an option card: a quiz is put away, a live ask answered.
    func dismissOptionCard(_ message: Message, in chat: Chat) async {
        guard let card = message.card else { return }
        switch OptionCardRules.dismissal(for: card) {
        case .patch:
            guard case let .bot(bot) = chat else { return }
            await perform { try await $0.dismissCard(botId: bot.id, messageId: message.id, threadId: chat.threadId) }
        case let .respond(behavior, words):
            guard let requestId = card.requestId else { return }
            let decision = ApprovalDecision(
                requestId: requestId, behavior: behavior, message: words, reviewedSha256: nil,
                always: false, rememberCommand: false, alwaysAllowKey: nil
            )
            await perform { try await $0.respond(threadId: chat.threadId, decision: decision) }
        }
    }

    /// #4475: a pick on a bot's question drawn in the chat, as the desktop
    /// answers it: this card alone is marked answered (here at once, then
    /// in its own thread on the computer), then the pick goes out as the
    /// person's message. Every other card of the turn stays open.
    func answerChatQuestion(_ message: Message, in chat: Chat, pick: String) async {
        applyLocalCard(OptionCardRules.answeredLocally(message, with: pick), threadId: chat.threadId)
        if case let .bot(bot) = chat {
            await perform { try await $0.answerChatCard(botId: bot.id, messageId: message.id, threadId: chat.threadId, answer: pick) }
        }
        await send(pick, to: chat)
    }

    // MARK: Skip a waiting card (#3471)

    /// The one quiet control of every waiting card: the card folds at once
    /// ("Skipped, no answer"), the server closes it as skipped and tells the
    /// waiting bot there is no answer. Never a refusal. `threadId` is the
    /// thread the message sits in; a failure opens the card again, except a
    /// card already closed elsewhere (409), as on the desktop.
    func skipWaitingCard(_ message: Message, route: WaitingCardSkip.Route, threadId: String) async {
        applyLocalCard(WaitingCardSkip.skipped(message), threadId: threadId)
        await perform { client in
            do {
                try await client.skipWaitingCard(route)
            } catch {
                // closed elsewhere (409): the server's outcome stays;
                // any other failure opens the card again
                if let reopened = WaitingCardSkip.reopened(message, after: error) {
                    applyLocalCard(reopened, threadId: threadId)
                    throw error
                }
            }
        }
    }

    /// Skip one option card (an approval, a question, a proposal).
    func skipOptionCard(_ message: Message, in chat: Chat, threadId: String? = nil) async {
        guard let card = message.card else { return }
        let thread = threadId ?? chat.threadId
        guard let route = WaitingCardSkip.route(for: card, threadId: thread, botId: cardBotId(message, in: chat)) else { return }
        await skipWaitingCard(message, route: route, threadId: thread)
    }

    /// Skip the dock's approval: on its own thread (a parallel task's).
    func skipApproval(_ pending: PendingApproval, in chat: Chat) async {
        await skipOptionCard(pending.message, in: chat, threadId: pending.answerThread(conversation: chat.threadId))
    }

    /// #4440: skip a routine run's form from the pinned card: the route a
    /// question in words takes, the list read again once it lands.
    func skipForm(_ entry: PinnedWaitingEntry) async {
        guard let route = PinnedWaiting.skipRoute(entry) else { return }
        await skipWaitingCard(entry.message, route: route, threadId: entry.threadId)
    }

    /// #4440: a routine run's form answered in words from the pinned card:
    /// the words go to the bot, then the form is settled answered with them.
    func answerForm(_ entry: PinnedWaitingEntry, card: PersonAttentionCard, text: String) async throws {
        try await answerAttention(card, text: text, pressedOn: entry.formPlace.map { PressedMessage(threadId: $0.threadId, messageId: $0.messageId) })
        guard let client = computerClient, let place = entry.formPlace else { return }
        try? await client.markFormAnswered(botId: place.botId, threadId: place.threadId, messageId: place.messageId, answer: text)
    }

    /// Skip a question in words of this conversation: an attention card or
    /// a parked teammate's input request (the desktop's `skipPlace`).
    func skipAttention(_ message: Message, in chat: Chat) async {
        guard let route = WaitingCardSkip.route(forWords: message, threadId: chat.threadId, botId: cardBotId(message, in: chat)) else { return }
        await skipWaitingCard(message, route: route, threadId: chat.threadId)
    }

    // MARK: Parallel task

    func stopParallelTask(botId: String, threadId: String) async {
        await perform { try await $0.stopParallelTask(botId: botId, threadId: threadId) }
    }

    // MARK: Credential card

    /// The card's bot: the conversation's, or the room member that asked.
    func cardBotId(_ message: Message, in chat: Chat) -> String? {
        switch chat {
        case let .bot(bot): bot.id
        case .room: message.from?.botId
        }
    }

    /// Returns the computer's refusal, if any, for the card to show.
    func resumeSecretCard(_ message: Message, in chat: Chat) async -> String? {
        await cardRequest(message, in: chat) { try await $0.resumeSecretCard(botId: $1, messageId: message.id, threadId: chat.threadId) }
    }

    func dismissSecretCard(_ message: Message, in chat: Chat) async -> String? {
        await cardRequest(message, in: chat) { try await $0.dismissSecretCard(botId: $1, messageId: message.id, threadId: chat.threadId) }
    }

    /// A card request whose failure the card shows itself (the desktop's
    /// local error line) rather than the app-wide alert.
    private func cardRequest(
        _ message: Message, in chat: Chat,
        _ body: (CompanionClient, String) async throws -> Void
    ) async -> String? {
        guard let client = computerClient, let botId = cardBotId(message, in: chat) else {
            return String(localized: "This computer is offline.")
        }
        do {
            try await body(client, botId)
            return nil
        } catch {
            return error.localizedDescription
        }
    }
}
