// The drawer of Duet (#9616): the Primary Bot, a search, then the person's
// other bots and groups in their own sections, and the settings. The list is
// the home's own (`ChatListView`: the same order, folds, menus and swipes);
// only its rows are drawn for the drawer.
import CompanionCore
import SwiftUI

struct DuetDrawer<Rows: View, Foot: View>: View {
    @Environment(\.themePalette) private var palette
    let bot: Bot?
    let search: () -> Void
    let create: () -> Void
    let settings: () -> Void
    @ViewBuilder let rows: () -> Rows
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
                button("magnifyingglass", label: "Search", id: "home-search", action: search)
            }
            .padding(.leading, 8)
            .frame(minHeight: 44)
            Rectangle().fill(palette.hairline.color).frame(height: 0.7).padding(.top, 9).padding(.leading, 4)
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 0) {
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
                .padding(.top, 8)
                .padding(.bottom, 16)
            }
            .accessibilityIdentifier("roster-list")
            foot()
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
