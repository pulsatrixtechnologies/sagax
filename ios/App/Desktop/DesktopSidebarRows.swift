// iPad I2: the desktop sidebar's rows (`BotListItem`, `GroupListItem`,
// `SidebarThreadRow` and the pinned tiles in Sidebar.tsx), per density:
//
// - comfortable: 259 x 54 (py 8), avatar 36 at x 16, the name 14/20 medium
//   at x 60 (no title chip: the title is read out with the name), the
//   preview 13/18 under it; 36 pt kept on the right for "⋯".
// - compact: 259 x 40 (py 6), avatar 28, the name only (the quiet rows).
// - icons: 63 x 48 (py 6), the avatar 36 centred; a group 52 tall.
//
// Show threads moves the text 16 pt right (pl-6) for the disclosure and,
// on hover, reserves room for New thread and "⋯" (pr-[64px]).
import SwiftUI
import UIKit
import GameController
import CompanionCore

/// The desktop's two row layouts (src/styles.css `@custom-variant touch`,
/// `(hover: none), (pointer: coarse)`): with a pointer a row's New thread
/// and "⋯" show on hover only; on touch they stay at 70 % (`touch:opacity-70`).
/// The iPad has a pointer once a trackpad or a mouse is connected
/// (GameController's `GCMouse`) or once a hover was seen; Mac (Designed for
/// iPad) always has one. The parity captures draw the pointer layout, as
/// the desktop's references are taken with a mouse; `-desktop.touchRows YES`
/// forces the touch layout (the UI tests tap the "⋯").
@MainActor
final class DesktopPointer: ObservableObject {
    static let shared = DesktopPointer()
    @Published private(set) var present: Bool
    private let forced: Bool?
    private var observers: [NSObjectProtocol] = []

    private init() {
        let defaults = UserDefaults.standard
        if defaults.object(forKey: "desktop.touchRows") != nil {
            forced = !defaults.bool(forKey: "desktop.touchRows")
        } else if ParityMode.isActive {
            forced = true
        } else {
            forced = nil
        }
        present = forced ?? (ProcessInfo.processInfo.isiOSAppOnMac || GCMouse.current != nil)
        guard forced == nil else { return }
        for name in [NSNotification.Name.GCMouseDidConnect, .GCMouseDidDisconnect] {
            observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated { DesktopPointer.shared.refresh() }
            })
        }
    }

    private func refresh() {
        present = ProcessInfo.processInfo.isiOSAppOnMac || GCMouse.current != nil
    }

    /// A hover event: a pointer is there.
    func sawHover() {
        if forced == nil, !present { present = true }
    }
}

extension Chat {
    /// The bot's title (its label), as the desktop's chip shows it.
    var desktopTitle: String? {
        guard case let .bot(bot) = self else { return nil }
        let title = bot.title.trimmingCharacters(in: .whitespacesAndNewlines)
        return title.isEmpty ? nil : title
    }

    /// Waiting on the person, working, or idle (the row's dot and line).
    var desktopStatus: RosterRowStatus {
        switch self {
        case let .bot(bot): bot.rosterStatus(hasPendingCard: false)
        case let .room(room): room.busyBotId != nil ? .working : .idle
        }
    }

    /// One thread is the bot itself: the disclosure earns its place once
    /// there is a list (a second thread or a folder).
    var desktopHasThreadList: Bool {
        guard case let .bot(bot) = self else { return false }
        // Count as if Person-work threads were on so the disclosure stays
        // available when hand-offs exist; the list itself reads the prefs.
        // (This Chat property is nonisolated; SidebarPrefsModel is MainActor.)
        return bot.visibleTasks(personWorkThreads: true).count > 1
            || !(bot.projects ?? []).isEmpty
    }
}

// MARK: - Pinned tiles

/// SidebarPinnedGrid.tsx: 95 x 112 tiles (92 without a role), 4 pt apart and
/// centred (12 between lines), 12 pt under the head: 6 over a 60 pt
/// portrait, 6 to the name 12/16, 4 to the role as plain 12/16 secondary
/// text, 4 under; the selected one a 12 pt card (7% ink over the rail). In
/// the rail, one column of tiles with a 36 pt avatar. [M-20261209-044]
struct DesktopPinnedTiles: View {
    @Environment(\.desktopTheme) private var theme
    @EnvironmentObject private var model: DesktopShellModel
    let chats: [Chat]

