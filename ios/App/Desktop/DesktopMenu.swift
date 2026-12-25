// iPad I2: the desktop sidebar's menus. One list of entries per menu (a bot
// row's Actions, a room row, a section header, the account), drawn as
// iPadOS's own menu: a pull-down from a row's "⋯" and from the account row,
// a context menu for a long press or a right click, with the same entries in
// the same order (M-20261222-108). `DesktopMenuPanel` draws the desktop's
// popover only where the app opens a menu by itself, which the system's menu
// cannot: the guided tour and the captures.
//
// The entries reuse the phone's feature logic: the WP5 thread and folder
// actions (`ThreadActions`), the WP6 sidebar preferences and section prompts
// (`SidebarPrefsModel`, `SidebarSectionActions`), the WP11 room prompts
// (`RoomActions`) and the session's pin, profile and section calls. What the
// pairing may not do is left out (`SurfaceGate`), never drawn disabled.
import SwiftUI
import UIKit
import CompanionCore

// MARK: - Entries

struct DesktopMenuEntry: Identifiable {
    enum Kind {
        case action(@MainActor () -> Void)
        case submenu([DesktopMenuEntry])
        case divider
    }

    var id: String
    var title: String = ""
    var icon: DesktopIcon?
    var danger = false
    var disabled = false
    /// One choice among several: the system draws its checkmark.
    var checked: Bool?
    /// A keycap hint at the trailing edge ("⌘ /").
    var shortcut: String?
    /// A quiet figure at the trailing edge ("44%" beside Usage).
    var value: String?
    /// `data-tour` id so the guided tour can point at this row.
    var tourAnchor: String?
    var kind: Kind

    static func divider(_ id: String) -> DesktopMenuEntry { DesktopMenuEntry(id: "divider.\(id)", kind: .divider) }

    var isDivider: Bool {
        if case .divider = kind { return true }
        return false
    }
}

/// What the shell's popover shows and where (shell coordinates).
struct DesktopMenuRequest: Equatable {
    enum Kind: Equatable {
        case bot(String)
        case room(String)
        case section(String)
        case profile
        case new
    }

    var kind: Kind
    /// The menu's top-left (a row's "⋯": its bottom-left; a right click:
    /// the pointer), or its bottom-left when `opensUp`.
    var anchor: CGPoint
    var opensUp = false
    /// A submenu id to open at once (the guided tour's Tools step).
    var expandSubmenu: String? = nil
}

/// The desktop popover's metrics, by menu (the DOM dumps 08, 10 and 11).
enum DesktopMenuStyle {
    case standard, section, profile, new

    var width: CGFloat {
        switch self {
        case .standard: 228
        case .section: 228 // min-w-[228px] on the menu family (menu-look.ts), DOM dump 10 of 2026-12-13
        case .profile: 228 // min-w-[228px] (SidebarProfileMenu.tsx), measured on 11
        case .new: 240
        }
    }

    /// The desktop's 228 is a minimum (`min-w-[228px]`): the menu grows to
    /// its longest row, up to `maxWidth`.
    func width(_ entries: [DesktopMenuEntry], font: UIFont, shortcuts: Bool) -> CGFloat {
        let widest = entries.map { entry -> CGFloat in
            func text(_ value: String) -> CGFloat { ceil((value as NSString).size(withAttributes: [.font: font]).width) }
            var row = text(entry.title) + (entry.icon == nil ? 0 : 24)
            if let value = entry.value { row += text(value) + 14 }
            if shortcuts, let shortcut = entry.shortcut { row += text(shortcut) + 18 }
            if case .submenu = entry.kind { row += 22 }
            return row
        }.max() ?? 0
        // 7 pt around the rows, 8 inside each, the row's own gap before its
        // end and a hair for the face's rounding
        return min(Self.maxWidth, max(width, widest + 42))
    }

    static let maxWidth: CGFloat = 340

    // `MENU_ROW_SHAPE` (menu-look.ts, #4157): every row of the menu family is 32 pt
    var rowHeight: CGFloat { 32 }
    var iconSize: CGFloat {
        switch self {
        case .profile: 18
        case .section: 14
        default: 16
        }
    }

    /// A divider's own height: `mx-2 my-1 h-[0.5px]` between entries; the
    /// account menu draws it inside the next item's block, one 2 pt gap less.
    var dividerHeight: CGFloat { self == .profile ? 6.5 : 8.5 }
    /// The icon's box (`size-5` in the account menu).
    var iconBox: CGFloat { self == .profile ? 20 : iconSize }

    /// The popover's height for `entries`: 6 pt padding and a 1 pt border
    /// each side, 2 pt between entries, a divider 8.5 pt.
    func height(_ entries: [DesktopMenuEntry]) -> CGFloat {
        let body = entries.reduce(CGFloat(0)) { $0 + ($1.isDivider ? dividerHeight : rowHeight) }
        return body + CGFloat(max(0, entries.count - 1)) * 2 + 14
    }
}

// MARK: - Popover

/// The desktop's menu panel.
struct DesktopMenuPanel: View {
    @Environment(\.desktopTheme) private var theme
    let entries: [DesktopMenuEntry]
    let style: DesktopMenuStyle
    /// A submenu to open at once (guided tour: Tools).
    var expandSubmenu: String? = nil
    var minimumRowHeight: CGFloat? = nil
    /// The metrics this panel had before the Mac's menu family (13/18 rows of
    /// 30 pt): My profile's toolbar menu, which the iPhone draws too, keeps
    /// them so the phone shows what it showed [D-20261209-054].
    var legacy = false
    let dismiss: () -> Void
    @State private var openSubmenuId: String?

