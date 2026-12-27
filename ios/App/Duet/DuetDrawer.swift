// The drawer of Duet (#9616): the Primary Bot, a search, then the person's
// other bots and groups in their own sections, and the settings. The list is
// the home's own (`ChatListView`: the same order, folds, menus and swipes);
// only its rows are drawn for the drawer.
import CompanionCore
import SwiftUI

struct DuetDrawer<Rows: View, Topics: View, Foot: View>: View {
    @Environment(\.themePalette) private var palette
    /// Its sections follow the person's order, and each part can be hidden (Customize).
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    let bot: Bot?
    let search: () -> Void
    let create: () -> Void
    let settings: () -> Void
    @ViewBuilder let rows: () -> Rows
    /// The Primary Bot's threads, for a person who turned them on.
    @ViewBuilder let topics: () -> Topics
    /// Takes the settings' place while rows are being selected.
    @ViewBuilder let foot: () -> Foot

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 11) {
                if let bot {
                    HStack(spacing: 11) {
                        DuetFace(bot: bot, size: 36)
                        VStack(alignment: .leading, spacing: 0) {
                            Text(verbatim: bot.name).font(Theme.font(17.5, .medium)).foregroundStyle(palette.textPrimary.color)
                            Text("Primary Bot").font(Theme.font(12)).foregroundStyle(palette.textSecondary.color)
                        }
                        .lineLimit(1)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isHeader)
                }
                Spacer(minLength: 0)
                if prefs.uiLayout.shows("drawerSearch") { button("magnifyingglass", label: "Search", id: "home-search", action: search) }
            }
            .padding(.leading, 8)
            .frame(minHeight: 44)
            Rectangle().fill(palette.hairline.color).frame(height: 0.7).padding(.top, 9).padding(.leading, 4)
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(prefs.uiLayout.visible(.duetDrawer), id: \.self) { section in
                        if section == "topics" {
                            topics()
                        } else {
                            HStack(spacing: 0) {
                                Text("Bots and groups")
                                    .font(Theme.font(13, .medium))
                                    .foregroundStyle(palette.textTertiary.color)
                                    .accessibilityAddTraits(.isHeader)
                                Spacer(minLength: 0)
                                button("plus", label: "Create", id: "home-plus", action: create)
                            }
                            .padding(.leading, 14)
                            rows()
                        }
                    }
                }
                .padding(.top, 8)
                .padding(.bottom, 16)
            }
            .accessibilityIdentifier("roster-list")
            foot()
            if prefs.uiLayout.shows("drawerSettings") {
                Button {
                    Haptics.selection()
                    settings()
                } label: {
                    HStack(spacing: 0) {
                        Image(systemName: "gearshape").font(.system(size: 17)).frame(width: 52)
                        Text("Settings").font(Theme.font(16, .medium))
                        Spacer(minLength: 0)
                    }
                    .foregroundStyle(palette.textPrimary.color)
                    .frame(minHeight: 50)
                    .contentShape(Rectangle())
                }
                .buttonStyle(DuetPress())
                .accessibilityIdentifier("duet-drawer-settings")
            }
        }
        .padding(.leading, 16)
        .padding(.top, 22)
    }

    private func button(_ symbol: String, label: LocalizedStringKey, id: String, action: @escaping () -> Void) -> some View {
        Button {
            Haptics.selection()
            action()
        } label: {
            Image(systemName: symbol).font(.system(size: 17)).foregroundStyle(palette.textPrimary.color)
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(DuetPress())
        .accessibilityLabel(Text(label))
        .accessibilityIdentifier(id)
    }
}

/// The Primary Bot's topics: the newest threads, the one on screen marked,
/// and a new one.
struct DuetTopics: View {
    @Environment(\.themePalette) private var palette
    @EnvironmentObject private var session: Session
    @ObservedObject private var gate = DuetGate.shared
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    @State private var starting = false
    @State private var all = false
    let bot: Bot
    /// The thread to show; nil once a new one could not be made.
    let open: (String?) -> Void

    private static let few = 5

    var body: some View {
        let live = session.state.bot(bot.id) ?? bot
        let main = live.mainThreadId ?? live.threadId
        let grouped = live.threadGroups(queuedThreadIds: session.state.queuedThreadIds).flatMap(\.tasks)
        let threads = grouped.filter { $0.threadId == main } + grouped.filter { $0.threadId != main }
        VStack(alignment: .leading, spacing: 0) {
            ForEach(all ? threads : Array(threads.prefix(Self.few)), id: \.threadId) { thread in
                let on = thread.threadId == gate.openThread
                Button {
                    Haptics.selection()
                    open(thread.threadId)
                } label: {
                    row(on ? "square.stack.3d.up.fill" : "bubble.left", topicTitle(thread, main: main),
                        second: thread.busy == true ? Text("working") : Text(verbatim: RelativeStamp.separator(Date(timeIntervalSince1970: thread.createdAt / 1000))),
                        dot: thread.unread == true)
                        .background { if on { RoundedRectangle(cornerRadius: 20, style: .continuous).fill(palette.textPrimary.color.opacity(palette.isDark ? 0.2 : 0.09)) } }
                }
                .buttonStyle(DuetPress())
                .accessibilityAddTraits(on ? .isSelected : [])
                .accessibilityIdentifier("duet-topic.\(thread.threadId)")
            }
            if !all, threads.count > Self.few {
                Button { withAnimation(.snappy(duration: 0.25)) { all = true } } label: { row("ellipsis", Text("All topics")) }
                    .buttonStyle(DuetPress())
                    .accessibilityIdentifier("duet-topics-all")
            }
            if prefs.threads.allows(.newThread) {
                Button { start(live) } label: { row("plus", Text("New topic")).opacity(starting ? 0.5 : 1) }
                    .buttonStyle(DuetPress())
                    .disabled(starting)
                    .accessibilityIdentifier("duet-topic-new")
            }
        }
        .padding(.trailing, 2)
        .padding(.bottom, 14)
    }