    var body: some View {
        if chats.isEmpty {
            EmptyView()
        } else if model.density == .icons {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(chats, id: \.id) { chat in
                    DesktopPinnedTile(chat: chat, rail: true)
                }
            }
            .padding(.vertical, 6)
            .padding(.bottom, 8)
        } else {
            let count = min(chats.count, 3)
            let columns = Array(repeating: GridItem(.fixed(95), spacing: 4), count: count)
            LazyVGrid(columns: columns, spacing: 12) {
                ForEach(chats, id: \.id) { chat in
                    DesktopPinnedTile(chat: chat, rail: false)
                }
            }
            .frame(maxWidth: .infinity)
            // pt-3, then pb-1.5 and mb-4 before the first section
            .padding(.top, 12)
            .padding(.bottom, 22)
        }
    }
}

struct DesktopPinnedTile: View {
    @Environment(\.desktopTheme) private var theme
    @EnvironmentObject private var session: Session
    @EnvironmentObject private var model: DesktopShellModel
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    let chat: Chat
    let rail: Bool
    @State private var hovering = false

    var body: some View {
        // a full page (Automations, Team map, Memory) leaves no row selected
        let selected = model.selected?.id == chat.id && model.page == nil
        let menu = DesktopSidebarMenus(session: session, model: model, prefs: prefs).entries(for: menuKind).0
        Button { model.open(session.returning(to: chat)) } label: {
            VStack(spacing: 6) {
                ChatAvatarView(chat: chat, size: rail ? 36 : 64, state: .idle, background: theme.sidebar, fillBox: true, sidebar: true)
                    .frame(width: rail ? 36 : 64, height: rail ? 36 : 60)
                if !rail {
                    VStack(spacing: 4) {
                        DesktopLineText(text: PeopleDirectory.shared.name(chat, session: session), size: 12,
                                     color: theme.sidebarInk, lineHeight: 16, centered: true)
                            .frame(width: 79, height: 16)
                        if let title = chat.desktopTitle {
                            // BotRoleTag `tile`: plain secondary text, no outline
                            DesktopLineText(text: title, size: 12, color: theme.sidebarInkSecondary, lineHeight: 16, centered: true)
                                .frame(width: 79, height: 16)
                                .accessibilityHidden(true)
                        }
                    }
                }
            }
            .padding(.top, 6)
            .padding(.bottom, 4)
            .frame(width: rail ? 80 : 95, alignment: .top)
            .background(
                rail
                    ? (selected ? theme.sidebarSelected : (hovering ? theme.sidebarHover : .clear))
                    // the selected tile: 7% of the rail's ink over the rail
                    // (--color-sidebar-card), the hover wash at 60% on hover
                    : (selected ? theme.sidebarInk.opacity(0.07) : (hovering ? theme.sidebarHover.opacity(0.6) : .clear)),
                // rounded-[12px]: the selected tile is a 12 pt card
                in: RoundedRectangle(cornerRadius: rail ? theme.radiusXl : 12, style: .continuous)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .contextMenu { DesktopMenuItems(entries: menu) }
        .onDrag { NSItemProvider(object: "bot:\(chat.id)" as NSString) }
        .sidebarBotPinSwipe(chat, session: session)
        .accessibilityLabel(Text(verbatim: PeopleDirectory.shared.name(chat, session: session)))
        .accessibilityValue(Text(verbatim: prefs.showsAvatarFailure(chat, in: session) ? String(localized: "Step failed") : ""))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("desktop-pinned.\(chat.id)")
    }

    private var menuKind: DesktopMenuRequest.Kind {
        switch chat {
        case let .bot(bot): .bot(bot.id)
        case let .room(room): .room(room.id)
        }
    }
}

/// `BotRoleTag` in a row (LabelTag.tsx, #4093): " · Role" on the name's
/// line, 14/20 regular in the rail's secondary ink, no outline or fill, the
/// dot 4 pt before the role; it gives way before the name does.
struct DesktopRoleTag: View {
    @Environment(\.desktopTheme) private var theme
    let text: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            DesktopLineText(text: "·", size: 14, color: theme.sidebarInkSecondary, lineHeight: 20)
                .fixedSize()
            DesktopLineText(text: text, size: 14, color: theme.sidebarInkSecondary, lineHeight: 20)
        }
        .accessibilityHidden(true)
    }
}

struct DesktopTitleChip: View {
    @Environment(\.desktopTheme) private var theme
    let text: String
    var size: CGFloat = 11.5
    var maxWidth: CGFloat = 87
    var alignment: Alignment = .center

    var body: some View {
        DesktopLineText(text: text, size: size, color: theme.sidebarInkSecondary, lineHeight: 17)
            // px-1 inside the 1 pt outline, 19 tall
            .padding(.horizontal, 5)
            .frame(height: 19)
            .background(theme.sidebarInk.opacity(0.02), in: RoundedRectangle(cornerRadius: 5, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 5, style: .continuous).strokeBorder(theme.sidebarInk.opacity(0.055), lineWidth: 1))
            .frame(maxWidth: maxWidth, alignment: alignment)
            .fixedSize(horizontal: false, vertical: true)
    }
}