    @ObservedObject private var keyboard = DesktopKeyboard.shared
    private var width: CGFloat {
        legacy ? style.width : style.width(entries, font: theme.uiFont(14), shortcuts: keyboard.present)
    }
    private var rowHeight: CGFloat { legacy ? 30 : style.rowHeight }
    /// `rounded-2xl` (16) on the surface and `rounded-[10px]` on a row; a
    /// square skin (Hibou 98, radius 0) keeps its square corners.
    private var surfaceRadius: CGFloat { legacy ? max(theme.radiusXl, 0) : (theme.radiusXl <= 0 ? 0 : 16) }
    private var rowRadius: CGFloat { legacy ? 6 : (theme.radiusXl <= 0 ? 0 : 10) }
    /// `--menu-hairline`: 10 % of the ink, 12 % on the light skins.
    private var edge: Color { legacy ? theme.border : theme.ink.opacity(theme.dark ? 0.10 : 0.12) }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(entries) { entry in
                row(entry)
            }
        }
        // `MENU_SURFACE`: p-1.5 inside the 1 pt hairline (10 % of the ink,
        // 12 % on the light skins), 16 pt corners, no shadow on the dark
        // skins (`--menu-shadow: none`), three soft layers on the light ones
        .padding(7)
        .frame(width: width, alignment: .leading)
        .background(theme.elevated, in: RoundedRectangle(cornerRadius: surfaceRadius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: surfaceRadius, style: .continuous)
                .strokeBorder(edge, lineWidth: 1)
        )
        .modifier(DesktopMenuShadow(legacy: legacy, radius: 16, y: 8))
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .accessibilityIdentifier("desktop-menu")
        .onAppear {
            if openSubmenuId == nil { openSubmenuId = expandSubmenu }
        }
        .onValueChange(of: expandSubmenu) { openSubmenuId = $0 }
    }

    @MainActor private func select(_ perform: @MainActor () -> Void) {
        dismiss()
        perform()
    }

    @ViewBuilder
    private func row(_ entry: DesktopMenuEntry) -> some View {
        switch entry.kind {
        case .divider:
            // my-1 around the line; the account menu's sits in the next
            // item's block (one gap less below it)
            Rectangle().fill(theme.border).frame(height: 0.5)
                .padding(.horizontal, 8)
                .padding(.top, 4)
                .padding(.bottom, style.dividerHeight - 4.5)
        case let .action(perform):
            Button {
                select(perform)
            } label: {
                label(entry, chevron: false)
                    .frame(minHeight: minimumRowHeight)
                    .contentShape(Rectangle())
            }
            .buttonStyle(DesktopMenuRowStyle(radius: rowRadius))
            .disabled(entry.disabled)
            .accessibilityIdentifier("desktop-menu.\(entry.id)")
            .modifier(DesktopMenuTourAnchor(entry.tourAnchor))
        case let .submenu(children):
            // A custom flyout keeps `data-tour` anchors in the tree (the
            // guided tour's Automations row). System Menu would hide them.
            Button {
                openSubmenuId = openSubmenuId == entry.id ? nil : entry.id
            } label: {
                label(entry, chevron: true)
            }
            .buttonStyle(DesktopMenuRowStyle(radius: rowRadius))
            .disabled(entry.disabled || children.isEmpty)
            .accessibilityIdentifier("desktop-menu.\(entry.id)")
            .modifier(DesktopMenuTourAnchor(entry.tourAnchor))
            .overlay(alignment: .topLeading) {
                if openSubmenuId == entry.id {
                    usageOrFlyout(entry, children)
                        .offset(x: width - 7, y: -7)
                }
            }
            .zIndex(openSubmenuId == entry.id ? 1 : 0)
        }
    }

    /// Usage draws the accounts table when a report has windows. With none,
    /// the one-row flyout stays, so a menu captured without the fixture is
    /// the same menu. The flyout view owns the shell, not this panel
    /// (My profile's toolbar menu hosts the panel too).
    @ViewBuilder
    private func usageOrFlyout(_ entry: DesktopMenuEntry, _ children: [DesktopMenuEntry]) -> some View {
        if entry.id == "usage" {
            DesktopUsageMenuGate(fallback: AnyView(submenuFlyout(children))) {
                if case let .action(perform) = children.first?.kind { select(perform) }
            }
        } else {
            submenuFlyout(children)
        }
    }

    private func submenuFlyout(_ children: [DesktopMenuEntry]) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(children) { child in
                if case let .action(perform) = child.kind {
                    Button {
                        select(perform)
                    } label: {
                        label(child, chevron: false)
                    }
                    .buttonStyle(DesktopMenuRowStyle(radius: rowRadius))
                    .disabled(child.disabled)
                    .accessibilityIdentifier("desktop-menu.\(child.id)")
                    .modifier(DesktopMenuTourAnchor(child.tourAnchor))
                }
            }
        }
        .padding(7)
        .frame(width: width, alignment: .leading)
        .background(theme.elevated, in: RoundedRectangle(cornerRadius: surfaceRadius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: surfaceRadius, style: .continuous)
                .strokeBorder(edge, lineWidth: 1)
        )
        .modifier(DesktopMenuShadow(legacy: legacy, radius: 12, y: 6))
    }

    private struct DesktopMenuTourAnchor: ViewModifier {
        let id: String?
        init(_ id: String?) { self.id = id }
        @ViewBuilder
        func body(content: Content) -> some View {
            if let id {
                content.desktopTourAnchor(id)
            } else {
                content
            }
        }
    }

    private func label(_ entry: DesktopMenuEntry, chevron: Bool) -> some View {
        let tint = entry.danger ? theme.danger : theme.ink
        // `MENU_ROW_SHAPE` and `.menu-glyph`: 14/20, a 16 pt glyph (stroke
        // 1.5) in its 18 pt slot at 64 % of the ink (66 % on the light
        // skins), 6 pt before the label [M-20261209-044]
        let textSize: CGFloat = legacy ? 13 : 14, lineHeight: CGFloat = legacy ? 18 : 20
        return HStack(spacing: legacy ? 8 : 6) {
            if let icon = entry.checked == true ? .check : entry.icon {
                if legacy {
                    DesktopIconView(icon: icon, size: style.iconSize)
                        .frame(width: style.iconBox, height: style.iconBox)
                } else {
                    DesktopIconView(icon: icon, size: 16, strokeWidth: 1.5)
                        .foregroundStyle(entry.danger ? theme.danger : theme.ink.opacity(theme.dark ? 0.64 : 0.66))
                        .frame(width: 18, height: 18)
                }
            }
            DesktopLineText(text: entry.title, size: textSize, color: tint, lineHeight: lineHeight)
            Spacer(minLength: 0)
            if let value = entry.value {
                DesktopLineText(text: value, size: textSize, color: theme.inkSecondary, lineHeight: lineHeight)
            }
            if let shortcut = entry.shortcut, keyboard.present {
                DesktopLineText(text: shortcut, size: 11, color: theme.inkSecondary, lineHeight: 11)
                    .padding(.horizontal, 6)
                    .frame(height: 17)
                    .overlay(RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(theme.hairline.opacity(0.5), lineWidth: 1))
            }
            if chevron {
                if legacy {
                    DesktopIconView(icon: .chevronRight, size: 14)
                        .foregroundStyle(theme.inkSecondary)
                } else {
                    DesktopIconView(icon: .chevronRight, size: 16, strokeWidth: 1.5)
                        .foregroundStyle(theme.ink.opacity(0.54))
                }
            }
        }
        .foregroundStyle(tint)
        .padding(.horizontal, 8)
        .frame(height: rowHeight)
        .frame(maxWidth: .infinity, alignment: .leading)
        .opacity(entry.disabled ? 0.4 : 1)
        .contentShape(Rectangle())
    }
}

