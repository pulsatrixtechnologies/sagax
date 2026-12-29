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
        return earlierTopics.prefix(earlierTopicsShown).flatMap { topic -> [PendingApproval] in
            guard stored.projected(forThread: topic.threadId) != nil else { return [] }
            return ApprovalDockRules.pendingApprovals(session.visibleTranscript(forThread: topic.threadId)).map { pending in
                var copy = pending
                copy.threadId = topic.threadId
                return copy
            }
        }
    }

    private var approvalTargets: Set<String> {
        let currentTargets = Set(ApprovalDockRules.pendingApprovals(messages).map { "\(threadId):\($0.requestId)" })
        return currentTargets.union(earlierApprovals.map(\.id))
    }

    /// The approvals a person can see in the thread now. Duet's call page
    /// covers the thread: a card under it is on no one's screen.
    private var approvalsInView: Set<String> { showsDuetCall ? [] : visibleApprovalIds }

    /// The thread's approvals that are out of view, oldest first.
    private var approvalsOutOfView: [PinnedWaitingEntry] {
        PinnedWaiting.outOfView(session.pinnedEntries(for: current).filter { $0.approval != nil }, inThread: approvalTargets, visible: approvalsInView)
    }

    /// What Duet's call page offers to open: every approval it covers.
    var duetCallApprovals: [PendingApproval] {
        guard showsDuetCall, session.account?.canWrite(in: threadId) != false else { return [] }
        return approvalsOutOfView.compactMap(\.approval)
    }

    @ViewBuilder
    var approvalReminder: some View {
        // during a call in Duet the page over the thread has its own way to them
        if !showsDuetCall, let next = approvalsOutOfView.first {
            Button {
                Task {
                    await session.jump(to: next.message.id, inThread: next.threadId)
                }
            } label: {
                Label("Review pending approval", systemImage: "arrow.turn.left.up")
                    .font(.system(size: 12))
            }
            .buttonStyle(.bordered)
            .background(Theme.card, in: Capsule())
            .accessibilityIdentifier("approval-reminder")
        }
    }

    @ViewBuilder
    var approvalDock: some View {
        let entries = pinnedEntries
        let approvals = session.pinnedEntries(for: current).filter { $0.approval != nil }
        let targets = approvalTargets
        let fallback = PinnedWaiting.stillWaiting(approvals, shown: targets.union(approvalsInView))
        if !fallback.isEmpty {
            PinnedFoldedApprovals(chat: current, entries: fallback)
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
    @State private var openFolded = Set<String>()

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
            if !entry.folded.isEmpty {
                waitingFoldButton(entry)
                if openFolded.contains(entry.id) {
                    ForEach(entry.folded) { folded in
                        item(folded)
                            .accessibilityIdentifier("waiting-folded")
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("pinned-waiting")
        .id(entry.id)
        .onAppear {
            // the captures open on one item of each kind
            if placeKey == nil, let at = session.previewPinnedAt { placeAt = at }
        }
    }

    @ViewBuilder
    private func waitingFoldButton(_ entry: PinnedWaitingEntry) -> some View {
        let open = openFolded.contains(entry.id)
        Button {
            if open { openFolded.remove(entry.id) } else { openFolded.insert(entry.id) }
        } label: {
            Text(PinnedFoldLabel.text(count: entry.folded.count, open: open))
                .font(.system(size: 12))
                .foregroundStyle(Theme.textSecondary)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("waiting-group-toggle")
        .accessibilityValue(open ? "expanded" : "collapsed")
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
                skip: card.routineRunId == nil ? { await session.skipAttention(message, in: place) } : nil,
                markDone: card.routineRunId != nil && message.attention != nil && message.inputRequest == nil
                    ? { try await session.markReportHandled(message, in: place) } : nil,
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


enum PinnedFoldLabel {
    static func text(count: Int, open: Bool) -> String {
        if open { return String(localized: "waitingGroup.hide", defaultValue: "Hide the similar questions") }
        if count == 1 { return String(localized: "waitingGroup.showOne", defaultValue: "1 similar question") }
        return String(format: String(localized: "waitingGroup.showMany", defaultValue: "%lld similar questions"), count)
    }
}

/// Approvals the transcript is not showing. Alike ones fold under the newest. Opening the fold shows the rest.
private struct PinnedFoldedApprovals: View {
    let chat: Chat
    let entries: [PinnedWaitingEntry]
    @State private var open = Set<String>()

    var body: some View {
        let shown = PinnedWaiting.listed(entries, open: open)
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(shown) { entry in
                    if let approval = entry.approval {
                        ApprovalDock(chat: chat, approvals: [approval], inline: true)
                    }
                    if !entry.folded.isEmpty {
                        let opened = open.contains(entry.id)
                        Button {
                            if opened { open.remove(entry.id) } else { open.insert(entry.id) }
                        } label: {
                            Text(PinnedFoldLabel.text(count: entry.folded.count, open: opened))
                                .font(.system(size: 12))
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("waiting-group-toggle")
                    }
                }
            }
        }
        .frame(maxHeight: 220)
        .accessibilityIdentifier("approval-fallback")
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