// MARK: - Row and its threads

/// A row, then (Show threads on, open) its thread list.
struct DesktopSidebarRowGroup: View {
    @EnvironmentObject private var session: Session
    @EnvironmentObject private var model: DesktopShellModel
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    let chat: Chat
    let preview: String
    let sectionId: String

    var body: some View {
        let threads = DesktopSidebarState.showThreads(model: model, prefs: prefs)
        let open = threads && model.density != .icons && chat.desktopHasThreadList && model.openThreadLists.contains(chat.id)
        VStack(alignment: .leading, spacing: 2) {
            AnyView(DesktopSidebarRow(chat: chat, preview: preview, showThreads: threads, threadsOpen: open))
            if open, case let .bot(bot) = chat {
                AnyView(DesktopThreadList(botId: bot.id))
            }
        }
    }
}

struct DesktopSidebarRow: View {
    @Environment(\.desktopTheme) private var theme
    @EnvironmentObject private var session: Session
    @EnvironmentObject private var model: DesktopShellModel
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    let chat: Chat
    let preview: String
    let showThreads: Bool
    let threadsOpen: Bool

    @ObservedObject private var pointer = DesktopPointer.shared

    private var density: DesktopSidebarDensity { model.density }
    private var isRoom: Bool { if case .room = chat { true } else { false } }
    /// `touch:pointer-events-auto touch:opacity-70`: without a pointer the
    /// row's actions stay on screen at 70 %.
    private var touchLayout: Bool { !pointer.present }

    var body: some View {
        // a full page (Automations, Team map, Memory) leaves no row selected
        let selected = model.selected?.id == chat.id && model.page == nil
        let hovered = model.hoveredRow == chat.id
        // multi-select (lot 6): a bot row's tap joins or leaves the choice
        let selecting = model.selection.active && !isRoom && density != .icons
        let chosen = selecting && model.selection.contains(chat.id)
        let menu = DesktopSidebarMenus(session: session, model: model, prefs: prefs).entries(for: menuKind).0
        return ZStack(alignment: .leading) {
            Button { if selecting { model.selection.toggle(chat.id) } else { open() } } label: {
                content(selected: selected, hovered: hovered && !selecting)
            }
            .buttonStyle(.plain)
            // the drag on the view that owns the context menu, so a long
            // press that moves lifts the row (iPadOS hands the menu's preview
            // to the drag)
            .contextMenu { DesktopMenuItems(entries: menu) }
            .onDrag { NSItemProvider(object: (isRoom ? "room:\(chat.id)" : "bot:\(chat.id)") as NSString) }
            .sidebarBotPinSwipe(chat, session: session)
            .accessibilityAddTraits(selected || chosen ? .isSelected : [])
            .accessibilityIdentifier("desktop-row.\(chat.id)")
            if density != .icons {
                if showThreads, chat.desktopHasThreadList { disclosure }
                // select mode puts the check where the actions were, on every row
                if !model.selection.active, hovered || touchLayout { hoverActions(menu: menu) }
            }
            if selecting { selectMark(chosen) }
        }
        // the rail's row: reference app's 54 pt square (`h-[54px] w-[54px]
        // p-[9px]`, rounded 10), centred in the rail
        .frame(width: density == .icons ? 54 : nil)
        // Unfolded, the selected thread below carries the one highlight
        // (the web's Sidebar.tsx rule): no second stacked block on the bot.
        .background(
            chosen || (selected && !selecting && !(showThreads && threadsOpen)) ? theme.sidebarSelected : (hovered && !selecting ? theme.sidebarHover : .clear),
            in: RoundedRectangle(cornerRadius: density == .icons ? 10 : theme.radiusLg, style: .continuous)
        )
        .frame(maxWidth: density == .icons ? .infinity : nil)
        .onHover { inside in
            if inside { pointer.sawHover(); model.hoveredRow = chat.id } else if model.hoveredRow == chat.id { model.hoveredRow = nil }
        }
    }

    private var menuKind: DesktopMenuRequest.Kind {
        switch chat {
        case let .bot(bot): .bot(bot.id)
        case let .room(room): .room(room.id)
        }
    }

    private func open() {
        model.open(session.returning(to: chat))
    }

    // MARK: Content

    @ViewBuilder
    private func content(selected: Bool, hovered: Bool) -> some View {
        switch density {
        case .icons:
            iconsContent
        case .compact, .comfortable:
            textContent(selected: selected, hovered: hovered)
        }
    }