/// `--menu-shadow`: none on the dark skins, soft layers on the light ones;
/// the panel's earlier shadow where it keeps its earlier metrics.
struct DesktopMenuShadow: ViewModifier {
    @Environment(\.desktopTheme) private var theme
    let legacy: Bool
    let radius: CGFloat
    let y: CGFloat

    func body(content: Content) -> some View {
        if legacy {
            content.shadow(color: .black.opacity(theme.dark ? 0.45 : 0.16), radius: radius, y: y)
        } else {
            content.shadow(color: theme.dark ? .clear : theme.ink.opacity(0.14), radius: 8, y: 3)
        }
    }
}

/// `hover:bg-hover` on a menu row.
struct DesktopMenuRowStyle: ButtonStyle {
    @Environment(\.desktopTheme) private var theme
    var radius: CGFloat
    @State private var hovering = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(
                (hovering || configuration.isPressed) ? theme.hover : .clear,
                in: RoundedRectangle(cornerRadius: radius, style: .continuous)
            )
            .onHover { hovering = $0 }
    }
}

/// The same entries as a system menu (a pull-down, a context menu or a
/// submenu).
struct DesktopMenuItems: View {
    let entries: [DesktopMenuEntry]
    var after: () -> Void = {}

    var body: some View {
        ForEach(entries) { entry in
            switch entry.kind {
            case .divider:
                Divider()
            case let .action(perform):
                action(entry, perform)
            case let .submenu(children):
                submenu(entry, children)
            }
        }
    }

    @ViewBuilder
    private func action(_ entry: DesktopMenuEntry, _ perform: @escaping @MainActor () -> Void) -> some View {
        Group {
            if let checked = entry.checked {
                Toggle(isOn: Binding(get: { checked }, set: { _ in after(); perform() })) { label(entry) }
            } else {
                Button(role: entry.danger ? .destructive : nil) {
                    after()
                    perform()
                } label: {
                    label(entry)
                }
                .keyboardShortcut(entry.shortcut == "⌘ /" ? KeyboardShortcut("/", modifiers: .command) : nil)
            }
        }
        .disabled(entry.disabled)
        .accessibilityIdentifier("desktop-menu.\(entry.id)")
    }

    /// A submenu of one entry is none: the entry takes its place under the
    /// submenu's heading. Usage keeps its submenu: its accounts are in it.
    @ViewBuilder
    private func submenu(_ entry: DesktopMenuEntry, _ children: [DesktopMenuEntry]) -> some View {
        if entry.id != "usage", children.count == 1, case let .action(perform) = children[0].kind {
            Section(entry.title) { action(children[0], perform) }
        } else {
            Menu {
                if entry.id == "usage", case let .action(perform) = children.first?.kind {
                    DesktopUsageMenuItems(viewUsage: { after(); perform() })
                } else {
                    AnyView(DesktopMenuItems(entries: children, after: after))
                }
            } label: {
                label(entry)
            }
            .disabled(entry.disabled || children.isEmpty)
            .accessibilityIdentifier("desktop-menu.\(entry.id)")
        }
    }

