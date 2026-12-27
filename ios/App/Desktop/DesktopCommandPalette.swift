// iPad lot 3 (2026-11-03) + #5986: the desktop's command palette (⌘K, the
// round Search button), CommandPalette.tsx drawn in the shell instead of
// the phone's search sheet: a large rounded card 14 % from the top on a
// 50 % dim, big search field (no esc chip, no keyboard footer), sentence-
// case section labels, bot/room avatars, action rows with an icon chip and
// a second grey line. The order and the ranking are CompanionCore's
// DesktopPalette.
import SwiftUI
import UIKit
import CompanionCore

/// What a palette row does.
enum DesktopPaletteAction: Sendable {
    case chat(Chat)
    case message(SearchHit)
    case file(SearchHit), routine(Routine)
    case newConversation, newBot, routines, teamMap, capabilities, shortcuts, releaseNotes, about
    case settings(DesktopSettingsSection?)
    case botSettings(Bot)
}

struct DesktopCommandPalette: View {
    @Environment(\.desktopTheme) private var theme
    @ObservedObject private var keyboard = DesktopKeyboard.shared
    @EnvironmentObject private var session: Session
    @EnvironmentObject private var model: DesktopShellModel
    @State private var query = DesktopCommandPalette.parityQuery
    @State private var hits: [SearchHit] = []
    @State private var routines: [Routine] = []
    @State private var selectedRoutine: Routine?
    @Environment(\.dynamicTypeSize) private var typeSize
    private var expanded: Bool { Theme.isGrok && typeSize.isAccessibilitySize }
    @State private var searching = false
    @State private var cursor = 0
    /// The reference layout's pills: one kind of result, or all of them.
    @State private var only: DesktopPaletteGroup?
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    @FocusState private var focused: Bool
    @AppStorage("sagax.palette.recent.v1") private var recentsRaw = ""
    let close: () -> Void

    private typealias Item = DesktopPaletteItem<DesktopPaletteAction>