    private var iconsContent: some View {
        avatar(size: 36)
            .padding(9)
            .frame(maxWidth: .infinity)
            .overlay(alignment: .bottomTrailing) {
                if chat.unread, !chat.busy {
                    Circle().fill(theme.accent)
                        .overlay(Circle().strokeBorder(theme.panel, lineWidth: 1))
                        .frame(width: 8, height: 8)
                        .padding(6)
                }
            }
            .contentShape(Rectangle())
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: accessibilityName))
    }

    private func textContent(selected: Bool, hovered: Bool) -> some View {
        let compact = density == .compact
        // BotListItem: the 36 pt portrait (28 compact) at pl-2, gap-2
        // before the name; comfortable rows h-[54px] (py-2)
        let avatarSize: CGFloat = compact ? 28 : 36
        let leading: CGFloat = showThreads ? 24 : 8
        // comfortable pr-2, compact pr-9, pr-[64px] while New thread and
        // "⋯" show (hover, touch), pr-9 for "⋯" alone (threads off) and for
        // the select check; a group row keeps pr-2
        let actionsShown = (hovered || touchLayout) && !model.selection.active
        let trailing: CGFloat = isRoom ? 8
            : model.selection.active ? 36
            : actionsShown ? (DesktopSidebarState.threadsOn(model: model, prefs: prefs) ? 64 : 36)
            : (compact ? 36 : 8)
        let status = chat.desktopStatus
        let unread = chat.unread && !chat.busy
        let quietStatus = status != .idle
        // `gap-2.5` before the name (comfortable); compact with Show threads: gap-1.5 py-1
        return HStack(spacing: showThreads && compact ? 6 : (compact ? 8 : 10)) {
            avatar(size: avatarSize)
            // the status line sits 1 pt under the name's (20 + 1 + 18 in a 54 pt row)
            VStack(alignment: .leading, spacing: compact ? 0 : 1) {
                // GroupListItem: `flex items-baseline` so the 12/16 time
                // shares a baseline with the 14/20 name (not centre, which
                // lifts the time ~4 pt).
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    if case let .bot(bot) = chat, bot.pinned == true {
                        DesktopIconView(icon: .pin, size: 12)
                            .foregroundStyle(theme.sidebarInkSecondary)
                    }
                    // a group's name is semibold while it is selected or unread (GroupListItem)
                    DesktopLineText(text: PeopleDirectory.shared.name(chat, session: session), size: 14,
                                 weight: isRoom && (chat.unread || (selected && !threadsOpen)) ? .semibold : .medium,
                                 color: theme.sidebarInk, lineHeight: 20)
                        .layoutPriority(2)
                    // BotRoleTag: " · Role" beside the name, 4 pt after it
                    if let title = chat.desktopTitle, !title.isEmpty {
                        DesktopRoleTag(text: title)
                    }
                    Spacer(minLength: 0)
                    if selected, !threadsOpen, !hovered, let time = lastTime {
                        // `text-[12px] leading-4` on GroupListItem's time
                        DesktopLineText(text: time, size: 12, color: theme.sidebarInkSecondary, lineHeight: 16)
                    }
                    if unread, threadsOpen || (compact && !quietStatus) {
                        Circle().fill(theme.accent).frame(width: 6, height: 6)
                    }
                }
                .frame(height: 20, alignment: .topLeading)
                if !threadsOpen, !compact || quietStatus {
                    HStack(spacing: 0) {
                        statusLine(status)
                        Spacer(minLength: 0)
                        if unread {
                            Circle().fill(theme.accent).frame(width: 8, height: 8)
                                .padding(.leading, 8)
                                .accessibilityLabel(Text("Unread"))
                        }
                    }
                    .frame(height: 18)
                }
            }
        }
        .padding(.leading, leading)
        .padding(.trailing, trailing)
        // comfortable: 20 + 1 + 18 in the 54 pt row, the name's line 8 under the row's top as drawn
        .padding(.top, compact ? (showThreads ? 4 : 6) : 8)
        .padding(.bottom, compact ? (showThreads ? 4 : 6) : 7)
        // compact 40, comfortable 54 (`h-[54px]`), rows 4 apart: the
        // 1366x1024 references' 44 and 58 pt pitches (2026-12-09)
        .frame(maxWidth: .infinity, minHeight: compact ? (showThreads ? 36 : 40) : 54, alignment: .leading)
        .contentShape(Rectangle())
    }

    @ViewBuilder
    private func statusLine(_ status: RosterRowStatus) -> some View {
        switch status {
        case .waitingOnYou:
            DesktopLineText(text: String(localized: "Waiting on you"), size: 13, color: theme.sidebarInkSecondary, lineHeight: 18)
        case .working:
            DesktopWorkingDots()
                .accessibilityLabel(Text("Working"))
        case .idle:
            DesktopLineText(text: preview, size: 13, color: theme.sidebarInkSecondary, lineHeight: 18)
        }
    }

    /// `max-w-[46%]` of the name line.
    private var lastTime: String? {
        guard let at = session.visibleTranscript(forThread: chat.threadId).last?.at, at > 0 else { return nil }
        return Date(timeIntervalSince1970: at / 1000).formatted(date: .omitted, time: .shortened)
    }

    private var accessibilityName: String {
        var name = PeopleDirectory.shared.name(chat, session: session)
        // the role tag is read out with the name
        if let title = chat.desktopTitle { name += ", " + title }
        if let sharer { name += ", " + String(localized: "Shared by \(sharer.name)") }
        if case let .room(room) = chat, let presence = PeopleDirectory.shared.presence(of: room, session: session) {
            name += ", " + PresenceDot.words(presence)
        }
        if chat.unread { name += ", " + String(localized: "Unread") }
        if prefs.showsAvatarFailure(chat, in: session) { name += ", " + String(localized: "Step failed") }
        return name
    }

    @ViewBuilder
    private func avatar(size: CGFloat) -> some View {
        let status = chat.desktopStatus
        Group {
            if case let .room(room) = chat, PeopleDirectory.shared.peer(room, session: session) == nil {
                DesktopStackedMauses(members: room.memberIds.compactMap { session.state.bot($0) }, density: density)
            } else {
                ChatAvatarView(chat: chat, size: size, state: MausState.forChat(chat, in: session), background: theme.sidebar, fillBox: true, sidebar: true)
                    .frame(width: size, height: size)
            }
        }
        .overlay(alignment: .bottomTrailing) {
            if let sharer {
                SharerBadge(sharer: sharer, avatarSize: size, ring: theme.sidebar)
            }
        }
        .overlay(alignment: isRoom ? .bottomTrailing : .bottomLeading) {
            if status != .idle {
                // presence dot: green while working, amber while waiting
                Circle()
                    .fill(status == .working ? theme.success : theme.warning)
                    .frame(width: density == .icons ? 12 : 10, height: density == .icons ? 12 : 10)
                    .overlay(Circle().strokeBorder(theme.sidebar, lineWidth: 2))
                    .offset(x: isRoom ? 2 : -2, y: 2)
            }
        }
    }

    private var sharer: BotSharer? {
        guard case let .bot(bot) = chat else { return nil }
        return PeopleDirectory.shared.sharer(of: bot, session: session)
    }

    /// `data-sidebar-select-mark`: an 18 pt ring at the row's right (right-3),
    /// accent and checked once the bot is chosen.
    private func selectMark(_ chosen: Bool) -> some View {
        ZStack {
            Circle().fill(chosen ? theme.accent : .clear)
            Circle().strokeBorder(chosen ? theme.accent : theme.sidebarInkSecondary.opacity(0.6), lineWidth: 1)
            if chosen {
                DesktopIconView(icon: .check, size: 12, strokeWidth: 3)
                    .foregroundStyle(theme.accentInk)
            }
        }
        .frame(width: 18, height: 18)
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.trailing, 12)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    // MARK: Hover controls

    /// The disclosure at x 2 (left-0.5), 20 pt, a 13 pt chevron.
    private var disclosure: some View {
        Button {
            withAnimation(.snappy(duration: 0.2)) {
                if model.openThreadLists.contains(chat.id) { model.openThreadLists.remove(chat.id) } else { model.openThreadLists.insert(chat.id) }
            }
        } label: {
            DesktopIconView(icon: .chevronRight, size: 13)
                .rotationEffect(.degrees(threadsOpen ? 90 : 0))
                .foregroundStyle(theme.inkSecondary)
                .frame(width: 20, height: 20)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.leading, 2)
        .accessibilityLabel(Text(threadsOpen ? "Collapse \(name)" : "Expand \(name)"))
        .accessibilityIdentifier("desktop-row-threads.\(chat.id)")
    }

    private var name: String { PeopleDirectory.shared.name(chat, session: session) }

    /// A bot row's New thread (Show threads on, `right-8`) and "⋯"
    /// (`right-1`), 28 pt each: on hover with a pointer, at 70 % on touch.
    /// A group row has no "⋯" (its menu is the context menu); its New
    /// thread is the desktop's `newGroupTask`, which the iPad's rooms do not
    /// have yet. New folder is in the thread list's own menu, not on the row.
    @ViewBuilder
    private func hoverActions(menu: [DesktopMenuEntry]) -> some View {
        if case let .bot(bot) = chat {
            HStack(spacing: 0) {
                Spacer(minLength: 0)
                // `showThreads` (useShowThreads): threads on, wherever they live
                if DesktopSidebarState.threadsOn(model: model, prefs: prefs) {
                    hoverButton(.plus, label: "New thread", id: "new-thread") {
                        Task {
                            if let created = await session.createRosterThread(for: bot) {
                                model.openThreadLists.insert(bot.id)
                                model.open(.bot(created))
                            }
                        }
                    }
                }
                if !menu.isEmpty {
                    Menu {
                        DesktopMenuItems(entries: menu)
                    } label: {
                        DesktopIconView(icon: .ellipsis, size: 15)
                            .foregroundStyle(theme.inkSecondary)
                            .frame(width: 28, height: 28)
                            .contentShape(Rectangle())
                    }
                    .menuStyle(.button)
                    .menuOrder(.fixed)
                    .buttonStyle(DesktopHoverSquareStyle())
                    .accessibilityLabel(Text("Actions for \(name)"))
                }
            }
            .padding(.trailing, 4)
            .opacity(model.hoveredRow == chat.id ? 1 : 0.7)
        }
    }

    private func hoverButton(_ icon: DesktopIcon, label: LocalizedStringKey, id: String, size: CGFloat = 14, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            DesktopIconView(icon: icon, size: size)
                .foregroundStyle(theme.inkSecondary)
                .frame(width: 28, height: 28)
                .contentShape(Rectangle())
        }
        .buttonStyle(DesktopHoverSquareStyle())
        .accessibilityLabel(Text(label))
        .accessibilityIdentifier("desktop-row-\(id).\(chat.id)")
    }
}

