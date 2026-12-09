// The composer docks questions and proposals and links to approvals outside the viewport.
import SwiftUI
import CompanionCore

extension ChatView {
    /// Approvals are answered in the transcript. The dock still carries the
    /// other requests that use its composer interactions.
    var pinnedEntries: [PinnedWaitingEntry] {
        session.pinnedEntries(for: current).filter { $0.approval == nil }
    }

    var earlierApprovals: [PendingApproval] {
        guard streamReadBackKey, case let .bot(bot) = current, let stored = session.state.bot(bot.id) else { return [] }
        let transcript = earlierTopics.prefix(earlierTopicsShown).flatMap { topic in
            guard stored.projected(forThread: topic.threadId) != nil else { return [Message]() }
            return session.visibleTranscript(forThread: topic.threadId)
        }
        return ApprovalDockRules.pendingApprovals(transcript)
    }

    @ViewBuilder
    var approvalDock: some View {
        let entries = pinnedEntries
        let approvals = session.pinnedEntries(for: current).filter { $0.approval != nil }
        let currentTargets = Set(ApprovalDockRules.pendingApprovals(messages).map { $0.message.id })
        let targets = currentTargets.union(earlierApprovals.map { $0.message.id })
        if let next = approvals.first(where: { targets.contains($0.message.id) && !visibleApprovalIds.contains($0.message.id) }) {
            Button {
                Task {
                    let targetThread = currentTargets.contains(next.message.id) ? threadId : next.threadId
                    await session.jump(to: next.message.id, inThread: targetThread)
                }
            } label: {
                Label("Review pending approval", systemImage: "arrow.turn.left.up")
                    .font(.system(size: 12))
            }
            .buttonStyle(.bordered)
            .accessibilityIdentifier("approval-reminder")
        }
        let fallback = approvals.filter { !targets.contains($0.message.id) && !visibleApprovalIds.contains($0.message.id) }
        if !fallback.isEmpty {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(fallback) { entry in
                        if let approval = entry.approval {
                            ApprovalDock(chat: current, approvals: [approval], inline: true)
                        }
                    }
                }
            }
            .frame(maxHeight: 220)
            .accessibilityIdentifier("approval-fallback")
        }
        if !entries.isEmpty {
            PinnedWaitingDock(chat: current, entries: entries)
                .transition(.slideUp(reduce: reduceMotion))
        }
    }
}

/// The pinned card's "n of N" over every item waiting.
struct PinnedPager {
    let index: Int
    let count: Int
    let go: (Int) -> Void
}

/// The stepper of the pinned card and the approval dock: the arrows and
/// "n of N".
struct PinnedStepper: View {
    let pager: PinnedPager
    let ink: Color

    var body: some View {
        HStack(spacing: 2) {
            Button {
                Haptics.selection()
                pager.go(max(0, pager.index - 1))
            } label: {
                Image(systemName: "chevron.left").frame(width: 28, height: 28)
            }
            .disabled(pager.index == 0)
            .accessibilityLabel(Text("Previous request"))
            .accessibilityIdentifier("approval-previous")
            Text("\(pager.index + 1) of \(pager.count)")
                .font(.system(size: 12.5).monospacedDigit())
                .accessibilityIdentifier("approval-position")
            Button {
                Haptics.selection()
                pager.go(min(pager.count - 1, pager.index + 1))
            } label: {
                Image(systemName: "chevron.right").frame(width: 28, height: 28)
            }
            .disabled(pager.index >= pager.count - 1)
            .accessibilityLabel(Text("Next request"))
            .accessibilityIdentifier("approval-next")
        }
        .buttonStyle(.plain)
        .font(.system(size: 13, weight: .semibold))
        .foregroundStyle(ink)
    }
}

struct PinnedWaitingDock: View {
    let chat: Chat
    let entries: [PinnedWaitingEntry]
    @EnvironmentObject private var session: Session
    @Environment(\.desktopChatText) private var desktop
    /// The item the person is on, by key, and where it sat: once it leaves
    /// (answered, skipped, expired) the one after it moves into its place.
    @State private var placeKey: String?
    @State private var placeAt = 0

