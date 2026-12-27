// The native home search keeps its full-height sheet, focused field and
// scope filter. Its field, section headings and result rows follow the quick
// search palette. The home's "+" uses the same sheet in New chat mode.
import SwiftUI
import UIKit
import CompanionCore

/// Where a result leads: `chat` restores the thread the person last had
/// open (as the home's rows do); `exact` is already on the thread to show
/// (a thread, a message, a direct conversation).
enum SearchDestination {
    case chat(Chat)
    case exact(Chat)
}

/// The phone layouts scale around a 402 pt sheet.
struct SearchSheetMetrics {
    static let referenceWidth: CGFloat = 402
    /// Clamped so an iPad's large sheet does not blow the rows up past
    /// what a hand reads comfortably (deliberate: the reference is a
    /// phone; 1.25 keeps an 80 pt row at 100 pt at most).
    let scale: CGFloat
    let quickSearch: Bool

    init(width: CGFloat, mode: SearchSheetMode) {
        quickSearch = mode == .search
        scale = width > 0 ? min(max(width / Self.referenceWidth, 0.85), 1.25) : 1
    }

    func pt(_ value: CGFloat) -> CGFloat { (value * scale).rounded(toPlaces: 2) }

    var edge: CGFloat { pt(Theme.Metric.screenEdge) }
    var control: CGFloat {
        let size = pt(Theme.Metric.glassLarge)
        return quickSearch ? max(Theme.Metric.glassLarge, size) : size
    }
    /// The reference layout's results stand as its home rows do.
    private var tall: Bool { quickSearch && Theme.isGrok }
    var fieldHeight: CGFloat { quickSearch && !Theme.isGrok ? max(control, pt(52)) : control }
    var headerGap: CGFloat { pt(7.7) }
    /// The header's top inside the sheet (y 80 on screen).
    var headerTop: CGFloat { pt(80 - SearchSheet.top) }
    /// Space between the header and the first results.
    var listTop: CGFloat { pt(quickSearch ? 8 : 155.67 - 124) }
    var listEdge: CGFloat { quickSearch ? pt(8) : 0 }
    var rowHeight: CGFloat { tall ? pt(74) : quickSearch ? max(44, pt(56)) : pt(HomeMetrics.rowHeight) }
    var rowRadius: CGFloat { min(Theme.Metric.cardRadius, 12) }
    var slot: CGFloat { tall ? pt(46) : quickSearch ? 28 : pt(HomeMetrics.rowMascot) }
    /// New chat draws the mascots as the home roster does.
    var drawn: CGFloat { quickSearch ? slot : pt(HomeMetrics.rowMascotDrawn) }
    var rowLeading: CGFloat { pt(quickSearch ? 12 : HomeMetrics.rowLeading) }
    var textGap: CGFloat { pt(tall ? 16 : quickSearch ? 12 : HomeMetrics.textColumn - HomeMetrics.rowLeading - HomeMetrics.rowMascot) }
    var rowTrailing: CGFloat { pt(quickSearch ? 12 : HomeMetrics.rowTrailing) }
    var lineGap: CGFloat { pt(quickSearch ? 2 : 5.03) }
    var searchIcon: CGFloat { pt(quickSearch ? 20 : 15.3) }
    var searchIconLeading: CGFloat { pt(quickSearch ? 12 : 15.3) }
    var searchIconGap: CGFloat { pt(quickSearch ? 12 : 8.3) }
}

private extension CGFloat {
    func rounded(toPlaces places: Int) -> CGFloat {
        let factor = pow(10, CGFloat(places))
        return (self * factor).rounded() / factor
    }
}

extension SearchScope {
    /// The result type read by VoiceOver and shown in New chat.
    var typeLabel: String {
        switch self {
        case .bots: String(localized: "Bot")
        case .groups: String(localized: "Group Chat")
        case .people: String(localized: "Member")
        case .threads: String(localized: "Thread")
        case .messages: String(localized: "Message")
        case .files: String(localized: "Files")
        case .routines: String(localized: "Routines")
        }
    }
}

struct SearchSheet: View {
    @Environment(\.themePalette) var themePalette
    var mode: SearchSheetMode = .search
    /// Inside a system sheet (the iPad's): no dim of its own, no top inset.
    var embedded = false
    /// What the field holds when the sheet opens (a parity capture).
    var initialQuery = ""
    let close: () -> Void
    let open: (SearchDestination) -> Void
    var createBot: (() -> Void)?
    var createGroup: (() -> Void)?