/// `hover:bg-raised` on a row's small buttons.
struct DesktopHoverSquareStyle: ButtonStyle {
    @Environment(\.desktopTheme) private var theme
    @State private var hovering = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background((hovering || configuration.isPressed) ? theme.raised : .clear, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
            .onHover { hovering = $0 }
    }
}

/// The three typing dots of a working row (`WorkingDots size 3.5`).
struct DesktopWorkingDots: View {
    @Environment(\.desktopTheme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var visible = false

    var body: some View {
        // Three steps a second (it woke five times a second), paused off
        // screen, in the background and under Reduce Motion, where the
        // first dot stays lit.
        let moving = visible && !reduceMotion && scenePhase == .active
        TimelineView(.animation(minimumInterval: 1.0 / 3, paused: !moving)) { context in
            let phase = moving ? Int(context.date.timeIntervalSinceReferenceDate * 3) % 3 : 0
            HStack(spacing: 3) {
                ForEach(0..<3, id: \.self) { index in
                    Circle()
                        .fill(theme.sidebarInkSecondary)
                        .frame(width: 3.5, height: 3.5)
                        .opacity(index == phase ? 1 : 0.4)
                }
            }
        }
        .frame(height: 18)
        .onAppear { visible = true }
        .onDisappear { visible = false }
    }
}

/// A group's member stack (`StackedMauses`): one face, or up to three
/// overlapping faces in the row's avatar footprint (comfortable 36 with
/// faces 20, compact 28 with 16, icons 40 with 22).
struct DesktopStackedMauses: View {
    let members: [Bot]
    let density: DesktopSidebarDensity