    var body: some View {
        let index = PinnedWaiting.index(entries, key: placeKey, at: placeAt)
        let entry = entries[index]
        let pager = PinnedPager(index: index, count: entries.count) { to in
            guard entries.indices.contains(to) else { return }
            placeKey = entries[to].id
            placeAt = to
        }
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text(verbatim: "?")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Theme.readable(MausPalette.color(chat.color)))
                    .frame(width: 20, height: 20)
                    .background(Circle().fill(MausPalette.color(chat.color).opacity(0.15)))
                    .accessibilityHidden(true)
                Text(verbatim: Self.waitingLine(entry.item.botName.isEmpty ? chat.name : entry.item.botName))
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textSecondary)
                    .lineLimit(1)
                    .accessibilityIdentifier("pinned-title")
                Spacer(minLength: 0)
                if entries.count > 1 { PinnedStepper(pager: pager, ink: Theme.textSecondary) }
            }
            .padding(.horizontal, 4)
            item(entry)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("pinned-waiting")
        .id(entry.id)
        .onAppear {
            // the captures open on one item of each kind
            if placeKey == nil, let at = session.previewPinnedAt { placeAt = at }
        }
    }

    /// "Ara is waiting for your answer".
    static func waitingLine(_ name: String) -> String {
        String(format: String(localized: "pinned.waiting", defaultValue: "%@ is waiting for your answer"), name)
    }

    /// The conversation the item sits in: its own topic or task, where its
    /// answer goes.
    private func itemChat(_ entry: PinnedWaitingEntry) -> Chat {
        guard case var .bot(bot) = chat, bot.threadId != entry.threadId else { return chat }
        bot.threadId = entry.threadId
        return .bot(bot)
    }

    /// #4440: the skip a routine run's form takes when the server allows one.
    private func formSkip(_ entry: PinnedWaitingEntry) -> (() async -> Void)? {
        guard entry.item.skippable else { return nil }
        return { await session.skipForm(entry) }
    }

    @ViewBuilder
    private func item(_ entry: PinnedWaitingEntry) -> some View {
        let place = itemChat(entry)
        let message = entry.message
        if message.card == nil, let card = InputRequestRules.card(message) {
            // a question in words: a "needs you" card or a parked teammate's
            AttentionCardView(
                card: card,
                tint: MausPalette.color(chat.color),
                reply: { text in try await session.answerAttention(card, text: text, message: message, in: place) },
                skip: { await session.skipAttention(message, in: place) },
                messageId: message.id
            )
        } else if let card = entry.wordsCard {
            // #4440: a routine run's form, never its text alone: the field
            // in words and the skip the server allows on it
            AttentionCardView(
                card: card,
                tint: MausPalette.color(chat.color),
                reply: { text in try await session.answerForm(entry, card: card, text: text) },
                skip: formSkip(entry),
                messageId: message.id
            )
        } else {
            OptionsKindRow(message: message, chat: place)
        }
    }
}


private struct InlineApprovalVisibilityKey: EnvironmentKey {
    static let defaultValue: ((String, Bool) -> Void)? = nil
}

private struct InlineApprovalViewportKey: EnvironmentKey {
    static let defaultValue: CGRect = .zero
}

extension EnvironmentValues {
    var inlineApprovalViewport: CGRect {
        get { self[InlineApprovalViewportKey.self] }
        set { self[InlineApprovalViewportKey.self] = newValue }
    }

    var inlineApprovalVisibility: ((String, Bool) -> Void)? {
        get { self[InlineApprovalVisibilityKey.self] }
        set { self[InlineApprovalVisibilityKey.self] = newValue }
    }
}

struct InlineApprovalVisibility: ViewModifier {
    @Environment(\.inlineApprovalViewport) private var viewport
    let id: String
    let update: (String, Bool) -> Void

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.onScrollVisibilityChange(threshold: 0.01) { visible in update(id, visible) }
                .onDisappear { update(id, false) }
        } else {
            let bounds = viewport
            content.onGeometryChange(for: Bool.self) { proxy in
                bounds.intersects(proxy.frame(in: .global))
            } action: { visible in
                update(id, visible)
            }
            .onDisappear { update(id, false) }
        }
    }
}