    @EnvironmentObject private var session: Session
    @ObservedObject private var directory = PeopleDirectory.shared
    /// Show threads off: no Threads scope and no thread result.
    @ObservedObject private var sidebarPrefs = SidebarPrefsModel.shared
    @State private var routines: [Routine] = []
    @State private var selectedRoutine: Routine?
    @State private var query = ""
    @State private var scopes: Set<SearchScope>?
    @State private var hits: [SearchHit] = []
    @State private var searching = false
    @State private var failed = false
    @State private var opening: String?
    @State private var keyboardHeight: CGFloat = 0
    /// The open in flight (a member, a thread, a message): cancelled when
    /// the sheet goes, so a late answer never navigates behind it.
    @State private var openTask: Task<Void, Never>?
    @FocusState private var focused: Bool
    @ScaledMetric(relativeTo: .body) private var typeScale: CGFloat = 1
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// The sheet's top on the 874 pt screen and its corner radius.
    static let top: CGFloat = 62
    private static let radius: CGFloat = Theme.continuous(38)

    private var organization: Bool { session.surfaceGate.allows(.people) }
    private var available: [SearchScope] { SearchCatalog.scopes(mode: mode, organization: organization, showThreads: sidebarPrefs.threads.allows(.search), includeLibrary: grok) }
    private var active: Set<SearchScope> { (scopes ?? Set(available)).intersection(available) }
    private var trimmed: String { SearchCatalog.normalized(query) }

    var body: some View {
        GeometryReader { proxy in
            let metrics = SearchSheetMetrics(width: proxy.size.width, mode: mode)
            ZStack(alignment: .top) {
                if !embedded {
                    Theme.dim
                        .ignoresSafeArea()
                        .onTapGesture(perform: dismiss)
                        .accessibilityHidden(true)
                }
                VStack(spacing: 0) {
                    if grok { scopePills(metrics, top: page ? proxy.safeAreaInsets.top : metrics.headerTop) } else { header(metrics) }
                    if metrics.quickSearch, !grok {
                        Divider().overlay(Theme.hairline)
                            .padding(.top, metrics.pt(8))
                            .accessibilityHidden(true)
                    }
                    results(metrics)
                        // the quick search has its own rule under the field
                        .themedEdgeFades(top: metrics.quickSearch && !grok ? 0 : 14, bottom: 0)
                        .safeAreaInset(edge: .bottom, spacing: 0) { if grok { bottomField(metrics) } }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .background(metrics.quickSearch && !grok ? Theme.card : Theme.bg, in: SheetTopShape(radius: embedded || page ? 0 : Self.radius))
                .clipShape(SheetTopShape(radius: embedded || page ? 0 : Self.radius))
                .padding(.top, embedded || page ? 0 : Self.top)
                .ignoresSafeArea(edges: embedded ? [] : [.top, .bottom])
            }
        }
        // The sheet stays put under the keyboard as in the reference; the
        // list gets the keyboard's height at its end so its last rows can
        // still be scrolled above it.
        .ignoresSafeArea(.keyboard)
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)) { note in
            guard let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
            keyboardHeight = max(0, UIScreen.main.bounds.height - frame.minY)
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            keyboardHeight = 0
        }
        .onAppear {
            if query.isEmpty, !initialQuery.isEmpty { query = initialQuery }
            focused = true
        }
        .task {
            // A sheet that slides in can drop the first focus request.
            try? await Task.sleep(nanoseconds: 350_000_000)
            if !focused { focused = true }
        }
        .task(id: SearchTaskKey(query: trimmed, messages: active.contains(.messages))) { await runSearch() }
        .task { await directory.load(session) }
        .task(id: grok) {
            if grok { routines = await session.loadRoutines().routines }
        }
        .themedSheet(item: $selectedRoutine) { routine in
            NavigationStack {
                RoutineDetailView(routine: routine) { routines = await session.loadRoutines().routines }
            }
        }
        .onDisappear { openTask?.cancel() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(mode == .newChat ? "new-chat-sheet" : "search-sheet")
        .accessibilityAction(.escape, dismiss)
    }

    private func dismiss() {
        openTask?.cancel()
        openTask = nil
        focused = false
        close()
    }

    // MARK: The reference layout

    /// The scopes as pills at the top, the field over the keyboard.
    private var grok: Bool { mode == .search && themePalette.id.isGrok }

    /// A page of its own there, up to the status bar: no strip of the home
    /// over it.
    private var page: Bool { grok && !embedded }