    /// `StackedMauses` (Sidebar.tsx): the box a bot row's avatar takes (36
    /// comfortable, 28 compact; 40 in the rail, 48 for a single face there),
    /// up to three faces (20, 16, 22) overlapped at the top left, bottom
    /// left and bottom right, no ring; each face a SidebarMascotAvatar, so
    /// a shape fills its box.
    var body: some View {
        let icons = density == .icons
        let slot: CGFloat = icons ? 40 : (density == .compact ? 28 : 36)
        let face: CGFloat = icons ? 22 : (density == .compact ? 16 : 20)
        let single: CGFloat = icons ? 44 : (density == .compact ? 28 : 36)
        if members.count <= 1 {
            Group {
                if let bot = members.first {
                    BotMascotView(bot: bot, size: single, state: .happy, animated: false, sidebarTapReact: true, fillBox: true)
                        .frame(width: single, height: single)
                } else {
                    DesktopIconView(icon: .users, size: 24).foregroundStyle(Color.secondary)
                }
            }
            .frame(width: icons ? 48 : slot, height: icons ? 48 : slot)
        } else {
            let shown = Array(members.prefix(3))
            let far = slot - face
            let spots: [CGPoint] = shown.count == 2
                ? [CGPoint(x: 0, y: 2), CGPoint(x: far, y: far)]
                : [CGPoint(x: 0, y: 0), CGPoint(x: 0, y: far), CGPoint(x: far, y: far)]
            ZStack(alignment: .topLeading) {
                // memberIds order, later faces over earlier (StackedMauses)
                ForEach(Array(shown.enumerated()), id: \.element.id) { index, bot in
                    BotMascotView(bot: bot, size: face, state: .idle, animated: false, sidebarTapReact: true, fillBox: true)
                        .frame(width: face, height: face)
                        .offset(x: spots[index].x, y: spots[index].y)
                        .zIndex(Double(index))
                }
            }
            .frame(width: slot, height: slot, alignment: .topLeading)
        }
    }
}

/// `GroupAvatarStack` (GroupPanel.tsx): a group's avatar in the chat
/// header's pill and the group panel: up to three faces (56 % of the box,
/// 62 % for two) at the top left, the right 18 % down, and 22 % in at the
/// bottom, the later ones over the earlier.
struct DesktopGroupAvatarStack: View {
    let members: [Bot]
    let size: CGFloat