    /// An image, a title and, for a figure ("44%"), its grey line.
    @ViewBuilder
    private func label(_ entry: DesktopMenuEntry) -> some View {
        if let icon = entry.icon {
            Image(systemName: icon.symbol)
        }
        Text(verbatim: entry.title)
        if let value = entry.value {
            Text(verbatim: value)
        }
    }
}

/// A sidebar menu's entries, read when the system opens it.
struct DesktopSidebarPullDown: View {
    let kind: DesktopMenuRequest.Kind
    @EnvironmentObject private var session: Session
    @EnvironmentObject private var model: DesktopShellModel
    @ObservedObject private var prefs = SidebarPrefsModel.shared

    var body: some View {
        DesktopMenuItems(entries: DesktopSidebarMenus(session: session, model: model, prefs: prefs).entries(for: kind).0)
    }
}

/// The shell's layer for the open popover: a tap outside closes it.
struct DesktopMenuLayer: View {
    @Environment(\.desktopTheme) private var theme
    @ObservedObject private var keyboard = DesktopKeyboard.shared
    @EnvironmentObject private var session: Session
    @EnvironmentObject private var model: DesktopShellModel
    @ObservedObject private var prefs = SidebarPrefsModel.shared

    var body: some View {
        GeometryReader { geometry in
            if model.menu?.kind == .new {
                // New is the inline "To:" picker over the main column
                let left = model.sidebarWidth
                let right = model.panelShown ? CGFloat(model.columns.pane) : 0
                AnyView(DesktopComposePicker(width: max(0, geometry.size.width - left - right), height: geometry.size.height))
                    .offset(x: left)
            } else if let request = model.menu {
                let menus = DesktopSidebarMenus(session: session, model: model, prefs: prefs)
                let (entries, style) = menus.entries(for: request.kind)
                if !entries.isEmpty {
                    let size = CGSize(width: style.width(entries, font: theme.uiFont(14), shortcuts: keyboard.present), height: style.height(entries))
                    let origin = Self.origin(request, size: size, in: geometry.size)
                    ZStack(alignment: .topLeading) {
                        Color.black.opacity(0.001)
                            .contentShape(Rectangle())
                            .onTapGesture { model.menu = nil }
                            .accessibilityHidden(true)
                        DesktopMenuPanel(entries: entries, style: style, expandSubmenu: request.expandSubmenu) { model.menu = nil }
                            .offset(x: origin.x, y: origin.y)
                        // Esc closes it, as on the desktop
                        Button("") { model.menu = nil }
                            .keyboardShortcut(.cancelAction)
                            .opacity(0)
                            .accessibilityHidden(true)
                    }
                }
            }
        }
        // the shell's own frame: its rows give a menu's place in it, and the
        // "To:" bar starts under the status bar, as the header it covers
        .ignoresSafeArea(.container, edges: [.horizontal, .bottom])
        .ignoresSafeArea(.keyboard)
        // the Usage figure is read again each time the account menu opens
        // (useAccountMenuData, SidebarProfileMenu.tsx)
        .onValueChange(of: model.menu?.kind == .profile) { opened in
            if opened { Task { await model.refreshAccountUsage(session) } }
        }
    }

    /// Kept 8 pt inside the window, as `useMenuInWindow` (menu-look.tsx)
    /// keeps it: a menu that would leave the bottom opens upward when that
    /// side has more room, then every edge is clamped.
    static func origin(_ request: DesktopMenuRequest, size: CGSize, in bounds: CGSize) -> CGPoint {
        let roomBelow = bounds.height - request.anchor.y - 8
        let roomAbove = request.anchor.y - 8
        let flipsUp = request.opensUp || (size.height > roomBelow && roomAbove > roomBelow)
        let y = flipsUp ? request.anchor.y - size.height : request.anchor.y
        return CGPoint(
            x: max(8, min(request.anchor.x, bounds.width - size.width - 8)),
            y: max(8, min(y, bounds.height - size.height - 8))
        )
    }
}

// MARK: - The menus

/// The entries of every sidebar menu, from the session and the gate.
@MainActor
struct DesktopSidebarMenus {
    let session: Session
    let model: DesktopShellModel
    let prefs: SidebarPrefsModel

    let gate: SurfaceGate
    let templates: Bool

    func entries(for kind: DesktopMenuRequest.Kind) -> ([DesktopMenuEntry], DesktopMenuStyle) {
        switch kind {
        case let .bot(id):
            guard let bot = session.state.bot(id) else { return ([], .standard) }
            return (self.bot(bot), .standard)
        case let .room(id):
            guard let room = session.state.rooms.first(where: { $0.id == id }) else { return ([], .standard) }
            return (self.room(room), .standard)
        case let .section(id):
            return (section(id), .section)
        case .profile:
            return (profile(), .profile)
        case .new:
            return (new(), .new)
        }
    }

    // MARK: Bot row (BotContextMenu)