    /// The scopes in the person's order, without the ones Customize hides.
    private var pills: [SearchScope] {
        sidebarPrefs.uiLayout.visible(.grokSearch).compactMap(SearchScope.init(rawValue:)).filter(available.contains)
    }

    private func scopePills(_ m: SearchSheetMetrics, top: CGFloat) -> some View {
        // with every filter hidden, "All" alone would choose nothing
        ScrollView(.horizontal, showsIndicators: false) {
            if !pills.isEmpty { HStack(spacing: 8) {
                pill("All", on: active.count == available.count, id: "search-scope.all") { scopes = nil }
                ForEach(pills) { scope in
                    pill(scope.titleResource, on: active == [scope], id: "search-scope.\(scope.id)") { scopes = [scope] }
                }
            }
            .padding(.horizontal, m.edge) }
        }
        .padding(.top, top)
        .padding(.bottom, m.pt(6))
    }

    private func pill(_ title: LocalizedStringResource, on: Bool, id: String, choose: @escaping () -> Void) -> some View {
        Button {
            Haptics.selection()
            withAnimation(.snappy(duration: 0.2)) { choose() }
        } label: {
            Text(title)
                .font(Theme.font(12.5 * typeScale, .medium))
                .fixedSize()
                .foregroundStyle(on ? Theme.bg : Theme.textPrimary)
                .padding(.horizontal, 13)
                .frame(minHeight: 32)
                .background(on ? Theme.textPrimary : Theme.cardRaised, in: Capsule())
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier(id)
    }

    private func bottomField(_ m: SearchSheetMetrics) -> some View {
        HStack(spacing: 10) {
            searchField(m)
                .themeGlass(Capsule(), interactive: false)
                .chatGlassRim(Capsule())
            circleButton(systemImage: "xmark", size: m.control, weight: .regular, label: "Close", id: "search-close", action: dismiss)
                .grokRim(Circle())
        }
        .padding(.horizontal, m.edge)
        .padding(.top, 8)
        .padding(.bottom, max(keyboardHeight, 24) + 10)
        .background(alignment: .bottom) { ScrollEdgeGround(edge: .bottom, solid: max(keyboardHeight, 24) + 30, tail: 40) }
    }

    // MARK: Header

    private func header(_ m: SearchSheetMetrics) -> some View {
        HStack(spacing: m.headerGap) {
            circleButton(systemImage: "xmark", size: m.control, weight: .regular, label: "Close", id: "search-close", action: dismiss)
            searchField(m)
            if available.count > 1 { filterButton(m) }
        }
        .padding(.horizontal, m.edge)
        .padding(.top, m.headerTop)
    }

    @ViewBuilder
    private func searchField(_ m: SearchSheetMetrics) -> some View {
        let placeholderColor = m.quickSearch ? Theme.textSecondary : Theme.placeholder
        let field = HStack(spacing: 0) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: m.searchIcon, weight: .regular))
                .foregroundStyle(placeholderColor)
                .frame(width: m.searchIcon)
                .padding(.leading, m.searchIconLeading)
                .padding(.trailing, m.searchIconGap)
                .accessibilityHidden(true)
            ZStack(alignment: .leading) {
                if query.isEmpty {
                    Text(placeholder)
                        .font(.system(size: (m.quickSearch ? 16 : 14.75) * typeScale))
                        .foregroundStyle(placeholderColor)
                        .lineLimit(1)
                        .padding(.leading, 2)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
                TextField("", text: $query)
                    .font(.system(size: (m.quickSearch ? 16 : 14.75) * typeScale))
                    .foregroundStyle(Theme.textPrimary)
                    .tint(Theme.caret)
                    .withoutKeyboardSuggestions()
                    .submitLabel(.search)
                    .onSubmit { focused = false }
                    .focused($focused)
                    .accessibilityLabel(Text(placeholder))
                    .accessibilityIdentifier("search-field")
            }
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 17))
                        .foregroundStyle(placeholderColor)
                        .frame(width: m.quickSearch ? 44 : 32, height: m.quickSearch ? 44 : 32)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.trailing, 6)
                .accessibilityLabel(Text("Clear"))
                .accessibilityIdentifier("search-clear")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(minHeight: m.fieldHeight)
        if m.quickSearch { field } else { field.themeGlass(Capsule()) }
    }

    private var placeholder: LocalizedStringKey {
        switch mode {
        case .search: "Search"
        case .newChat: organization ? "Search bots and members" : "Search bots"
        }
    }

    private func circleButton(systemImage: String, size: CGFloat, weight: Font.Weight, label: LocalizedStringKey, id: String, action: @escaping () -> Void) -> some View {
        Button {
            Haptics.selection()
            action()
        } label: {
            Image(systemName: systemImage)
                .font(.system(size: 19 * size / Theme.Metric.glassLarge, weight: weight))
                .foregroundStyle(Theme.textPrimary)
                .frame(width: size, height: size)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .themeGlass(Circle())
        .accessibilityLabel(Text(label))
        .accessibilityIdentifier(id)
    }

    private func filterButton(_ m: SearchSheetMetrics) -> some View {
        let narrowed = active.count < available.count
        return Menu {
            ForEach(available) { scope in
                MenuChoice(active.contains(scope), choose: { toggle(scope) }) {
                    Text(scope.titleResource)
                }
            }
            if narrowed {
                Divider()
                Button("Show everything") { scopes = nil }
            }
        } label: {
            Image(systemName: "line.3.horizontal.decrease")
                .font(.system(size: 19 * m.scale, weight: .regular))
                .foregroundStyle(narrowed ? Theme.blue : Theme.textPrimary)
                .frame(width: m.control, height: m.control)
                .contentShape(Circle())
        }
        .themeGlass(Circle())
        .accessibilityLabel(Text("Filter"))
        .accessibilityValue(Text(verbatim: available.filter(active.contains).map { String(localized: $0.titleResource) }.joined(separator: ", ")))
        .accessibilityIdentifier("search-filter")
    }

    private func toggle(_ scope: SearchScope) {
        var next = active
        if next.contains(scope) {
            // never zero: the last one on stays on
            if next.count > 1 { next.remove(scope) }
        } else {
            next.insert(scope)
        }
        scopes = next == Set(available) ? nil : next
    }

    // MARK: Results

    private var entries: [SearchEntry] {
        let state = session.state
        let people = organization ? (directory.directory?.messageable(viewer: session.roomViewer.actorId) ?? []) : []
        let library = grok && (!trimmed.isEmpty || scopes != nil)
            ? SearchCatalog.library(query: trimmed, scopes: active, bots: state.bots, rooms: state.rooms,
                                    routines: routines, transcript: { session.visibleTranscript(forThread: $0) },
                                    schedule: { RoutineWording.compact($0) }) : []
        return SearchCatalog.entries(
            mode: mode,
            query: query,
            scopes: active,
            bots: state.bots,
            rooms: state.rooms,
            people: people,
            hits: hits,
            canCreateBots: session.surfaceGate.allows(.createBot) && createBot != nil,
            recency: { session.visibleTranscript(forThread: $0).last?.at }
        )
        .filter { entry in
            if case .createGroup = entry { return createGroup != nil }
            return true
        } + library
    }

    private func results(_ m: SearchSheetMetrics) -> some View {
        let list = entries
        let scopedEntries = Dictionary(grouping: list, by: \.scope)
        let sections = available.filter { scopedEntries[$0] != nil }
        let found = !sections.isEmpty
        return ScrollViewReader { reader in ScrollView {
          VStack(spacing: 0) {
            // above the list's top padding, so scrolling here keeps it
            Color.clear.frame(height: 0).id(Self.listTopID)
            LazyVStack(alignment: .leading, spacing: 0) {
                if grok {
                    // the kind is at the end of each row: no headings
                    ForEach(sections.flatMap { scopedEntries[$0, default: []] }) { resultButton($0, metrics: m) }
                } else if m.quickSearch {
                    ForEach(sections, id: \.self) { scope in
                        let first = scope == sections.first
                        if !first {
                            Rectangle().fill(Theme.hairline.opacity(0.3))
                                .frame(height: 1)
                                .padding(.top, m.pt(4))
                                .accessibilityHidden(true)
                        }
                        Text(scope.titleResource)
                            .font(Theme.font(12 * typeScale, .medium))
                            .foregroundStyle(Theme.textSecondary)
                            .padding(.horizontal, m.rowLeading)
                            .padding(.top, m.pt(first ? 6 : 10))
                            .padding(.bottom, m.pt(4))
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityIdentifier("search-section.\(scope.id)")
                        ForEach(scopedEntries[scope, default: []]) { resultButton($0, metrics: m) }
                    }
                } else {
                    ForEach(list) { resultButton($0, metrics: m) }
                }
                if searching && hits.isEmpty && trimmed.count >= SearchCatalog.minimumMessageQuery {
                    ProgressView()
                        .controlSize(.small)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 16)
                        .accessibilityLabel(Text("Searching messages"))
                }
                if failed {
                    Text("Messages could not be searched.")
                        .font(.system(size: 13 * typeScale))
                        .foregroundStyle(Theme.textSecondary)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 12)
                }
                if !found && !searching && !failed {
                    emptyState
                        .padding(.horizontal, m.edge)
                        .padding(.top, 40 * m.scale)
                }
                if mode == .newChat && !organization {
                    // Solo: there is nobody else on this computer to write to.
                    Text("Bots only on this computer. With Sagax Business, the members of your organization are listed here too.")
                        .font(.system(size: 13 * typeScale))
                        .foregroundStyle(Theme.textSecondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                        .padding(.horizontal, m.edge * 2)
                        .padding(.top, 20 * m.scale)
                        .accessibilityIdentifier("new-chat-solo-note")
                }
            }
            .padding(.horizontal, m.listEdge)
            .padding(.top, m.listTop)
            .padding(.bottom, grok ? 12 : 24 + keyboardHeight)
          }
        }
        .environment(\.desktopTheme, DesktopTheme.of(themePalette))
        .scrollDismissesKeyboard(.interactively)
        // a new query reads from its first result, never from where the
        // last one was scrolled
        .onValueChange(of: trimmed) { _ in reader.scrollTo(Self.listTopID, anchor: .top) }
        // a keyboard that rises late moved the reference layout's first row
        // under the filters
        .onValueChange(of: keyboardHeight) { height in
            guard grok, height > 0, trimmed.isEmpty else { return }
            Task {
                try? await Task.sleep(nanoseconds: 350_000_000)
                reader.scrollTo(Self.listTopID, anchor: .top)
            }
        }
        // and the sheet opens on its first row once the keyboard has risen
        // (its height arrives as the list's end padding while it slides in)
        .task {
            try? await Task.sleep(nanoseconds: 600_000_000)
            reader.scrollTo(Self.listTopID, anchor: .top)
        }
        }
    }

    private func resultButton(_ entry: SearchEntry, metrics m: SearchSheetMetrics) -> some View {
        let busy = opening == entry.id
        let button = Button { activate(entry) } label: {
            SearchResultRow(
                entry: entry, query: trimmed, metrics: m, typeScale: typeScale,
                large: dynamicTypeSize.isAccessibilitySize, busy: busy
            )
        }
        .disabled(opening != nil)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: SearchResultRow.title(entry)))
        .accessibilityValue(Text(verbatim: SearchResultRow.accessibilityValue(entry, session: session, quickSearch: m.quickSearch)))
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier(identifier(entry))

        return Group {
            if m.quickSearch {
                button.buttonStyle(DesktopHoverFill(radius: m.rowRadius, fill: \.raisedHover))
            } else {
                button.buttonStyle(.plain)
            }
        }
    }

    private static let listTopID = "search-list-top"

    @ViewBuilder
    private var emptyState: some View {
        VStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 28 * typeScale, weight: .regular))
                .foregroundStyle(Theme.placeholder)
                .accessibilityHidden(true)
            if trimmed.isEmpty {
                Text(mode == .newChat ? "Nobody to write to yet" : "Nothing to search yet")
                    .font(.system(size: 15 * typeScale, weight: .semibold))
                    .foregroundStyle(Theme.textPrimary)
            } else {
                Text("No results for “\(trimmed)”")
                    .font(.system(size: 15 * typeScale, weight: .semibold))
                    .foregroundStyle(Theme.textPrimary)
                    .multilineTextAlignment(.center)
                Text(active.count < available.count ? "Some filters are off." : "Check the spelling or try another word.")
                    .font(.system(size: 13 * typeScale))
                    .foregroundStyle(Theme.textSecondary)
                    .multilineTextAlignment(.center)
                if active.count < available.count {
                    Button("Show everything") { scopes = nil }
                        .font(.system(size: 14 * typeScale, weight: .medium))
                        .foregroundStyle(Theme.blue)
                        .padding(.top, 4)
                        .accessibilityIdentifier("search-show-everything")
                }
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("search-empty")
    }

    /// The identifiers the UI tests know: the New menu's for New chat.
    private func identifier(_ entry: SearchEntry) -> String {
        switch (mode, entry) {
        case (_, .createBot): "plus-menu.new-bot"
        case (_, .createGroup): "plus-menu.new-group"
        case let (.newChat, .bot(bot)): "plus-menu.bot.\(bot.id)"
        case let (.newChat, .person(person)): "plus-menu.person.\(person.principalId)"
        case let (_, .bot(bot)): "search-row.\(bot.id)"
        case let (_, .room(room)): "search-row.\(room.id)"
        case let (_, .person(person)): "search-person.\(person.principalId)"
        case let (_, .thread(bot, task)): "search-thread.\(bot.id).\(task.threadId)"
        case (_, .file), (_, .routine): "search-\(entry.id)"
        case let (_, .message(hit)): "search-hit.\(hit.id)"
        }
    }

    private func activate(_ entry: SearchEntry) {
        Haptics.selection()
        switch entry {
        case .createBot:
            createBot?()
        case .createGroup:
            createGroup?()
        case let .bot(bot):
            open(.chat(.bot(bot)))
        case let .room(room):
            open(.chat(.room(room)))
        case let .person(person):
            run(entry) { await PeopleDirectory.shared.openConversation(with: person.principalId, session: session) }
        case let .thread(bot, task):
            run(entry) { await session.switchTask(task, for: bot).map(Chat.bot) }
        case let .routine(routine, _):
            focused = false
            selectedRoutine = routine
        case let .message(hit), let .file(hit, _):
            run(entry) { await session.open(hit) }
        }
    }

    private func run(_ entry: SearchEntry, _ work: @escaping () async -> Chat?) {
        opening = entry.id
        openTask?.cancel()
        openTask = Task {
            let chat = await work()
            opening = nil
            guard !Task.isCancelled, let chat else { return }
            open(.exact(chat))
        }
    }

    private func runSearch() async {
        let expected = trimmed
        failed = false
        guard mode == .search, expected.count >= SearchCatalog.minimumMessageQuery, active.contains(.messages) else {
            hits = []
            searching = false
            return
        }
        // as the desktop: the previous query's hits are not left clickable
        searching = true
        hits = []
        try? await Task.sleep(nanoseconds: 250_000_000)
        guard !Task.isCancelled, trimmed == expected else { return }
        let found = await session.searchMessages(expected)
        guard !Task.isCancelled, trimmed == expected else { return }
        hits = found ?? []
        failed = found == nil
        searching = false
    }
}