    var body: some View {
        let shown = Array(members.prefix(3))
        Group {
            if shown.count <= 1 {
                if let bot = shown.first {
                    BotMascotView(bot: bot, size: size, state: .happy, animated: false)
                }
            } else {
                let face = (size * (shown.count == 2 ? 0.62 : 0.56)).rounded()
                let spots: [CGPoint] = shown.count == 2
                    ? [CGPoint(x: 0, y: 0), CGPoint(x: size - face, y: size - face)]
                    : [CGPoint(x: 0, y: 0), CGPoint(x: size - face, y: size * 0.18), CGPoint(x: size * 0.22, y: size - face)]
                ZStack(alignment: .topLeading) {
                    // memberIds order, later faces over earlier (GroupAvatarStack)
                    ForEach(Array(shown.enumerated()), id: \.element.id) { index, bot in
                        BotMascotView(bot: bot, size: face, state: .happy, animated: false)
                            .frame(width: face, height: face)
                            .offset(x: spots[index].x, y: spots[index].y)
                            .zIndex(Double(index))
                    }
                }
            }
        }
        .frame(width: size, height: size, alignment: .topLeading)
        .accessibilityHidden(true)
    }
}

struct DesktopPaletteIconChip: View {
    @Environment(\.desktopTheme) private var theme
    let icon: DesktopIcon
    let size: CGFloat

    var body: some View {
        DesktopIconView(icon: icon, size: size / 2)
            .foregroundStyle(theme.inkSecondary)
            .frame(width: size, height: size)
            .background(theme.raisedHover, in: Circle())
            .accessibilityHidden(true)
    }
}

struct DesktopPaletteRoomAvatar: View {
    @EnvironmentObject private var session: Session
    let room: Room
    let size: CGFloat

    var body: some View {
        if let peer = PeopleDirectory.shared.peer(room, session: session) {
            PersonAvatar(initials: peer.initials, size: size, presenceId: peer.id)
        } else {
            let members = room.memberIds.compactMap { session.state.bot($0) }
            if members.isEmpty {
                DesktopPaletteIconChip(icon: .users, size: size)
            } else {
                DesktopGroupAvatarStack(members: members, size: size)
            }
        }
    }
}

// MARK: - Threads

/// The thread tree under an open bot (`BotThreadList`): unfiled threads,
/// then each folder with its threads; 32 pt rows (28 compact), 13 medium,
/// the current one semibold on the selected fill. The thread and folder
/// menus are WP5's.
struct DesktopThreadList: View {
    @Environment(\.desktopTheme) private var theme
    @EnvironmentObject private var session: Session
    @EnvironmentObject private var model: DesktopShellModel
    let botId: String