    func bot(_ bot: Bot) -> [DesktopMenuEntry] {
        var out: [DesktopMenuEntry] = []
        // New thread and New folder left the bot row (#182): they live in
        // the thread list, the chat header's or the sidebar tree's.
        // "Put on the desktop" floats the bot in its own window
        // (DesktopFloatingBots: an iPadOS scene Stage Manager floats).
        let copyId = DesktopMenuEntry(id: "copy-id", title: String(localized: "Copy conversation ID"), icon: .clipboardCopy, kind: .action {
            model.threadActions.copyConversationId(bot)
        })
        // BotContextMenu.tsx (2026-11-03 reference): New topic (threads
        // off), Pin, Move to ›, Select, then Rename the bot, Edit bot, Share, Make
        // primary bot, then Hide from sidebar, Archive, Delete.
        // New thread (threads on) or New topic comes first, then a line
        // (`divider("d-new")`)
        if DesktopSidebarState.threadsOn(model: model, prefs: prefs) {
            out.append(DesktopMenuEntry(id: "new-thread", title: String(localized: "New thread"), icon: .plus, kind: .action {
                Task {
                    if let created = await session.createRosterThread(for: bot) { model.open(.bot(created)) }
                }
            }))
        } else {
            out.append(DesktopMenuEntry(id: "new-topic", title: String(localized: "New topic"), icon: .plus, kind: .action {
                model.open(session.returning(to: .bot(bot)))
                session.startNewTopic(bot)
            }))
        }
        if gate.scope != .sidecar { out.append(.divider("d-new")) }
        out.append(pinBot(bot))
        if let move = moveBot(bot) { out.append(move) }
        // sidebar.bot.markUnread / markRead (Sidebar.tsx, #4639): under Move
        // to; the bell wears its dot while the bot is read, as on the Mac.
        // New window (the Mac's next row) is the chat header's, lot L17.
        let unread = bot.unread == true
        out.append(DesktopMenuEntry(
            id: unread ? "mark-read" : "mark-unread",
            title: unread ? String(localized: "Mark as Read") : String(localized: "Mark as Unread"),
            icon: unread ? .bell : .bellDot, kind: .action {
                if unread {
                    Task { await session.markRead(.bot(bot)) }
                } else {
                    model.threadActions.markUnread(bot, session: session)
                }
            }))
        if gate.scope == .sidecar {
            // Sidecar keeps Pin (the reference design). Electron remoteClient omits it.
            out.append(DesktopMenuEntry(id: "edit-profile", title: String(localized: "Edit profile"), icon: .pencil, kind: .action {
                model.open(.bot(bot))
                model.togglePanel()
            }))
            out.append(copyId)
            return out
        }
        // sidebar.select.start: the multi-select starts with this bot
        out.append(DesktopMenuEntry(id: "select", title: String(localized: "Select"), icon: .listChecks, kind: .action {
            model.selection.start(with: bot.id)
        }))
        out.append(.divider("d1"))
        out.append(DesktopMenuEntry(id: "rename", title: String(localized: "Rename the bot"), icon: .pencil, kind: .action {
            model.renameDraft = bot.name
            model.renamingBot = bot
        }))
        if gate.allows(.botOwnerExtras, bot: bot) {
            out.append(DesktopMenuEntry(id: "edit-bot", title: String(localized: "Edit bot"), icon: .squarePen, kind: .action {
                model.open(session.returning(to: .bot(bot)))
                model.showPersona()
            }))
        }
        out.append(DesktopMenuEntry(id: "share", title: String(localized: "Share"), icon: .share, kind: .action {
            model.sharingBotLink = URL(string: ThreadLink.botUrl(botId: bot.id, serverId: session.connection?.serverEnvironmentId))
        }))
        out += primaryEntries(bot)
        let floating = DesktopFloatingBots.shared.isFloating(bot.id)
        out.append(DesktopMenuEntry(
            id: floating ? "remove-from-desktop" : "put-on-desktop",
            title: floating ? String(localized: "Remove from the desktop") : String(localized: "Put on the desktop"),
            icon: .pictureInPicture,
            kind: .action { DesktopFloatingBots.shared.toggle(bot.id, model: model, session: session) }
        ))
        out.append(.divider("d2"))
        out.append(DesktopMenuEntry(id: "hide", title: String(localized: "Hide from sidebar"), icon: .eyeOff, kind: .action {
            prefs.hide(session, .bot, bot.id)
        }))
        if gate.allows(.botOwnerExtras, bot: bot) {
            let block = DesktopBotArchive.block(bot, in: session.state.bots)
            out.append(DesktopMenuEntry(id: "archive", title: String(localized: "Archive"), icon: .archive, disabled: block != nil, kind: .action {
                model.archivingBot = bot
            }))
            out.append(DesktopMenuEntry(id: "delete", title: String(localized: "Delete"), icon: .trash, danger: true, kind: .action {
                model.deletingBot = bot
            }))
        }
        return out
    }

    /// The Primary Bot (one per person): its own menu hands the role to
    /// another of the viewer's bots, the viewer's other bots take it.
    private func primaryEntries(_ bot: Bot) -> [DesktopMenuEntry] {
        switch PrimaryBotRules.menuAction(for: bot, viewerId: DesktopSidebarFlags.shared.viewerId) {
        case .make:
            return [DesktopMenuEntry(id: "make-primary", title: String(localized: "Make primary bot"), icon: .star, kind: .action {
                Task { await PrimaryBotActions.make(bot.id, session: session, done: { _ in }, working: .constant(false)) }
            })]
        case .replace:
            return [DesktopMenuEntry(id: "replace-primary", title: String(localized: "Replace with different Bot"), icon: .arrowLeftRight, kind: .action {
                model.replacingPrimary = bot
            })]
        case nil:
            return []
        }
    }

