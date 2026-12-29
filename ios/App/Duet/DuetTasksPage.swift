// The Tasks place of Duet: every piece of work the bots do for the person,
// what waits on the person first, and one bar to add a task. A task opens on
// its own page (DuetTaskPage.swift).
//
// The page stands between Duet's own header and its bar of places, both
// given by the conversation that holds the places (`frame`): the header says
// "Tasks" where the bot stands, the bar folds into its round when the person
// reads further down and the field comes down beside it, as the message bar
// does under the conversation. A task's page comes in over all of it, from
// the side, and leaves the way it came: the place needs no navigation stack
// of its own, and stands in the same safe area as the conversation.
import CompanionCore
import SwiftUI

struct DuetTasksPage: View {
    @ObservedObject var session: Session
    /// The header and the bar of places around the page; nil in a preview.
    var frame: DuetPlaceFrame?
    /// Opens a task elsewhere; nil pushes its page on the stack around this one.
    var openTask: ((DuetTask) -> Void)?

    @Environment(\.themePalette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    @StateObject private var model: DuetTasksModel
    @StateObject private var dictation = SpeechDictation()

    @State private var text = ""
    @State private var query = ""
    @State private var searching = false
    @State private var filter = DuetTaskFilter.all
    @State private var botId: String?
    @State private var opened: DuetTask?
    @State private var document: DuetTaskDocument?
    @State private var removing: BotTodo?
    @State private var customizing = false
    /// The sections the person opened or closed against their first state.
    @State private var turned: Set<String> = []
    @State private var scrolled = false
    /// The folded round was touched: the list goes back to its top.
    @State private var toTop = 0
    /// A software keyboard is on screen.
    @State private var keyboardUp = false
    @FocusState private var typing: Bool
    @FocusState private var finding: Bool

    private static let topId = "duet-tasks-top"

    init(session: Session, frame: DuetPlaceFrame? = nil, fixture: DuetTasksFixture? = nil, openTask: ((DuetTask) -> Void)? = nil) {
        self.session = session
        self.frame = frame
        self.openTask = openTask
        _model = StateObject(wrappedValue: DuetTasksModel(fixture: fixture))
    }

    /// The bar of places stands under this page: its room is kept.
    private var placesBelow: Bool { frame != nil }

    private var layout: UILayout { prefs.uiLayout }
    private var primary: Bot? { DuetGate.shared.primary(session).bot ?? session.state.bots.first { $0.chiefOfStaff == true } }
    private var canAdd: Bool { layout.shows("taskAdd", in: .duetTaskParts) && primary != nil }
    private var offline: Bool { if case .offline = session.status { return true } else { return model.phase == .offline } }

    var body: some View {
        let tasks = model.tasks(session)
        let shown = DuetTasks.sections(tasks, filter: filter, query: query, botId: botId)
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Color.clear.frame(height: 0).id(Self.topId)
                    tools(tasks)
                    if offline, !tasks.isEmpty { notice(String(localized: "duetTasks.offline.kept")) }
                    content(tasks, shown, proxy)
                }
                .padding(.horizontal, Duet.edge)
                .padding(.top, Duet.headerHeight + 10)
                .padding(.bottom, DuetBarMetrics.bottom + DuetBarMetrics.descent + DuetBarMetrics.field + 32)
            }
            .scrollDismissesKeyboard(.interactively)
            .refreshable { await model.load(session) }
            .modifier(DuetScrollPlace { place in follow(place.top) })
            .onValueChange(of: toTop) { _ in withAnimation(motion) { proxy.scrollTo(Self.topId, anchor: .top) } }
        }
        .overlay(alignment: .top) { top }
        .overlay(alignment: .bottom) { bottom }
        .modifier(DuetKeyboardWatch(up: $keyboardUp))
        .overlay {
            if let opened {
                DuetTaskPage(session: session, model: model, start: opened) { withAnimation(motion) { self.opened = nil } }
                    .transition(reduceMotion ? .opacity : .move(edge: .trailing))
                    .zIndex(1)
            }
        }
        .background(palette.bg.color.ignoresSafeArea())
        .ignoresSafeArea(.container, edges: .bottom)
        .task(id: session.connection?.id) { await model.load(session) }
        .onDisappear { model.stop(); dictation.stop() }
        .onValueChange(of: scenePhase) { if $0 == .active { reload() } }
        .onValueChange(of: session.status) { if $0 == .live { reload() } }
        .onReceive(NotificationCenter.default.publisher(for: .sagaxBotTasksChanged)) { _ in reload() }
        .themedFullScreenCover(item: $document) { PageFullScreen(pageId: $0.id, title: $0.title).environmentObject(session) }
        .themedSheet(isPresented: $customizing) {
            NavigationStack { UILayoutEditor(zones: UILayout.Zone.duetTasks) { customizing = false } }.environmentObject(session)
        }
        .themedConfirmation(Text("Remove this task?"), isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing) { todo in
            Button(String(localized: "Remove"), role: .destructive) { Task { await model.perform(.remove, on: todo, session) } }
            Button(String(localized: "Cancel"), role: .cancel) {}
        } message: { Text(verbatim: $0.title) }
        .environmentObject(session)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("duet-tasks-page")
    }

    private func reload() { Task { await model.load(session) } }

    private func follow(_ offset: CGFloat) {
        let away = scrolled ? offset > 12 : offset > 40
        guard away != scrolled else { return }
        scrolled = away
    }

    // MARK: Top

    @ViewBuilder private var top: some View {
        VStack(spacing: 0) {
            if let frame { frame.top("Tasks") } else { Color.clear.frame(height: Duet.headerHeight).allowsHitTesting(false) }
        }
        .frame(height: Duet.headerHeight, alignment: .top)
        .frame(maxWidth: .infinity)
        .background(alignment: .top) { DuetStatusFade() }
    }

    /// "All tasks", the search and the filter, in the person's order.
    @ViewBuilder private func tools(_ tasks: [DuetTask]) -> some View {
        let buttons = layout.visible(.duetTaskTools)
        if layout.shows("taskHeading", in: .duetTaskParts) || !buttons.isEmpty {
            HStack(spacing: 0) {
                if searching {
                    TextField("", text: $query, prompt: Text("Search").foregroundColor(palette.placeholder.color))
                        .font(palette.duetFont(15.5)).foregroundStyle(palette.textPrimary.color).tint(palette.caret.color)
                        .focused($finding)
                        .submitLabel(.search)
                        .autocorrectionDisabled()
                        .accessibilityLabel(Text("Search"))
                        .accessibilityIdentifier("duet-tasks-search-field")
                        .transition(.opacity)
                } else if layout.shows("taskHeading", in: .duetTaskParts) {
                    Text(verbatim: heading)
                        .font(palette.duetFont(15.5, .semibold)).foregroundStyle(palette.textPrimary.color)
                        .lineLimit(1)
                        .accessibilityAddTraits(.isHeader)
                        .contentShape(Rectangle())
                        .contextMenu { customizeButton }
                        .transition(.opacity)
                }
                Spacer(minLength: 8)
                ForEach(buttons, id: \.self) { id in
                    if id == "taskSearch" { searchButton } else { filterMenu(tasks) }
                }
            }
            .frame(height: 44)
            .padding(.trailing, -11)
            .padding(.bottom, 17)
        }
    }

    private var heading: String {
        if let botId, let bot = session.state.bot(botId) { return filter == .all ? bot.name : "\(DuetTaskWords.filter(filter)) · \(bot.name)" }
        return DuetTaskWords.filter(filter)
    }

    private var searchButton: some View {
        Button {
            Haptics.selection()
            withAnimation(.snappy(duration: 0.25)) {
                searching.toggle()
                if !searching { query = "" }
            }
            // closed, the search gives the keyboard back: no other field takes it
            if !searching { typing = false }
            finding = searching
        } label: {
            Image(systemName: searching ? "xmark" : "magnifyingglass")
                .font(.system(size: 16)).foregroundStyle(palette.textSecondary.color)
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(DuetPress())
        .contextMenu { customizeButton }
        .accessibilityLabel(searching ? Text("Close") : Text("Search"))
        .accessibilityIdentifier("duet-tasks-search")
    }

    private func filterMenu(_ tasks: [DuetTask]) -> some View {
        let bots = session.state.bots.filter { bot in tasks.contains { $0.botId == bot.id } }
        return Menu {
            Picker(selection: $filter.animation(.snappy(duration: 0.3))) {
                ForEach(DuetTaskFilter.allCases, id: \.self) { Text(verbatim: DuetTaskWords.filter($0)).tag($0) }
            } label: { Text("Filter") }
            if bots.count > 1 {
                Picker(selection: $botId.animation(.snappy(duration: 0.3))) {
                    Text("duetTasks.everyBot").tag(String?.none)
                    ForEach(bots) { Text(verbatim: $0.name).tag(String?.some($0.id)) }
                } label: { Text("duetTasks.everyBot") }
            }
            Section { customizeButton }
        } label: {
            Image(systemName: "line.3.horizontal.decrease")
                .font(.system(size: 16))
                .foregroundStyle((filter == .all && botId == nil ? palette.textSecondary : palette.accent).color)
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .menuOrder(.fixed)
        .accessibilityLabel(Text("Filter"))
        .accessibilityValue(Text(verbatim: heading))
        .accessibilityIdentifier("duet-tasks-filter")
    }

    private var customizeButton: some View {
        Button(String(localized: "Customize"), systemImage: "slider.horizontal.3") { customizing = true }
    }

    // MARK: Content

    @ViewBuilder
    private func content(_ tasks: [DuetTask], _ shown: DuetTaskSections, _ proxy: ScrollViewProxy) -> some View {
        let suggestions = filter == .all && botId == nil && query.isEmpty ? model.suggestions(session) : []
        if tasks.isEmpty, suggestions.isEmpty {
            nothing
        } else if shown.isEmpty, filter != .all || botId != nil || !query.isEmpty {
            DuetTasksCard(title: String(localized: "duetTasks.none.title"), detail: String(localized: "duetTasks.none.detail"),
                          button: String(localized: "duetTasks.showAll"), buttonId: "duet-tasks-show-all") {
                withAnimation(.snappy(duration: 0.3)) { filter = .all; botId = nil; query = ""; searching = false }
            }
            .accessibilityIdentifier("duet-tasks-none")
        } else {
            VStack(alignment: .leading, spacing: DuetTaskMetrics.sectionGap) {
                ForEach(layout.visible(.duetTasks), id: \.self) { id in
                    switch id {
                    case "important": important(shown, proxy)
                    case "active": folding(id, String(localized: "duetTasks.active"), shown.active)
                    case "suggested": if !suggestions.isEmpty { suggested(suggestions) }
                    case "canWait": folding(id, String(localized: "duetTasks.canWait"), shown.canWait)
                    case "archived": folding(id, String(localized: "Archived"), shown.archived)
                    default: EmptyView()
                    }
                }
            }
        }
    }

    /// Nothing to list: why, in the place's own card.
    @ViewBuilder private var nothing: some View {
        switch model.phase {
        case .loading:
            DuetTasksWaiting().accessibilityIdentifier("duet-tasks-loading")
        case .offline:
            DuetTasksCard(title: String(localized: "duetTasks.offline.title"), detail: String(localized: "duetTasks.offline.detail"),
                          button: String(localized: "Try again"), buttonId: "duet-tasks-retry", action: reload)
                .accessibilityIdentifier("duet-tasks-offline")
        case .failed:
            DuetTasksCard(title: String(localized: "duetTasks.failed.title"), detail: String(localized: "duetTasks.failed.detail"),
                          button: String(localized: "Try again"), buttonId: "duet-tasks-retry", action: reload)
                .accessibilityIdentifier("duet-tasks-failed")
        case .ready:
            DuetTasksCard(title: String(localized: "duetTasks.empty.title"),
                          detail: primary.map { String(localized: "duetTasks.empty.detail \($0.name)") })
                .accessibilityIdentifier("duet-tasks-empty")
        }
    }

    /// What waits on the person lately; else the card that counts what has
    /// waited for longer, or says that nothing does.
    @ViewBuilder
    private func important(_ shown: DuetTaskSections, _ proxy: ScrollViewProxy) -> some View {
        if !shown.important.isEmpty || filter == .all && query.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                sectionTitle(String(localized: "Important"))
                    .accessibilityAddTraits(.isHeader)
                if !shown.important.isEmpty {
                    rows(shown.important).padding(.top, 22)
                } else {
                    let older = shown.olderNeedingInput
                    let listed = layout.visible(.duetTasks).contains("canWait")
                    Group {
                        if older > 0, listed {
                            DuetTasksCard(title: String(localized: "duetTasks.needYou \(older)"), detail: String(localized: "duetTasks.older"),
                                          button: isOpen("canWait") ? nil : String(localized: "duetTasks.seeThem"), buttonId: "duet-tasks-see-them") {
                                Haptics.selection()
                                withAnimation(motion) { turned.formSymmetricDifference(["canWait"]) }
                                Task {
                                    try? await Task.sleep(nanoseconds: 60_000_000)
                                    withAnimation(motion) { proxy.scrollTo("canWait", anchor: UnitPoint(x: 0, y: 0.32)) }
                                }
                            }
                        } else {
                            DuetTasksCard(title: String(localized: "duetTasks.calm.title"), detail: String(localized: "duetTasks.calm.detail"))
                        }
                    }
                    .padding(.top, 8)
                }
            }
        }
    }

    private var motion: Animation { reduceMotion ? .easeInOut(duration: 0.2) : .spring(response: 0.38, dampingFraction: 0.88) }

    /// The first state of each section: what is over, and what can wait, start
    /// closed. A search or a filter opens what it found.
    private func isOpen(_ id: String) -> Bool {
        if filter != .all || !query.isEmpty { return true }
        return ["canWait", "archived"].contains(id) == turned.contains(id)
    }

    @ViewBuilder
    private func folding(_ id: String, _ title: String, _ tasks: [DuetTask]) -> some View {
        if !tasks.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                foldTitle(id, title, tasks.count)
                if isOpen(id) { rows(tasks).padding(.top, 22).transition(.opacity) }
            }
            .id(id)
        }
    }

    private func suggested(_ items: [DuetTasksModel.Suggestion]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            foldTitle("suggested", String(localized: "Suggested"), items.count)
            if isOpen("suggested") {
                VStack(spacing: DuetTaskMetrics.rowGap) { ForEach(items) { suggestion($0) } }
                    .padding(.top, 22)
                    .transition(.opacity)
            }
        }
        .id("suggested")
    }

    private func suggestion(_ item: DuetTasksModel.Suggestion) -> some View {
        HStack(spacing: 12) {
            HStack(alignment: .top, spacing: 0) {
                DuetFace(bot: item.bot, size: 18).padding(.top, 2)
                    .frame(width: DuetTaskMetrics.words - Duet.edge, alignment: .leading)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4.5) {
                    DuetFadedLine(text: Text(verbatim: item.title)).font(palette.duetFont(14, .semibold)).foregroundStyle(palette.textPrimary.color)
                    DuetFadedLine(text: Text(verbatim: item.detail)).font(palette.duetFont(12.5)).foregroundStyle(palette.textSecondary.color)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: "\(item.title), \(item.detail)"))
            DuetTaskCapsule(title: Text("Start"), size: 13, inset: 13, height: 29) {
                if item.readFirst {
                    open(DuetTask(id: "thread:\(item.threadId)", botId: item.bot.id, threadId: item.threadId, title: item.title,
                                  summary: item.detail, status: .needsInput, at: Date().timeIntervalSince1970 * 1000))
                } else {
                    Task { await model.start(item, session) }
                }
            }
            .disabled(model.busy.contains(item.id))
            .accessibilityLabel(Text("duetTasks.start \(item.title)"))
            .accessibilityIdentifier("duet-suggestion-start.\(item.id)")
        }
    }

    private func sectionTitle(_ title: String) -> some View {
        Text(verbatim: title).font(palette.duetFont(14)).foregroundStyle(palette.textSecondary.color)
    }

    private func foldTitle(_ id: String, _ title: String, _ count: Int) -> some View {
        let open = isOpen(id)
        return Button {
            Haptics.selection()
            withAnimation(motion) { turned.formSymmetricDifference([id]) }
        } label: {
            HStack(spacing: 9) {
                sectionTitle("\(title) · \(count)").contentTransition(.numericText())
                Image(systemName: "chevron.right").font(.system(size: 12)).foregroundStyle(palette.textSecondary.color)
                    .rotationEffect(.degrees(open ? 90 : 0))
            }
            .padding(.vertical, 11).padding(.trailing, 24)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.vertical, -11)
        .contextMenu { customizeButton }
        .accessibilityLabel(Text(verbatim: "\(title), \(count)"))
        .accessibilityValue(open ? Text("Expanded") : Text("Collapsed"))
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("duet-tasks-section.\(id)")
    }

    private func rows(_ tasks: [DuetTask]) -> some View {
        let home = primary?.id
        return VStack(alignment: .leading, spacing: DuetTaskMetrics.rowGap) {
            ForEach(tasks) { task in
                DuetTaskRow(
                    task: task, layout: layout,
                    botName: task.botId == home ? nil : task.botId.flatMap { session.state.bot($0)?.name },
                    busy: task.todo.map { model.busy.contains($0.id) } ?? false,
                    open: { open(task) }, openDocument: { document = $0 }
                )
                .contextMenu { DuetTaskMoves(task: task, session: session, model: model, remove: { removing = $0 }) }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }

    private func open(_ task: DuetTask) {
        typing = false
        finding = false
        if let openTask { openTask(task) } else { withAnimation(motion) { opened = task } }
    }

    private func notice(_ words: String) -> some View {
        Text(verbatim: words).font(palette.duetFont(13.5)).foregroundStyle(palette.textSecondary.color)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.bottom, 18)
            .accessibilityIdentifier("duet-tasks-notice")
    }

    // MARK: Adding

    /// The field that adds a task over the bar of places. A keyboard takes
    /// the bar away and brings the field down to it, as under the
    /// conversation; the page itself stays.
    @ViewBuilder private var bottom: some View {
        let keys = keyboardUp
        let down = scrolled && !keys
        ZStack(alignment: .bottom) {
            // under the bar: the wash behind the field never dims the places
            if canAdd { adding(down: down, keys: keys) }
            if let frame, !keys {
                frame.places("tasks", down ? 1 : 0) { toTop += 1 }
                    .padding(.bottom, DuetBarMetrics.bottom)
                    .transition(.opacity)
            }
        }
        .animation(motion, value: down)
        .animation(.snappy(duration: 0.25), value: keys)
    }

    private func adding(down: Bool, keys: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let line = model.problem ?? (dictation.error == nil ? nil : String(localized: "duetTasks.problem.dictation")) {
                Text(verbatim: line).font(palette.duetFont(13.5)).foregroundStyle(palette.danger.readable(on: palette.bg).color)
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(palette.bg.color, in: Capsule())
                    .accessibilityIdentifier("duet-tasks-problem")
            }
            DuetTaskField(
                text: $text, prompt: String(localized: "duetTasks.add"), focused: $typing, dictation: dictation,
                filledMic: true, showsMic: layout.shows("taskAddMic", in: .duetTaskParts), busy: model.adding, id: "duet-tasks-add",
                ears: { @MainActor in
                    guard let bot = primary else { return .apple(reason: nil) }
                    return await session.dictationEars(for: .bot(bot))
                },
                submit: add
            ) { Color.clear.frame(width: 21, height: 1) }
        }
        .padding(.leading, keys ? 8 : Duet.edge + (down && placesBelow ? DuetBarMetrics.places : 0))
        .padding(.trailing, keys ? 8 : Duet.edge)
        .padding(.bottom, keys ? 8 : DuetBarMetrics.bottom + (down || !placesBelow ? 0 : DuetBarMetrics.descent))
        .background(alignment: .bottom) { DuetPageFoot() }
    }

    private func add() {
        guard let bot = botId.flatMap({ session.state.bot($0) }) ?? primary else { return }
        let words = text
        Task {
            guard await model.add(words, to: bot, session) else { return }
            if text == words { text = "" }
            typing = false
            // the new row is in "In progress": it is in view, whatever was filtered
            withAnimation(motion) {
                filter = .all
                query = ""
                searching = false
                turned.remove("active")
            }
        }
    }
}