    var body: some View {
        if let bot = session.state.bot(botId) {
            let workThreads = SidebarPrefsModel.shared.prefs.personWorkThreads
            let botThreads = SidebarPrefsModel.shared.prefs.showBotThreads
            let groups = bot.threadGroups(
                queuedThreadIds: session.state.queuedThreadIds,
                includingEmptyFolders: true,
                personWorkThreads: workThreads,
                botThreads: botThreads
            )
            VStack(alignment: .leading, spacing: 2) {
                ForEach(groups) { group in
                    if let folder = group.project {
                        folderRow(folder, bot: bot, count: group.tasks.count)
                        if !model.foldedFolders.contains("\(bot.id):\(folder.id)") {
                            ForEach(group.tasks, id: \.threadId) { task in
                                DesktopThreadRow(task: task, bot: bot, indent: 12)
                            }
                        }
                    } else {
                        ForEach(group.tasks, id: \.threadId) { task in
                            DesktopThreadRow(task: task, bot: bot, indent: 0)
                        }
                    }
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("desktop-threads.\(bot.id)")
        }
    }

    private func folderRow(_ folder: BotProject, bot: Bot, count: Int) -> some View {
        let key = "\(bot.id):\(folder.id)"
        let folded = model.foldedFolders.contains(key)
        return Button {
            withAnimation(.snappy(duration: 0.2)) {
                if folded { model.foldedFolders.remove(key) } else { model.foldedFolders.insert(key) }
            }
        } label: {
            HStack(spacing: 6) {
                DesktopIconView(icon: .chevronRight, size: 12)
                    .rotationEffect(.degrees(folded ? 0 : 90))
                if let emoji = folder.emoji, !emoji.isEmpty {
                    Text(verbatim: emoji).font(.system(size: 12))
                } else {
                    DesktopIconView(icon: .folderInput, size: 13)
                }
                Text(verbatim: folder.name)
                    .font(theme.font(13, .medium))
                    .lineLimit(1)
                Text(verbatim: "\(count)")
                    .font(theme.font(11))
                    .opacity(0.7)
                Spacer(minLength: 0)
            }
            .foregroundStyle(theme.sidebarInkSecondary)
            .padding(.leading, 24)
            .padding(.trailing, 8)
            .frame(height: 30)
            .contentShape(Rectangle())
        }
        .buttonStyle(DesktopSidebarRowButtonStyle())
        .folderMenu(folder, of: bot, actions: model.threadActions, session: session)
        .accessibilityIdentifier("desktop-folder.\(bot.id).\(folder.id)")
    }
}

struct DesktopThreadRow: View {
    @Environment(\.desktopTheme) private var theme
    @EnvironmentObject private var session: Session
    @EnvironmentObject private var model: DesktopShellModel
    let task: BotTask
    let bot: Bot
    let indent: CGFloat
    @State private var hovering = false

    var body: some View {
        let current = model.selected?.threadId == task.threadId
        let compact = model.density == .compact
        let actions = model.threadActions
        return HStack(spacing: 0) {
            Button {
                if let projected = bot.projected(forThread: task.threadId) { model.open(.bot(projected)) }
            } label: {
                HStack(spacing: 8) {
                    Text(verbatim: task.displayTitle)
                        .font(theme.font(13, current || task.unread == true ? .semibold : .medium))
                        .foregroundStyle(current || task.unread == true ? theme.sidebarInk : theme.sidebarInkSecondary)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    if task.isConfidential {
                        ConfidentialMark(showsLabel: !compact)
                    }
                    if task.pinned == true {
                        DesktopIconView(icon: .pin, size: 11).foregroundStyle(theme.sidebarInkSecondary)
                    }
                    if task.activity == "waiting-on-you" {
                        Text("Waiting").font(theme.font(10, .medium)).foregroundStyle(theme.warning)
                    } else if task.isWorking {
                        let selection = task.modelSelection ?? bot.modelSelection
                        if UltracodeEffort.isUltracode(selection.effort) {
                            Circle()
                                .fill(Color(red: 0.49, green: 0.23, blue: 0.93))
                                .frame(width: 8, height: 8)
                                .accessibilityLabel(Text("Ultracode"))
                        } else {
                            ProgressView().controlSize(.mini).tint(theme.success)
                        }
                    }
                    if task.unread == true {
                        Circle().fill(theme.accent).frame(width: 6, height: 6)
                    }
                }
                .padding(.leading, 24 + indent)
                .padding(.trailing, 4)
                .frame(minHeight: compact ? 28 : 32)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Menu {
                ThreadMenu(
                    task: task,
                    plan: actions.plan(for: task, owner: .bot(bot), in: session),
                    folders: bot.folders,
                    regenerating: actions.regenerating.contains(task.threadId)
                ) { action in
                    actions.perform(action, on: ThreadTarget(task: task, owner: actions.liveOwner(.bot(bot), in: session)), session: session)
                }
            } label: {
                DesktopIconView(icon: .ellipsis, size: 14)
                    .foregroundStyle(theme.sidebarInkSecondary)
                    .frame(width: 24, height: 24)
                    .contentShape(Rectangle())
            }
            .opacity(hovering ? 1 : 0)
            .padding(.trailing, 2)
            .accessibilityLabel(Text("Thread actions"))
            .accessibilityIdentifier("desktop-thread-actions.\(task.threadId)")
        }
        .background(
            current ? theme.sidebarSelected : (hovering ? theme.sidebarHover : .clear),
            in: RoundedRectangle(cornerRadius: theme.radiusLg, style: .continuous)
        )
        .onHover { hovering = $0 }
        .threadMenu(task, owner: .bot(bot), actions: actions, session: session)
        .accessibilityIdentifier("desktop-thread.\(task.threadId)")
    }
}