    private func pinBot(_ bot: Bot) -> DesktopMenuEntry {
        DesktopMenuEntry(
            id: "pin", title: bot.pinned == true ? String(localized: "Unpin") : String(localized: "Pin"),
            icon: bot.pinned == true ? .pinOff : .pin,
            kind: .action { Task { await session.setPinned(bot, pinned: bot.pinned != true) } }
        )
    }

    /// "Move to": the person's own sections on an organization server, the
    /// server's teams for a pairing that may file bots.
    private func moveBot(_ bot: Bot) -> DesktopMenuEntry? {
        let layout = prefs.layout(session)
        let title = String(localized: "Move to")
        if layout.personal {
            let key = PersonalSections.itemKey(bot: bot.id)
            let current = (prefs.personal ?? .empty).section(of: key)
            var children = layout.sectionNames.filter { $0 != current }.map { name in
                DesktopMenuEntry(id: "move.\(name)", title: name, kind: .action {
                    model.sectionActions.error = prefs.assignPersonal(session, key: key, to: name)
                })
            }
            if !children.isEmpty { children.append(.divider("move")) }
            if current != nil {
                children.append(DesktopMenuEntry(id: "move.general", title: String(localized: "Move to Unassigned"), icon: .folderInput, kind: .action {
                    model.sectionActions.error = prefs.assignPersonal(session, key: key, to: "")
                }))
            }
            children.append(DesktopMenuEntry(id: "move.new", title: String(localized: "New section…"), icon: .folderPlus, kind: .action {
                model.sectionActions.startNew(assigning: key)
            }))
            return DesktopMenuEntry(id: "move", title: title, icon: .folderPlus, kind: .submenu(children))
        }
        guard session.canAdminister || gate.scope == .sidecar else { return nil }
        let current = bot.section?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        var children = layout.sectionNames.filter { $0 != current }.map { name in
            DesktopMenuEntry(id: "move.\(name)", title: name, kind: .action {
                Task { await session.assignSection(name: name, botIds: [bot.id]) }
            })
        }
        if !current.isEmpty, gate.allows(.sectionManagement) {
            if !children.isEmpty { children.append(.divider("move")) }
            children.append(DesktopMenuEntry(id: "move.general", title: String(localized: "Move to Unassigned"), icon: .folderInput, kind: .action {
                Task { _ = await session.setServerSectionBots(current, add: [], remove: [bot.id]) }
            }))
        }
        return DesktopMenuEntry(id: "move", title: title, icon: .folderPlus, kind: .submenu(children))
    }

    // MARK: Room row (RoomContextMenu)

    func room(_ room: Room) -> [DesktopMenuEntry] {
        var out: [DesktopMenuEntry] = []
        let access = session.roomAccess(room)
        let actions = model.roomActions
        if session.groupPinsSupported, gate.scope != .sidecar {
            out.append(DesktopMenuEntry(
                id: "pin", title: room.pinned == true ? String(localized: "Unpin") : String(localized: "Pin"),
                icon: room.pinned == true ? .pinOff : .pin,
                kind: .action { Task { await session.setPinned(room, pinned: room.pinned != true) } }
            ))
        }
        if access.editable {
            out.append(DesktopMenuEntry(id: "rename", title: String(localized: "Rename group chat"), icon: .pencil, kind: .action {
                actions.startRename(room)
            }))
        }
        let layout = prefs.layout(session)
        if layout.personal, room.dm != true, room.peopleDm != true {
            let key = PersonalSections.itemKey(group: room.id)
            let current = (prefs.personal ?? .empty).section(of: key)
            var children = layout.sectionNames.filter { $0 != current }.map { name in
                DesktopMenuEntry(id: "move.\(name)", title: name, kind: .action {
                    model.sectionActions.error = prefs.assignPersonal(session, key: key, to: name)
                })
            }
            if !children.isEmpty, current != nil { children.append(.divider("move")) }
            if current != nil {
                children.append(DesktopMenuEntry(id: "move.general", title: String(localized: "Move to Unassigned"), icon: .folderInput, kind: .action {
                    model.sectionActions.error = prefs.assignPersonal(session, key: key, to: "")
                }))
            }
            out.append(DesktopMenuEntry(id: "move", title: String(localized: "Move to"), icon: .folderPlus, kind: .submenu(children)))
        } else if !layout.personal, access.canMoveSection {
            let current = room.section?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            var children = RoomSections.names(session.state).filter { $0 != current }.map { name in
                DesktopMenuEntry(id: "move.\(name)", title: name, kind: .action { actions.move(room, to: name, session) })
            }
            if !children.isEmpty { children.append(.divider("move")) }
            children.append(DesktopMenuEntry(id: "move.new", title: String(localized: "New section"), icon: .folderPlus, kind: .action {
                actions.sectionDraft = ""
                actions.newSectionFor = room
            }))
            if !current.isEmpty {
                children.append(DesktopMenuEntry(id: "move.none", title: String(localized: "Remove from section"), danger: true, kind: .action {
                    actions.move(room, to: "", session)
                }))
            }
            out.append(DesktopMenuEntry(id: "move", title: String(localized: "Move to"), icon: .folderPlus, kind: .submenu(children)))
        }
        out.append(DesktopMenuEntry(id: "copy-id", title: String(localized: "Copy conversation ID"), icon: .clipboardCopy, kind: .action {
            actions.copyConversationId(room)
        }))
        if room.peopleDm == true {
            // #219: a conversation with a person closes, never hides
            out.append(DesktopMenuEntry(id: "close", title: String(localized: "Close"), icon: .x, kind: .action {
                prefs.hide(session, room: room)
            }))
        } else {
            out.append(DesktopMenuEntry(id: "hide", title: String(localized: "Hide from sidebar"), icon: .eyeOff, kind: .action {
                prefs.hide(session, room: room)
            }))
        }
        if access.canDelete {
            out.append(.divider("delete"))
            out.append(DesktopMenuEntry(id: "delete", title: String(localized: "Delete group chat"), icon: .trash, danger: true, kind: .action {
                actions.deleting = room
            }))
        }
        return out
    }

