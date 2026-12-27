import CompanionCore
import SwiftUI

/// Observe search and live thread metadata here, independently of the
/// roster summary's stable bot identity.
struct BotThreadTree: View {
    @Environment(\.themePalette) var themePalette
    let botID: String
    @Binding var query: String
    @Binding var expanded: Bool
    @Binding var collapsedFolders: Set<String>
    @Binding var creating: Bool
    let open: (Chat) -> Void
    let manage: (Chat) -> Void
    @EnvironmentObject private var session: Session
    /// The shared thread and folder menus, mounted by the roster.
    @EnvironmentObject private var threadActions: ThreadActions
    /// A timed snooze ends on the wall clock, not on a server ping: bump
    /// this when the nearest expiry passes so its row folds back in without
    /// waiting for the next snapshot. Mirrors the desktop's useSnoozeExpiry.
    @State private var snoozeTick = 0
    /// "Show background": the bot's background threads (hand-offs, threads
    /// it opened, an AI client's) listed under its own, which never hold them.
    @State private var showBackground = false

    private var searching: Bool {
        !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        if let bot = session.state.bot(botID) {
            let _ = snoozeTick
            let isExpanded = searching || expanded
            let queued = session.state.queuedThreadIds
            let workThreads = SidebarPrefsModel.shared.prefs.personWorkThreads
            let botThreads = SidebarPrefsModel.shared.prefs.showBotThreads
            let groups = bot.threadGroups(
                matching: bot.name.localizedCaseInsensitiveContains(query) ? "" : query,
                queuedThreadIds: queued,
                includingEmptyFolders: true,
                personWorkThreads: workThreads,
                botThreads: botThreads
            )
            let count = bot.threadGroups(queuedThreadIds: queued, personWorkThreads: workThreads, botThreads: botThreads)
                .reduce(0) { $0 + $1.tasks.count }
            let nextSnoozeExpiry = bot.visibleTasks(personWorkThreads: workThreads, botThreads: botThreads).nextSnoozeExpiry()
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    Button {
                        Haptics.selection()
                        expanded.toggle()
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: isExpanded ? "chevron.down" : "chevron.right")
                                .font(.system(size: 10, weight: .semibold))
                            Text("Threads")
                            Text("\(count)").foregroundStyle(Theme.parity(Color.secondary, Theme.textSecondary))
                            Spacer(minLength: 0)
                        }
                        .font(.system(size: 13, weight: .medium))
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(bot.name)'s threads")
                    .accessibilityValue(isExpanded ? String(localized: "Expanded, \(count) threads") : String(localized: "Collapsed, \(count) threads"))
                    .accessibilityIdentifier("threads-toggle.\(bot.id)")
                    .disabled(searching)

                    if isExpanded {
                        Button { createThread(for: bot) } label: {
                            Image(systemName: "plus").frame(width: 44, height: 44)
                        }
                        .disabled(creating)
                        .accessibilityLabel("New thread with \(bot.name)")
                        Button { manage(.bot(bot)) } label: {
                            Image(systemName: "ellipsis").frame(width: 44, height: 44)
                        }
                        .accessibilityLabel("Manage \(bot.name)'s threads")
                    }
                }
                .foregroundStyle(Theme.parity(Color.secondary, Theme.textSecondary))

