import CompanionCore
import SwiftUI

struct WatchWaitingInbox: View {
    @ObservedObject var session: WatchSession
    var bots: [Bot]
    var botId: String?
    @ObservedObject private var notifications = WatchNotificationHandler.shared
    @Environment(\.scenePhase) private var phase
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var entries: [PinnedWaitingEntry]?
    @State private var selectedID: String?
    @State private var replyTo: PinnedWaitingEntry?
    @GestureState private var cardOffset: CGFloat = 0
    @State private var errorLine: String?
    @State private var reloadID = UUID()

    var body: some View {
        ScrollView {
            VStack(spacing: WatchCardTokens.smallSpace) {
                if notifications.needsPhoneKey {
                    Text("Use your security key on iPhone to approve.")
                }
                if let errorLine {
                    Text(errorLine).foregroundStyle(WatchCardTokens.inkMuted)
                }
                if let entries {
                    let stack = WatchWaitingStack(entries: entries, selected: selectedID)
                    if let entry = stack.current, let index = stack.index {
                        page(entry, position: index + 1, stack: stack)
                    } else {
                        Label("All quiet", systemImage: "checkmark.circle")
                    }
                } else if errorLine == nil {
                    ProgressView()
                }
            }
            .padding(.horizontal, WatchCardTokens.smallSpace)
        }
        .navigationTitle("Needs you")
        .background(WatchCardTokens.canvas.ignoresSafeArea())
        .navigationDestination(item: $replyTo) { entry in
            WatchWaitingDetail(
                entry: entries?.first(where: { $0.id == entry.id }),
                botName: entry.item.botName,
                session: session,
                palette: palette(for: entry),
                onAnswered: reload
            )
            .task(id: phase) { await followInbox() }
        }
        .onChange(of: entries, initial: true) { _, current in
            focusCard()
            #if DEBUG
            if WatchDemo.opensInboxReply, replyTo == nil { replyTo = current?.first }
            #endif
        }
        .onChange(of: notifications.focusedCard) { _, _ in focusCard() }
        .onDisappear {
            notifications.needsPhoneKey = false
            if replyTo == nil { notifications.focusedCard = nil }
        }
        .refreshable { await reload() }
        .task(id: phase) { await followInbox() }
    }

    private func page(_ entry: PinnedWaitingEntry, position: Int, stack: WatchWaitingStack) -> some View {
        let palette = palette(for: entry)

        return VStack(spacing: WatchCardTokens.smallSpace) {
            HStack {
                Text(verbatim: entry.item.botName).lineLimit(1)
                Spacer(minLength: WatchCardTokens.smallSpace)
                Text("\(position) of \(stack.entries.count)").monospacedDigit()
            }
            .font(WatchCardTokens.caption)
            .foregroundStyle(WatchCardTokens.inkMuted)

            WatchWaitingPreview(entry: entry, hasMore: stack.entries.count > 1)
                .accessibilityAdjustableAction { direction in
                    switch direction {
                    case .increment: move(in: stack, forward: true)
                    case .decrement: move(in: stack, forward: false)
                    @unknown default: break
                    }
                }
                .offset(x: cardOffset)
                .simultaneousGesture(
                    DragGesture(minimumDistance: 16)
                        .updating($cardOffset) { value, offset, _ in
                            let travel = value.translation
                            guard stack.entries.count > 1, !reduceMotion, abs(travel.width) > abs(travel.height) else { return }
                            offset = travel.width * 0.35
                        }
                        .onEnded { value in
                            let travel = value.translation
                            guard abs(travel.width) > abs(travel.height) else { return }
                            move(in: stack, forward: travel.width < 0)
                        }
                )

            HStack(spacing: WatchCardTokens.smallSpace) {
                Button("Later") {
                    if stack.entries.count == 1 { dismiss() }
                    else { move(in: stack, forward: true) }
                }
                .buttonStyle(WatchCardControlStyle(fill: WatchCardTokens.surface))
                Button("Reply") { replyTo = entry }
                .buttonStyle(WatchCardControlStyle(fill: Color(palette.accent), ink: Color(palette.accentInk)))
            }
        }
    }

    private func palette(for entry: PinnedWaitingEntry) -> SkinPalette {
        bots.first(where: { $0.id == entry.item.botId }).map(WatchCardTokens.palette(for:))
            ?? WatchCardTokens.palette(forAccent: entry.message.from?.color)
    }

    private func move(in stack: WatchWaitingStack, forward: Bool) {
        guard let next = stack.adjacentID(goingForward: forward) else { return }
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) {
            selectedID = next
        }
    }

    private func focusCard() {
        guard let entries, let focus = notifications.focusedCard,
              let entry = WatchWaitingStack.focusedEntry(in: entries, matching: focus) else { return }
        selectedID = entry.id
        notifications.focusedCard = nil
    }

    @MainActor private func followInbox() async {
        guard phase == .active else { return }
        while !Task.isCancelled {
            await reload()
            try? await Task.sleep(for: .seconds(12))
        }
    }

    @MainActor private func reload() async {
        guard let client = session.client else { return }
        let identity = session.identity
        let request = UUID()
        reloadID = request
        do {
            let result = try await WatchWaitingList.read(using: client, botId: botId)
            guard identity == session.identity, reloadID == request, !Task.isCancelled else { return }
            entries = PinnedWaiting.reachable(PinnedWaiting.entries(result) { _ in nil })
            errorLine = nil
        } catch {
            guard identity == session.identity, reloadID == request, !Task.isCancelled else { return }
            errorLine = String(localized: "Could not load requests.")
            await session.recover(after: error, using: client)
        }
    }
}

private struct WatchWaitingDetail: View {
    let entry: PinnedWaitingEntry?
    let botName: String
    @ObservedObject var session: WatchSession
    let palette: SkinPalette
    let onAnswered: () async -> Void

    var body: some View {
        ScrollView {
            if let entry {
                WatchWaitingCard(entry: entry, session: session, choiceInk: WatchCardTokens.choiceInk(palette), onAnswered: onAnswered)
                    .padding(.horizontal, WatchCardTokens.smallSpace)
            } else {
                Text("Closed").foregroundStyle(WatchCardTokens.inkMuted)
            }
        }
        .navigationTitle(botName)
        .tint(Color(palette.accentText))
        .background(WatchCardTokens.canvas.ignoresSafeArea())
    }
}

struct WatchMessageCard: View {
    let bot: Bot
    let threadId: String
    let message: Message
    @ObservedObject var session: WatchSession
    var onAnswered: () async -> Void

    var body: some View {
        if let entry = PinnedWaitingEntry(message: message, botId: bot.id, botName: bot.name, threadId: threadId) {
            WatchWaitingCard(entry: entry, session: session, choiceInk: WatchCardTokens.choiceInk(WatchCardTokens.palette(for: bot)), onAnswered: onAnswered)
        }
    }
}