    // MARK: Section header (TeamMenuItems, OrgSectionMenu)

    func section(_ id: String) -> [DesktopMenuEntry] {
        let layout = prefs.layout(session)
        let actions = model.sectionActions
        let name = SidebarSectionID.userName(id)
        var out: [DesktopMenuEntry] = []
        // Move up and Move down: a person's own sections (the org menu) and,
        // since the Mac's TeamMenuItems takes them (SidebarOverlays.tsx,
        // `teamMove`), a team's too. The order is the sidebar's saved one.
        var moves: [DesktopMenuEntry] = []
        if let name, layout.canMove(name, by: -1) {
            moves.append(DesktopMenuEntry(id: "up", title: String(localized: "Move up"), icon: .arrowUp, kind: .action {
                prefs.moveSection(session, name, by: -1)
            }))
        }
        if let name, layout.canMove(name, by: 1) {
            moves.append(DesktopMenuEntry(id: "down", title: String(localized: "Move down"), icon: .arrowDown, kind: .action {
                prefs.moveSection(session, name, by: 1)
            }))
        }
        if layout.personal {
            out.append(DesktopMenuEntry(id: "new", title: String(localized: "New section…"), icon: .plus, kind: .action { actions.startNew() }))
            if let name {
                out.append(DesktopMenuEntry(id: "rename", title: String(localized: "Rename…"), icon: .pencil, kind: .action {
                    actions.startRename(name, personal: true)
                }))
            }
        } else if let name, gate.allows(.sectionManagement) {
            out.append(DesktopMenuEntry(id: "add-bots", title: String(localized: "Add bots"), icon: .users, kind: .action {
                actions.startEditingBots(name)
            }))
            // TeamMenuItems: Add bots, Move up, Move down, then Rename.
            // "Set for all bots in this team…" waits for its dialog (L10).
            out += moves
            out.append(DesktopMenuEntry(id: "rename", title: String(localized: "Rename team"), icon: .pencil, kind: .action {
                actions.startRename(name, personal: false)
            }))
            out.append(DesktopMenuEntry(id: "share", title: String(localized: "Share team…"), icon: .share, kind: .action {
                model.sharingTeam = name
            }))
        }
        let delete: DesktopMenuEntry?
        if let name, layout.personal {
            delete = DesktopMenuEntry(id: "delete", title: String(localized: "Delete section"), icon: .trash, danger: true, kind: .action {
                actions.startDelete(.personal(name))
            })
        } else if let name, gate.allows(.sectionManagement) {
            delete = DesktopMenuEntry(id: "delete", title: String(localized: "Delete team"), icon: .trash, danger: true, kind: .action {
                actions.startDelete(.server(name))
            })
        } else {
            delete = nil
        }
        if let delete { out.append(delete) }
        // a person's own sections keep their moves under a line (the org menu)
        if layout.personal, !moves.isEmpty {
            if !out.isEmpty { out.append(.divider("moves")) }
            out += moves
        }
        return out
    }

    // MARK: Account (SidebarProfileMenu)

    /// The Mac references are captured on the person's own computer (no
    /// organization server), so their account menu has no Sign out. The
    /// parity launch reaches the fixture through the server door only because
    /// no Mac sits beside the simulator: it draws the menu in the reference's
    /// state. DEBUG only; a real pairing is never read this way.
    static var referenceIsLocalOwner: Bool {
        #if DEBUG
        return ParityLaunch.current?.iPadScreen != nil
        #else
        return false
        #endif
    }