    private func topicTitle(_ thread: BotTask, main: String) -> Text {
        // Compare the stored title before ThreadTitle translates it.
        let title = thread.title.trimmingCharacters(in: .whitespacesAndNewlines)
        let unnamed = title.isEmpty || title == "New thread" || title == "New task"
        if thread.threadId == main {
            let heading = Text("Everything, your main thread")
            return unnamed ? heading : heading + Text(verbatim: "\n" + thread.displayTitle)
        }
        return unnamed ? Text("New topic") : Text(verbatim: thread.displayTitle)
    }

    private func start(_ bot: Bot) {
        guard !starting else { return }
        Haptics.selection()
        starting = true
        Task {
            let confidential = NewThreadChoice.ordinary(orgDefaultConfidential: session.confidentialThreadsByDefault).confidential
            let made = await session.createTask(for: bot, title: nil, confidential: confidential)
            starting = false
            if let made { open(made.threadId) }
        }
    }

    private func row(_ symbol: String, _ title: Text, second: Text? = nil, dot: Bool = false) -> some View {
        HStack(spacing: 0) {
            Image(systemName: symbol).font(.system(size: 17)).frame(width: 52)
            VStack(alignment: .leading, spacing: 1) {
                title.font(Theme.font(16, .medium))
                if let second { second.font(Theme.font(12)).foregroundStyle(palette.textSecondary.color) }
            }
            .fixedSize(horizontal: false, vertical: true)
            .multilineTextAlignment(.leading)
            .padding(.vertical, 5)
            Spacer(minLength: 8)
            if dot { Circle().fill(palette.unreadDot.color).frame(width: 8, height: 8).padding(.trailing, 14).accessibilityLabel(Text("Unread")) }
        }
        .foregroundStyle(palette.textPrimary.color)
        .frame(maxWidth: .infinity, minHeight: 51, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// One bot or group in the drawer: its face, its name, its role and what it
/// does now, a dot when something waits to be read.
struct DuetDrawerRow: View {
    @Environment(\.themePalette) private var palette
    @EnvironmentObject private var session: Session
    @ObservedObject private var people = PeopleDirectory.shared
    let chat: Chat
    let preview: RosterPreviewLine
    let status: HomeRowStatus
    var selection: HomeChatRow.Selection?

    var body: some View {
        HStack(spacing: 0) {
            Group {
                if case let .bot(bot) = chat { DuetFace(bot: bot, size: 32) } else {
                    ChatAvatarView(chat: chat, size: 32, background: palette.bg.color)
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if let selection { HomeSelectionMark(selected: selection.selected).offset(x: 5, y: 4) }
            }
            .frame(width: 52)
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: people.name(chat, session: session)).font(Theme.font(16, .medium)).foregroundStyle(palette.textPrimary.color)
                if let second { second.font(Theme.font(12)).foregroundStyle(palette.textSecondary.color) }
            }
            .lineLimit(1)
            Spacer(minLength: 8)
            if status.unread || status.waiting {
                Circle().fill(palette.unreadDot.color).frame(width: 8, height: 8).padding(.trailing, 14)
                    .accessibilityLabel(status.waiting ? Text("Waiting on you") : Text("Unread"))
            }
        }
        .frame(maxWidth: .infinity, minHeight: 51, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selection?.selected == true ? .isSelected : [])
    }

    private var role: String {
        if case let .bot(bot) = chat { return bot.title.trimmingCharacters(in: .whitespacesAndNewlines) }
        return ""
    }

    private var second: Text? {
        let now: Text? = status.waiting ? Text("needs you") : status.working ? Text("working") : nil
        switch (role.isEmpty, now) {
        case (false, let now?): return Text(verbatim: role + " · ") + now
        case (false, nil): return Text(verbatim: role)
        case (true, let now?): return now
        case (true, nil): return preview.text.isEmpty ? nil : Text(verbatim: preview.text)
        }
    }
}

/// A section's title in the drawer; it folds, as on the home.
struct DuetDrawerSection: View {
    @Environment(\.themePalette) private var palette
    let title: String
    let collapsed: Bool
    let toggle: () -> Void

    var body: some View {
        Button {
            Haptics.selection()
            withAnimation(.snappy(duration: 0.22)) { toggle() }
        } label: {
            HStack(spacing: 7) {
                Text(verbatim: title).font(Theme.font(13, .medium)).lineLimit(1)
                Image(systemName: "chevron.down").font(.system(size: 10, weight: .medium)).rotationEffect(.degrees(collapsed ? -90 : 0))
                Spacer(minLength: 0)
            }
            .foregroundStyle(palette.textTertiary.color)
            .padding(.leading, 14)
            .padding(.top, 10)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: title))
        .accessibilityValue(collapsed ? Text("Collapsed") : Text("Expanded"))
        .accessibilityAddTraits(.isHeader)
    }
}