/// Where a scroll view stands: how far its content went under the top, and how
/// much of it is left under the bottom. Reads nothing before iOS 18: there the
/// bars of the place stay open.
struct DuetScrollPlace: ViewModifier {
    struct Place: Equatable { var top: CGFloat, left: CGFloat }
    let moved: (Place) -> Void

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.onScrollGeometryChange(for: Place.self) { scroll in
                Place(top: scroll.contentOffset.y + scroll.contentInsets.top, left: scroll.contentSize.height - scroll.visibleRect.maxY)
            } action: { _, place in moved(place) }
        } else {
            content
        }
    }
}

/// What a row and its page offer: every move, then the conversation, then Remove.
struct DuetTaskMoves: View {
    let task: DuetTask
    let session: Session
    let model: DuetTasksModel
    let remove: (BotTodo) -> Void

    var body: some View {
        if let todo = task.todo {
            ForEach(BotTodoList.moves(for: todo.state), id: \.self) { action in
                Button(BotTodoWording.actionTitle(action), systemImage: BotTodoWording.actionSymbol(action)) {
                    Task { await model.perform(action, on: todo, session) }
                }
            }
        } else if task.status == .review {
            Button(String(localized: "duetTasks.read"), systemImage: "checkmark") { Task { _ = await model.tick(task, session) } }
        }
        if let thread = task.threadId {
            Button(String(localized: "Open the conversation"), systemImage: "bubble.left.and.bubble.right") { session.openChat(threadId: thread) }
        }
        if let todo = task.todo {
            Divider()
            Button(String(localized: "Remove"), systemImage: "trash", role: .destructive) { remove(todo) }
        }
    }
}