    var body: some View {
        let all = DesktopPalette.sections(items: items, query: query, recents: recents, messages: messageItems)
        let sections = shownSections(all + librarySections)
        let entries = sections.flatMap(\.items)
        GeometryReader { geometry in
            ZStack(alignment: .top) {
                Color.black.opacity(0.5)
                    .contentShape(Rectangle())
                    .onTapGesture(perform: close)
                    .accessibilityHidden(true)
                VStack(spacing: 0) {
                    field
                    if showsPills { groupPills(all.map(\.group) + [.files, .routines]) }
                    Rectangle().fill(theme.hairline.opacity(0.4)).frame(height: 1)
                    ScrollViewReader { reader in
                        ScrollView {
                            LazyVStack(alignment: .leading, spacing: 0) {
                                if entries.isEmpty { empty }
                                ForEach(Array(sections.enumerated()), id: \.element.group) { offset, section in
                                    heading(section.group, first: offset == 0)
                                    ForEach(section.items) { item in
                                        let position = entries.firstIndex { $0.id == item.id && $0.group == item.group } ?? 0
                                        row(item, selected: position == min(cursor, max(entries.count - 1, 0)), recent: section.group == .recent)
                                            .id("\(item.group.rawValue):\(item.id)")
                                    }
                                }
                                if !query.isEmpty, searching, !entries.isEmpty {
                                    DesktopText(Text("Searching messages…"), size: 12, line: 16, color: \.inkSecondary)
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 8)
                                }
                            }
                            .padding(8)
                            .padding(.bottom, 4)
                        }
                        .onValueChange(of: cursor) { value in
                            guard entries.indices.contains(value) else { return }
                            reader.scrollTo("\(entries[value].group.rawValue):\(entries[value].id)")
                        }
                    }
                }
                .frame(width: min(640, geometry.size.width - 48))
                .frame(maxHeight: min(560, geometry.size.height * 0.78))
                .fixedSize(horizontal: false, vertical: true)
                .background(theme.card, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(theme.hairline.opacity(0.5), lineWidth: 1))
                .floatingShadow(corner: 16, 0.6, radius: 25, y: 25)
                .padding(.top, geometry.size.height * 0.14)
                // keyboard: arrows move, return opens, ⌘K and esc close
                .background {
                    Group {
                        Button("") { cursor = min(cursor + 1, max(entries.count - 1, 0)) }.keyboardShortcut(.downArrow, modifiers: [])
                        Button("") { cursor = max(cursor - 1, 0) }.keyboardShortcut(.upArrow, modifiers: [])
                        Button("") { if entries.indices.contains(cursor) { activate(entries[cursor]) } }.keyboardShortcut(.return, modifiers: [])
                        Button("", action: close).keyboardShortcut("k", modifiers: .command)
                        Button("", action: close).keyboardShortcut(.escape, modifiers: [])
                    }
                    .opacity(0)
                    .accessibilityHidden(true)
                }
            }
        }
        .ignoresSafeArea()
        .task(id: showsPills) {
            if showsPills { routines = await session.loadRoutines().routines }
        }
        .themedSheet(item: $selectedRoutine) { routine in
            NavigationStack {
                RoutineDetailView(routine: routine) { routines = await session.loadRoutines().routines }
            }
        }
        .task(id: query) { await search() }
        .onValueChange(of: query) { _ in cursor = 0 }
        .onAppear { focused = !DesktopCommandPalette.parityNoKeyboard }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .accessibilityIdentifier("desktop-palette")
    }

    // MARK: Pieces

    private var showsPills: Bool { Theme.isGrok && prefs.uiLayout.grokShows("searchFilters") }

    private var librarySections: [(group: DesktopPaletteGroup, items: [Item])] {
        guard showsPills else { return [] }
        let scopes: Set<SearchScope>
        switch only {
        case .files: scopes = [.files]
        case .routines: scopes = [.routines]
        case nil where !SearchCatalog.normalized(query).isEmpty: scopes = [.files, .routines]
        default: return []
        }
        let rows = SearchCatalog.library(query: query, scopes: scopes, bots: session.state.bots,
            rooms: session.state.rooms, routines: routines, transcript: { session.visibleTranscript(forThread: $0) },
            schedule: { RoutineWording.compact($0) })
        let items: [Item] = rows.compactMap { row in
            switch row {
            case let .file(hit, _):
                return Item(id: row.id, group: .files, label: hit.snippet, detail: hit.name, action: .file(hit))
            case let .routine(routine, detail):
                return Item(id: row.id, group: .routines, label: routine.name, detail: detail, action: .routine(routine))
            default: return nil
            }
        }
        return DesktopPalette.sections(items: items, query: "", recents: [])
    }

    /// Files and routines stay selected even when there is no match.
    private func shownSections(_ all: [(group: DesktopPaletteGroup, items: [Item])]) -> [(group: DesktopPaletteGroup, items: [Item])] {
        guard showsPills, let only else { return all }
        if only != .files && only != .routines && !all.contains(where: { $0.group == only }) { return all }
        return all.filter { $0.group == only }
    }

    private func groupPills(_ groups: [DesktopPaletteGroup]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                groupPill(String(localized: "All"), on: only.map { !groups.contains($0) } ?? true, id: "all") { only = nil }
                ForEach(groups, id: \.self) { group in
                    groupPill(Self.label(group), on: only == group, id: group.rawValue) { only = group }
                }
            }
            .padding(.horizontal, 20)
        }
        .padding(.bottom, 12)
    }

    private func groupPill(_ title: String, on: Bool, id: String, choose: @escaping () -> Void) -> some View {
        Button {
            cursor = 0
            choose()
        } label: {
            Text(verbatim: title)
                .font(theme.font(12.5, .medium))
                .foregroundStyle(on ? theme.app : theme.ink)
                .padding(.horizontal, 12)
                .frame(minHeight: 30)
                .background(on ? theme.ink : theme.raised, in: Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .hoverEffect(.highlight)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("desktop-palette-filter.\(id)")
    }

    private var field: some View {
        HStack(spacing: 12) {
            DesktopIconView(icon: .search, size: 20)
                .foregroundStyle(theme.inkSecondary)
            TextField(text: $query, prompt: Text("Search Bots, chats, settings…").foregroundColor(theme.inkSecondary)) {
                Text("Command palette")
            }
            .font(theme.font(16))
            // `text-[16px] leading-6`: the field's line is 24, its row 56
            .frame(height: 24)
            .foregroundStyle(theme.ink)
            .tint(theme.focus)
            .focused($focused)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.go)
            .onSubmit {
                let entries = shownSections(DesktopPalette.sections(items: items, query: query, recents: recents, messages: messageItems)).flatMap(\.items)
                if entries.indices.contains(cursor) { activate(entries[cursor]) }
            }
            .accessibilityIdentifier("desktop-palette-field")
            // Visible close on iPad (no keyboard footer): the esc chip with a
            // keyboard, an x without one.
            Button(action: close) {
                if keyboard.present {
                    Text(verbatim: "esc")
                        .font(theme.font(11))
                        .foregroundStyle(theme.inkSecondary)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(theme.hairline.opacity(0.4), lineWidth: 1))
                } else {
                    DesktopIconView(icon: .x, size: 16)
                        .foregroundStyle(theme.inkSecondary)
                        .frame(width: 24, height: 24)
                        .contentShape(Rectangle())
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text("Close"))
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 16)
    }

    @ViewBuilder
    private var empty: some View {
        VStack(spacing: 6) {
            if searching {
                DesktopText(Text("Searching messages…"), size: 13, line: 18, color: \.inkSecondary)
            } else {
                DesktopIconView(icon: .search, size: 20).foregroundStyle(theme.inkSecondary)
                DesktopText(query.isEmpty ? Text("Nothing to show yet") : Text("Nothing matches “\(query)”"), size: 13, line: 18)
                if !query.isEmpty {
                    DesktopText(Text("Try a bot name, a conversation or a command such as Settings."), size: 12, line: 16, color: \.inkSecondary)
                }
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 32)
    }

    private func heading(_ group: DesktopPaletteGroup, first: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if !first { Rectangle().fill(theme.hairline.opacity(0.3)).frame(height: 1).padding(.top, 4) }
            // sentence-case (#5986); no uppercase tracking
            DesktopText(Text(verbatim: Self.label(group)), size: 12, weight: .medium, line: 18, color: \.inkSecondary) // 12/18: the heading is 28 high
                .padding(.horizontal, 12)
                .padding(.top, first ? 6 : 10)
                .padding(.bottom, 4)
        }
        .accessibilityAddTraits(.isHeader)
    }

    private func iconChip(_ icon: DesktopIcon) -> some View {
        DesktopPaletteIconChip(icon: icon, size: 28)
    }

    @ViewBuilder
    private func leading(_ item: Item) -> some View {
        // Recent rows keep the bot's or conversation's own avatar.
        if case let .chat(.bot(bot)) = item.action {
            BotMascotView(bot: bot, size: 28, state: .happy, animated: false)
                .frame(width: 28, height: 28)
                .accessibilityHidden(true)
        } else if case let .chat(.room(room)) = item.action {
            DesktopPaletteRoomAvatar(room: room, size: 28)
        } else {
            iconChip(Self.icon(item))
        }
    }

    private func row(_ item: Item, selected: Bool, recent: Bool) -> some View {
        Button { activate(item) } label: {
            Group {
                if case let .message(hit) = item.action {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 8) {
                            iconChip(.messageSquare)
                            Text(verbatim: hit.title).font(theme.font(13, .medium)).foregroundStyle(theme.ink)
                            if let task = hit.task { Text(verbatim: "· \(task)").font(theme.font(13)).foregroundStyle(theme.inkSecondary) }
                            if Theme.isGrok {
                                Spacer(minLength: 8)
                                Text(verbatim: RelativeStamp.list(hit.at)).font(theme.font(12)).foregroundStyle(theme.inkSecondary).fixedSize()
                            }
                        }
                        .lineLimit(expanded ? nil : 1)
                        .frame(minHeight: 28)
                        snippet(hit)
                            .padding(.leading, 40) // `pl-10` (CommandPalette, 2026-12-13)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    HStack(spacing: 12) {
                        leading(item)
                        let title = recent ? "\(Self.label(item.group)): \(item.label)" : item.label
                        let stackDetail = !recent ? item.detail : nil
                        if let stackDetail {
                            VStack(alignment: .leading, spacing: 0) {
                                Text(verbatim: title)
                                    .font(theme.font(14)).foregroundStyle(theme.ink).lineLimit(expanded ? nil : 1)
                                Text(verbatim: stackDetail)
                                    .font(theme.font(12)).foregroundStyle(theme.inkSecondary).lineLimit(expanded ? nil : 1)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        } else {
                            Text(verbatim: title)
                                .font(theme.font(14)).foregroundStyle(theme.ink).lineLimit(expanded ? nil : 1)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .frame(minHeight: 21)
                        }
                        if !item.shortcut.isEmpty, keyboard.present {
                            HStack(spacing: 4) { ForEach(item.shortcut, id: \.self) { keycap($0) } }
                                .padding(.leading, 12)
                        }
                    }
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            // raised-hover contrasts with card on every skin (#5986)
            .background(
                selected ? theme.raisedHover : .clear,
                in: RoundedRectangle(cornerRadius: 12, style: .continuous)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .hoverEffect(.highlight)
        .accessibilityIdentifier("desktop-palette.\(item.id)")
    }

    private func snippet(_ hit: SearchHit) -> some View {
        let text = hit.plainSnippet
        let range = SearchCatalog.highlightRange(in: hit, shown: text, query: query) ?? text.startIndex..<text.startIndex
        var attributed = AttributedString(String(text[..<range.lowerBound]))
        var match = AttributedString(String(text[range]))
        match.backgroundColor = theme.accent.opacity(0.25)
        match.foregroundColor = theme.ink
        attributed.append(match)
        attributed.append(AttributedString(String(text[range.upperBound...])))
        // 12.5/18.75 measured on the face that is drawn: the system face's
        // line height made each line 1.5 pt taller than the Mac's
        return DesktopText(Text(attributed), size: 12.5, line: 18.75, color: \.inkSecondary)
            .lineLimit(expanded ? nil : 2)
    }

    private func keycap(_ key: String) -> some View {
        Text(verbatim: key)
            .font(theme.font(11))
            .foregroundStyle(theme.inkSecondary)
            .padding(.horizontal, 6)
            .frame(minWidth: 20, minHeight: 18)
            .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(theme.hairline.opacity(0.4), lineWidth: 1))
    }

    // MARK: Data

    private var recents: [String] { recentsRaw.split(separator: "\n").map(String.init) }

    private var items: [Item] {
        var out: [Item] = []
        let conversations = Self.label(.conversations)
        let hintSidebar = String(localized: "Sidebar")
        let hintHelp = String(localized: "Help")
        let hintSettings = String(localized: "Settings")
        // Must match palette.hint.currentBot / palette.hint.connectApps (en + fr).
        let hintCurrentBot = String(localized: "Current Bot")
        let hintConnect = String(localized: "Search across plugins and skills")
        for room in session.state.rooms {
            out.append(Item(id: "room:\(room.id)", group: .conversations, label: PeopleDirectory.shared.name(.room(room), session: session),
                            words: [conversations], action: .chat(.room(room))))
        }
        let botsWord = Self.label(.bots)
        for (index, bot) in session.state.bots.filter({ $0.hidden != true }).enumerated() {
            out.append(Item(id: "bot:\(bot.id)", group: .bots, label: bot.name, detail: bot.title.isEmpty ? nil : bot.title,
                            words: [botsWord] + (bot.title.isEmpty ? [] : [bot.title]),
                            shortcut: index < 9 ? ["⌘", "\(index + 1)"] : [], action: .chat(.bot(bot))))
        }
        let gate = session.surfaceGate
        let nav = Self.label(.navigation)
        out.append(Item(id: "cmd:newConversation", group: .navigation, label: String(localized: "New conversation"), detail: hintSidebar, words: [nav],
                        shortcut: ["⌘", "N"], action: .newConversation))
        if gate.allows(.createBot) {
            out.append(Item(id: "cmd:newBot", group: .navigation, label: String(localized: "New bot"), detail: hintSidebar, words: [nav], action: .newBot))
        }
        // Routines and Team map, once a server is paired, as the desktop's palette lists them
        if session.connection != nil {
            out.append(Item(id: "cmd:routines", group: .navigation, label: String(localized: "Routines"), detail: hintSidebar, words: [nav, "automations"], action: .routines))
            if gate.allows(.teamMap) {
                out.append(Item(id: "cmd:teamMap", group: .navigation, label: String(localized: "Team map"), detail: hintSidebar, words: [nav], action: .teamMap))
            }
        }
        out.append(Item(id: "cmd:connectApps", group: .navigation, label: String(localized: "Connections"), detail: hintConnect, words: [nav, "plugins", "apps"], action: .capabilities))
        let settingsWord = Self.label(.settings)
        out.append(Item(id: "cmd:settings", group: .settings, label: String(localized: "Open settings"), detail: hintSettings, words: [settingsWord],
                        shortcut: ["⌘", ","], action: .settings(nil)))
        // #2080 (L0): App (about) is a rail page; the centred About window
        // stays a separate palette entry under Help-adjacent Settings.
        for section in DesktopSettingsSection.available(for: gate) {
            out.append(Item(id: "settings:\(section.rawValue)", group: .settings, label: section.labelString, detail: hintSettings,
                            words: [settingsWord] + section.keywords, action: .settings(section)))
        }
        out.append(Item(id: "settings:about-window", group: .settings, label: String(localized: "About"), detail: hintSettings, words: [settingsWord, "version"], action: .about))
        if case let .bot(bot)? = model.selected {
            out.append(Item(id: "cmd:botSettings", group: .settings, label: String(localized: "\(bot.name) settings"), detail: hintCurrentBot, words: [settingsWord],
                            action: .botSettings(bot)))
        }
        let help = Self.label(.help)
        out.append(Item(id: "help:shortcuts", group: .help, label: String(localized: "Keyboard shortcuts"), detail: hintHelp, words: [help, "keyboard", "clavier"],
                        shortcut: ["⌘", "/"], action: .shortcuts))
        out.append(Item(id: "help:releaseNotes", group: .help, label: String(localized: "Release notes"), detail: hintHelp, words: [help], action: .releaseNotes))
        return out
    }

    private var messageItems: [Item] {
        hits.map { Item(id: "msg:\($0.threadId):\($0.messageId)", group: .messages, label: $0.name, detail: $0.task, action: .message($0)) }
    }

    private func search() async {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        hits = []
        guard !q.isEmpty else { searching = false; return }
        searching = true
        try? await Task.sleep(nanoseconds: 150_000_000)
        guard !Task.isCancelled else { return }
        let found = await session.searchMessages(q) ?? []
        guard !Task.isCancelled else { return }
        hits = Array(found.prefix(12))
        searching = false
    }

    private func activate(_ item: Item) {
        if case let .routine(routine) = item.action {
            focused = false
            selectedRoutine = routine
            return
        }
        recentsRaw = DesktopPalette.remember(item.id, in: recents).joined(separator: "\n")
        close()
        switch item.action {
        case let .chat(chat): model.open(session.returning(to: chat))
        case .routine: break
        case let .file(hit), let .message(hit):
            Task { if let chat = await session.open(hit) { model.open(chat) } }
        case .newConversation: model.menu = DesktopMenuRequest(kind: .new, anchor: .zero)
        case .newBot: model.modal = .newBot
        case .routines: model.show(.automations)
        case .teamMap: model.show(.teamMap)
        case .capabilities: model.modal = .plugins
        case let .settings(section):
            if let section { model.settingsSection = section }
            model.modal = .settings
        case .about: model.modal = .about
        case let .botSettings(bot):
            model.open(.bot(bot))
            model.showPanel(.activity)
        case .shortcuts: model.modal = .shortcuts
        case .releaseNotes: model.modal = .releaseNotes
        }
    }

    // MARK: Words

    static func label(_ group: DesktopPaletteGroup) -> String {
        switch group {
        case .files: String(localized: "Files")
        case .routines: String(localized: "Routines")
        case .recent: String(localized: "Recent")
        case .conversations: String(localized: "Conversations")
        case .bots: String(localized: "Bots")
        case .messages: String(localized: "Messages")
        case .navigation: String(localized: "Navigation")
        case .settings: String(localized: "Settings")
        case .help: String(localized: "Help")
        }
    }

    private static func icon(_ item: Item) -> DesktopIcon {
        switch item.action {
        case .chat(.room): .users
        case .chat(.bot): .bot
        case .file: .fileText
        case .routine: .calendarDays
        case .message: .messageSquare
        case .newConversation: .squarePen
        case .newBot: .plus
        case .routines: .calendarDays
        case .teamMap: .network
        case .capabilities: .appsGrid
        case .settings, .botSettings: .settings
        case .about: .info
        case .shortcuts: .keyboard
        case .releaseNotes: .fileText
        }
    }

    #if DEBUG
    static var parityQuery: String { ParityLaunch.current?.iPadScreen == .searchPaletteQuery ? "sauvegarde" : "" }
    /// The parity captures draw the palette without raising the keyboard.
    static var parityNoKeyboard: Bool { ParityLaunch.current?.iPadScreen != nil }
    #else
    static let parityQuery = ""
    static let parityNoKeyboard = false
    #endif
}