    /// SidebarProfileMenu.tsx `accountMenuItems` (D-20261207-013), in the
    /// Mac's order with a hairline before each later group that has rows:
    ///   Usage ›  (the percent at the right)
    ///   My profile, My apps          (Get Sagax on mobile stays out, as on the
    ///                                 Mac, until a store link exists)
    ///   Settings, Help ›
    ///   Archived bots ›
    ///   Switch account ›, Sign out
    /// The Mac's update rows are the Mac app's (the iPad updates through the
    /// App Store). The Inbox row PR #7057 adds on the Mac is pending until
    /// that PR is on main. [M-20261209-044]
    func profile() -> [DesktopMenuEntry] {
        var groups: [[DesktopMenuEntry]] = []
        // group 1: Usage
        if DesktopSettingsSection.available(for: gate).contains(.usage) {
            let figure = model.accountUsageWindow.map { DesktopUsageCopy.windowFigure($0) }
                ?? model.accountUsagePercent.map { "\($0)%" }
            groups.append([DesktopMenuEntry(id: "usage", title: String(localized: "Usage"), icon: .gauge,
                                            value: figure,
                                            kind: .submenu([
                DesktopMenuEntry(id: "view-usage", title: String(localized: "View usage"), kind: .action {
                    model.settingsSection = .usage
                    model.modal = .settings
                }),
            ]))])
        }
        // group 2: My profile (it keeps the tour's anchor that Routines had), My apps
        var mine = [DesktopMenuEntry(id: "my-profile", title: String(localized: "My profile"), icon: .user, tourAnchor: "nav-automations", kind: .action {
            model.show(.profile)
        })]
        if session.connection != nil {
            mine.append(DesktopMenuEntry(id: "pages", title: String(localized: "My apps"), icon: .appWindow, kind: .action {
                model.modal = .myApps
            }))
        }
        groups.append(mine)
        var settings = [
            DesktopMenuEntry(id: "settings", title: String(localized: "Settings"), icon: .settings, kind: .action {
                model.modal = .settings
            }),
            DesktopMenuEntry(id: "help", title: String(localized: "Help"), icon: .bookOpen, kind: .submenu([
                DesktopMenuEntry(id: "shortcuts", title: String(localized: "Keyboard shortcuts"), icon: .keyboard, shortcut: "⌘ /", kind: .action {
                    model.modal = .shortcuts
                }),
                DesktopMenuEntry(id: "releaseNotes", title: String(localized: "Release notes"), icon: .fileText, kind: .action {
                    model.modal = .releaseNotes
                }),
                DesktopMenuEntry(id: "about", title: String(localized: "About"), icon: .info, kind: .action {
                    model.modal = .about
                }),
            ])),
        ]
        // Browse Bots (Templates, Experimental features): an iPad-only row the
        // Mac moved to Connect apps (IPAD ONLY SH-111, kept until L10)
        if templates, gate.allows(.browseBots) {
            settings.append(DesktopMenuEntry(id: "templates", title: String(localized: "Browse Bots"), icon: .library, kind: .action {
                model.modal = .templates
            }))
        }
        groups.append(settings)
        // group 4: Archived bots (an admin restores every archived bot, a member their own, 2026-10-26)
        let archived = DesktopBotArchive.archived(session.state.bots).filter { gate.allows(.botOwnerExtras, bot: $0) }
        if !archived.isEmpty {
            let children = archived.map { bot in
                DesktopMenuEntry(id: "restore.\(bot.id)", title: String(localized: "Restore \(bot.name)"), kind: .action {
                    Task { await DesktopBotArchiving.set(bot, archived: false, session: session, model: model) }
                })
            }
            groups.append([DesktopMenuEntry(id: "archived", title: String(localized: "Archived bots"), icon: .archive, kind: .submenu(children))])
        }
        // group 5: Switch account ›, Sign out (the Mac's foot)
        var foot: [DesktopMenuEntry] = []
        if session.connections.count > 1 {
            let targets = session.connections.map { connection in
                DesktopMenuEntry(id: "switch.\(connection.id)", title: connection.name, checked: connection.id == session.connection?.id, kind: .action {
                    if connection.id != session.connection?.id { session.switchComputer(to: connection.id) }
                })
            }
            foot.append(DesktopMenuEntry(id: "switch-account", title: String(localized: "Switch account"), icon: .arrowLeftRight, kind: .submenu(targets)))
        }
        // Sign out: an organization server only, as on the Mac (`signOut:
        // lockedServer`). The row has its own catalog key: the phone's
        // "Sign out" (My engines, Your connections) keeps its own French
        // [D-20261209-054].
        if gate.scope != .sidecar, !Self.referenceIsLocalOwner {
            foot.append(DesktopMenuEntry(id: "sign-out", title: String(localized: "settings.serverMode.signOut"), icon: .logOut, kind: .action {
                session.signOut()
            }))
        }
        if !foot.isEmpty { groups.append(foot) }
        // a hairline opens each later group that has rows
        var out: [DesktopMenuEntry] = []
        for (index, group) in groups.enumerated() where !group.isEmpty {
            if !out.isEmpty { out.append(.divider("group\(index)")) }
            out.append(contentsOf: group)
        }
        return out
    }

    // MARK: New (⌘N)

    /// New: create a bot or a group chat, or open one of the first nine
    /// bots (⌘1 to ⌘9), as the desktop's compose-to picker lists them.
    func new() -> [DesktopMenuEntry] {
        var out: [DesktopMenuEntry] = []
        if gate.allows(.createBot) {
            // Lot 7: Create New Bot (quick create) first.
            out.append(DesktopMenuEntry(id: "new-bot", title: String(localized: "Create new Bot"), icon: .plus, kind: .action {
                model.modal = .newBot
            }))
        }
        out.append(DesktopMenuEntry(id: "new-group", title: String(localized: "Create group chat"), icon: .users, kind: .action {
            model.modal = .newGroup
        }))
        let bots = session.state.bots.filter { $0.hidden != true }.prefix(9)
        if !bots.isEmpty { out.append(.divider("bots")) }
        for (index, bot) in bots.enumerated() {
            out.append(DesktopMenuEntry(id: "bot.\(bot.id)", title: bot.name, shortcut: "⌘\(index + 1)", kind: .action {
                model.jump(to: index, in: session)
            }))
        }
        return out
    }
}

// Take the pairing and feature snapshot when the menu opens.
extension DesktopSidebarMenus {
    init(session: Session, model: DesktopShellModel, prefs: SidebarPrefsModel) {
        self.init(session: session, model: model, prefs: prefs, gate: session.surfaceGate,
                  templates: DesktopSidebarFlags.shared.features?.templates == true)
    }
}