/// The page's ground comes back under the bar at the bottom.
struct DuetPageFoot: View {
    @Environment(\.themePalette) private var palette

    var body: some View {
        LinearGradient(stops: [
            .init(color: palette.bg.color.opacity(0), location: 0), .init(color: palette.bg.color.opacity(0.7), location: 0.5),
            .init(color: palette.bg.color.opacity(0.96), location: 1),
        ], startPoint: .top, endPoint: .bottom)
            .padding(.top, -34)
            // never under the keyboard: the wash ends where the page does
            .ignoresSafeArea(.container)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// The list before it is read: the shape of its rows, breathing.
private struct DuetTasksWaiting: View {
    @Environment(\.themePalette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var dim = false

    var body: some View {
        let ink = palette.card.color
        VStack(alignment: .leading, spacing: DuetTaskMetrics.rowGap) {
            Capsule().fill(ink).frame(width: 82, height: 12)
            ForEach([0.78, 0.6, 0.7, 0.5], id: \.self) { width in
                HStack(alignment: .top, spacing: 0) {
                    Circle().stroke(ink, lineWidth: 2).frame(width: 15, height: 15).padding(1)
                        .frame(width: DuetTaskMetrics.words - Duet.edge, alignment: .leading)
                    GeometryReader { geometry in
                        VStack(alignment: .leading, spacing: 10) {
                            Capsule().fill(ink).frame(width: geometry.size.width * width, height: 13)
                            Capsule().fill(ink).frame(width: geometry.size.width * (width - 0.18), height: 11)
                        }
                    }
                    .frame(height: 41)
                }
            }
        }
        .opacity(dim ? 0.5 : 1)
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { dim = true }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("Loading…"))
    }
}