private struct SearchTaskKey: Hashable {
    let query: String
    let messages: Bool
}

extension SearchScope {
    /// The filter's own word, for Customize.
    var titleKey: LocalizedStringKey { LocalizedStringKey(String(localized: titleResource)) }

    var titleResource: LocalizedStringResource {
        switch self {
        case .bots: "Bots"
        case .groups: "Group chats"
        case .people: "Members"
        case .threads: "Threads"
        case .messages: "Messages"
        case .files: "Files"
        case .routines: "Routines"
        }
    }
}

/// A result with the item's avatar and matching text.
struct SearchResultRow: View {
    @Environment(\.themePalette) var themePalette
    @Environment(\.desktopTheme) private var theme
    let entry: SearchEntry
    let query: String
    let metrics: SearchSheetMetrics
    let typeScale: CGFloat
    /// An accessibility text size: two lines each and a taller row.
    let large: Bool
    var busy = false

    @EnvironmentObject private var session: Session

    var body: some View {
        let m = metrics
        HStack(alignment: .center, spacing: 0) {
            avatar
                .frame(width: m.drawn, height: m.drawn)
                .frame(width: m.slot, height: m.slot)
                .padding(.leading, m.rowLeading)
                .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: m.lineGap) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(Self.highlighted(Self.title(entry), range: titleRange, bold: true))
                        .font(Theme.font(titleSize * typeScale, titleWeight))
                        .foregroundStyle(Theme.textPrimary)
                        .lineLimit(large ? nil : 1)
                    if m.quickSearch, !Theme.isGrok, !large, case let .message(hit) = entry {
                        Text(verbatim: RelativeStamp.list(hit.at))
                            .font(Theme.font(12 * typeScale))
                            .foregroundStyle(Theme.textSecondary)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 8)
                    if busy {
                        ProgressView().controlSize(.mini)
                    } else if m.quickSearch, Theme.isGrok, !large {
                        // the date of a message, the kind of the rest, at the right
                        Text(verbatim: Self.trailing(entry))
                            .font(Theme.font(12 * typeScale))
                            .foregroundStyle(Theme.textSecondary)
                            .lineLimit(1)
                            .fixedSize()
                    } else if !m.quickSearch, !large, let label = Self.typeLabel(entry) {
                        Text(verbatim: label)
                            .font(Theme.font(12 * typeScale))
                            .foregroundStyle(Theme.parity(Color(hex: 0x575759), Theme.placeholder))
                            .lineLimit(1)
                            .fixedSize()
                    }
                }
                ForEach(Self.details(entry, session: session, quickSearch: m.quickSearch), id: \.self) { text in
                    detail(text)
                }
                // beside a two-line title the time floated mid-row
                if large, !busy, let label = Self.typeLabel(entry) {
                    Text(verbatim: label)
                        .font(Theme.font(12 * typeScale))
                        .foregroundStyle(Theme.textSecondary)
                }
            }
            .padding(.leading, m.textGap)
            .padding(.trailing, m.rowTrailing)
            .padding(.vertical, large || m.quickSearch ? 8 : 0)
        }
        .frame(maxWidth: .infinity, minHeight: m.rowHeight, alignment: .leading)
        .background(
            m.quickSearch && busy ? theme.raisedHover : .clear,
            in: RoundedRectangle(cornerRadius: m.rowRadius)
        )
        .contentShape(Rectangle())
    }

    private var titleSize: CGFloat {
        if metrics.quickSearch, Theme.isGrok { return 14.5 }
        if metrics.quickSearch, case .message = entry { return 13 }
        return 14
    }

    private var titleWeight: Font.Weight {
        if !metrics.quickSearch || Theme.isGrok { return .medium }
        if case .message = entry { return .medium }
        return .regular
    }

    private func detail(_ text: String) -> some View {
        Text(Self.highlighted(text, range: subtitleRange(text), bold: false))
            .font(Theme.font((metrics.quickSearch ? 12 : 12.5) * typeScale))
            .foregroundStyle(metrics.quickSearch ? Theme.textSecondary : Theme.textSecondaryHome)
            .lineLimit(large ? nil : 1)
    }

    @ViewBuilder
    private var avatar: some View {
        switch entry {
        case .file: actionGlyph("doc")
        case .routine: actionGlyph("calendar")
        case .createBot:
            actionGlyph("plus")
        case .createGroup:
            actionGlyph("person.2")
        case let .bot(bot), let .thread(bot, _):
            BotMascotView(bot: bot, size: metrics.drawn)
        case let .room(room):
            roomAvatar(room)
        case let .person(person):
            PersonAvatar(initials: People.initials(People.displayName(person)), size: metrics.slot, presenceId: person.principalId)
        case let .message(hit):
            if let botId = hit.botId, let bot = session.state.bot(botId) {
                BotMascotView(bot: bot, size: metrics.drawn)
            } else if let groupId = hit.groupId, let room = session.state.rooms.first(where: { $0.id == groupId }) {
                roomAvatar(room)
            } else if metrics.quickSearch {
                actionGlyph("text.bubble")
            } else {
                Image(systemName: "text.bubble")
                    .font(.system(size: 18 * metrics.scale))
                    .foregroundStyle(Theme.textSecondary)
            }
        }
    }

    @ViewBuilder
    private func roomAvatar(_ room: Room) -> some View {
        if metrics.quickSearch {
            DesktopPaletteRoomAvatar(room: room, size: metrics.slot)
        } else {
            let members = room.memberIds.compactMap { session.state.bot($0) }
            GroupMascotView(members: members, size: metrics.drawn, background: Theme.bg)
        }
    }

    private func actionGlyph(_ name: String) -> some View {
        Image(systemName: name)
            .font(.system(size: 17 * metrics.scale, weight: .medium))
            .foregroundStyle(Theme.textPrimary)
            .frame(width: metrics.slot, height: metrics.slot)
            .background(metrics.quickSearch ? theme.raisedHover : Theme.inset, in: Circle())
    }

    private var titleRange: Range<String.Index>? {
        guard case .message = entry else {
            return SearchCatalog.highlightRange(in: Self.title(entry), query: query)
        }
        return nil
    }

    private func subtitleRange(_ subtitle: String) -> Range<String.Index>? {
        if case let .message(hit) = entry { return SearchCatalog.highlightRange(in: hit, shown: subtitle, query: query) }
        return SearchCatalog.highlightRange(in: subtitle, query: query)
    }

    static func highlighted(_ text: String, range: Range<String.Index>?, bold: Bool) -> AttributedString {
        var out = AttributedString(text)
        guard let range,
              let lower = AttributedString.Index(range.lowerBound, within: out),
              let upper = AttributedString.Index(range.upperBound, within: out) else { return out }
        if bold {
            out[lower..<upper].inlinePresentationIntent = .stronglyEmphasized
        } else {
            out[lower..<upper].foregroundColor = Theme.textPrimary
        }
        return out
    }

    // MARK: Words

    static func title(_ entry: SearchEntry) -> String {
        switch entry {
        case .createBot: String(localized: "Create new Bot")
        case .createGroup: String(localized: "Create group chat")
        case let .bot(bot): Theme.isGrok ? GrokLook.title(.bot(bot), name: bot.name) : bot.name
        case let .room(room): room.name
        case let .person(person): People.displayName(person)
        case let .thread(_, task): task.title.isEmpty ? String(localized: "New thread") : ThreadTitle.shown(task.title)
        case let .file(hit, _): hit.snippet
        case let .routine(routine, _): routine.name
        case let .message(hit): hit.task.map { "\(hit.title) · \(ThreadTitle.shown($0))" } ?? hit.title
        }
    }

    static func role(_ entry: SearchEntry, quickSearch: Bool) -> String? {
        guard quickSearch, !Theme.isGrok, case let .bot(bot) = entry,
              !bot.title.isEmpty, bot.title.caseInsensitiveCompare(bot.name) != .orderedSame else { return nil }
        return bot.title
    }

    static func subtitle(_ entry: SearchEntry, session: Session) -> String? {
        switch entry {
        case .createBot, .createGroup:
            return nil
        case let .bot(bot):
            if let lead = bot.instructionsLead?.trimmingCharacters(in: .whitespacesAndNewlines), !lead.isEmpty { return lead }
            if !bot.description.isEmpty { return bot.description }
            // a title that only repeats the name says nothing
            return bot.title.caseInsensitiveCompare(bot.name) == .orderedSame ? nil : bot.title
        case let .room(room):
            let names = room.memberIds.compactMap { session.state.bot($0)?.name }
            return names.isEmpty ? String(localized: "Group Chat") : names.joined(separator: ", ")
        case let .person(person):
            // the role or label, else the address (ComposeToPicker's line)
            if let label = PeopleDirectory.shared.label(person.principalId) { return label }
            return person.email ?? person.login
        case let .thread(bot, _):
            return bot.name
        case let .file(hit, _): return hit.name
        case let .routine(_, detail): return detail
        case let .message(hit):
            return hit.plainSnippet
        }
    }

    static func trailing(_ entry: SearchEntry) -> String {
        if case let .message(hit) = entry { return RelativeStamp.list(hit.at) }
        return entry.scope?.typeLabel ?? ""
    }

    static func typeLabel(_ entry: SearchEntry) -> String? {
        if case let .message(hit) = entry { return "\(SearchScope.messages.typeLabel) · \(RelativeStamp.list(hit.at))" }
        return entry.scope?.typeLabel
    }

    static func accessibilityValue(_ entry: SearchEntry, session: Session, quickSearch: Bool) -> String {
        ([typeLabel(entry)].compactMap { $0 } + details(entry, session: session, quickSearch: quickSearch))
            .joined(separator: ", ")
    }

    private static func details(_ entry: SearchEntry, session: Session, quickSearch: Bool) -> [String] {
        let role = role(entry, quickSearch: quickSearch)
        var lines = [role].compactMap { $0 }
        if let subtitle = subtitle(entry, session: session), !subtitle.isEmpty, subtitle != role {
            // the reference layout has the role beside the name already
            if Theme.isGrok, case let .bot(bot) = entry, subtitle == bot.title || subtitle == bot.displayRole { return lines }
            if quickSearch, case let .bot(bot) = entry,
               subtitle.caseInsensitiveCompare(bot.name) == .orderedSame {
                return lines
            }
            lines.append(subtitle)
        }
        return lines
    }
}

extension View {
    /// The iPad's search sheet: a page sheet (large) where the system has it.
    @ViewBuilder
    func searchPageSheet() -> some View {
        if #available(iOS 18.0, *) {
            presentationSizing(.page).presentationDragIndicator(.hidden)
        } else {
            presentationDragIndicator(.hidden)
        }
    }
}

/// Rounded top corners only; the bottom runs off the screen.
struct SheetTopShape: Shape {
    var radius: CGFloat

    func path(in rect: CGRect) -> Path {
        CardSheetShape(topRadius: radius, bottomRadius: radius).path(in: rect)
    }
}