                if isExpanded {
                    ForEach(groups) { group in
                        if let folder = group.project {
                            DisclosureGroup(isExpanded: Binding(
                                get: { searching || !collapsedFolders.contains("\(botID):\(folder.id)") },
                                set: { value in
                                    let key = "\(botID):\(folder.id)"
                                    if value { collapsedFolders.remove(key) }
                                    else { collapsedFolders.insert(key) }
                                }
                            )) {
                                threadLinks(group.tasks, bot: bot).padding(.leading, 8)
                                if bot.folderThreads(folder.id, personWorkThreads: workThreads, botThreads: botThreads).isEmpty {
                                    Text("No threads yet")
                                        .font(.footnote)
                                        .foregroundStyle(Theme.parity(Color.secondary, Theme.textSecondary))
                                        .padding(.leading, 8)
                                        .frame(minHeight: 32)
                                }
                            } label: {
                                let open = searching || !collapsedFolders.contains("\(botID):\(folder.id)")
                                let threads = bot.folderThreads(folder.id, personWorkThreads: workThreads, botThreads: botThreads)
                                HStack(spacing: 6) {
                                    if let emoji = folder.emoji, !emoji.isEmpty { Text(emoji) }
                                    else { Image(systemName: "folder") }
                                    Text(folder.name).lineLimit(1)
                                    Text("\(threads.count)").monospacedDigit().opacity(0.6)
                                    if !open { FolderStatusMark(status: FolderStatus(threads)) }
                                }
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(Theme.parity(Color.secondary, Theme.textSecondary))
                                .frame(minHeight: 40)
                                .contentShape(Rectangle())
                                .folderMenu(folder, of: bot, actions: threadActions, session: session)
                                .accessibilityIdentifier("folder.\(bot.id).\(folder.id)")
                            }
                        } else {
                            threadLinks(group.tasks, bot: bot)
                        }
                    }
                    let background = bot.backgroundTasks(personWorkThreads: workThreads, botThreads: botThreads)
                    if !searching && !background.isEmpty {
                        Button {
                            Haptics.selection()
                            showBackground.toggle()
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "square.stack.3d.up")
                                    .font(.system(size: 11, weight: .medium))
                                Text(showBackground ? "Hide background" : "Show background")
                                Text("\(background.count)").monospacedDigit().opacity(0.6)
                                Spacer(minLength: 0)
                            }
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(Theme.parity(Color.secondary, Theme.textSecondary))
                            .frame(minHeight: 40)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("threads-background.\(bot.id)")
                        if showBackground {
                            threadLinks(background, bot: bot).padding(.leading, 8)
                        }
                    }
                }
            }
            .padding(.leading, 88)
            .padding(.trailing, 18)
            .padding(.bottom, isExpanded ? 12 : 0)
            .snoozeExpiryTick(nextSnoozeExpiry, tick: $snoozeTick)
        }
    }

    private func threadLinks(_ tasks: [BotTask], bot: Bot) -> some View {
        ForEach(tasks, id: \.threadId) { task in
            if let projected = bot.projected(forThread: task.threadId) {
                NavigationLink(value: Chat.bot(projected)) {
                    BotThreadRow(task: task, queued: session.state.pendingQueued[task.threadId]?.isEmpty == false)
                        .padding(.vertical, 8)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .threadMenu(task, owner: .bot(bot), actions: threadActions, session: session)
                .accessibilityIdentifier("thread.\(task.threadId)")
            }
        }
    }

    private func createThread(for bot: Bot) {
        guard !creating else { return }
        creating = true
        Task {
            defer { creating = false }
            if let created = await session.createRosterThread(for: bot) {
                open(.bot(created))
            }
        }
    }
}

extension Session {
    /// A new thread started from the home list, in either density. A
    /// failure always says something, even when the client had no error.
    func createRosterThread(for bot: Bot, confidential: Bool? = nil) async -> Bot? {
        let flag = confidential ?? NewThreadChoice.ordinary(orgDefaultConfidential: confidentialThreadsByDefault).confidential
        if let created = await createTask(for: bot, title: nil, confidential: flag) { return created }
        if actionError == nil {
            actionError = String(localized: "Couldn't create a thread. Check the connection and try again.")
        }
        return nil
    }
}

extension View {
    /// A timed snooze ends on the wall clock, not on a server ping: bump
    /// `tick` when the nearest expiry passes so a view reading the thread
    /// list folds that thread back in without waiting for the next snapshot.
    /// Mirrors the desktop's useSnoozeExpiry.
    func snoozeExpiryTick(_ nextExpiry: Double?, tick: Binding<Int>) -> some View {
        task(id: "\(nextExpiry ?? 0):\(tick.wrappedValue)") {
            guard let nextExpiry else { return }
            let seconds = max(0, (nextExpiry - Date().timeIntervalSince1970 * 1_000) / 1_000) + 0.05
            // Remote deadlines can be arbitrarily distant. Bound the
            // duration conversion and re-arm with the tick until due.
            try? await Task.sleep(for: .seconds(min(86_400, seconds)))
            guard !Task.isCancelled else { return }
            tick.wrappedValue += 1
        }
    }
}
