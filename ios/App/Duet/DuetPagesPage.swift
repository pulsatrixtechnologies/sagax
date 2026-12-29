// Duet's Pages place: the work the bots finished and delivered in this
// conversation and in the ones it opened (parallel tasks, handed over work),
// most recent first. A card on top asks for something new, the row of
// filters sorts and searches, templates close the page.
//
// Its data is the app's own: the files of each conversation
// (GET /api/threads/:id/files, those delivered in a reply) and the pages made
// there (GET /api/pages). An item opens in the viewer it already has.
import CompanionCore
import SwiftUI

@MainActor
final class DuetPagesModel: ObservableObject {
    enum Phase: Equatable { case loading, loaded, failed, offline }

    @Published private(set) var phase: Phase = .loading
    @Published private(set) var entries: [LibraryEntry] = []
    /// Some conversation did not answer: what is listed may not be all.
    @Published private(set) var partial = false
    /// The text a person changed in the reader, by entry: kept here, above
    /// the reader, so closing it (its button, or a pull down) loses nothing
    /// and opening the file again shows their words. Not published: a
    /// keystroke in the reader draws the reader alone.
    var drafts: [String: String] = [:]
    private let fixed: Bool
    private var asked = 0

    init() { fixed = false }

    /// A fixed state, for previews and screen passes.
    init(fixed entries: [LibraryEntry], phase: Phase) {
        self.entries = entries
        self.phase = phase
        fixed = true
    }

    func load(_ session: Session, threads: [String]) async {
        guard !fixed else { return }
        asked += 1
        let turn = asked
        guard let client = session.profileClient, session.reachesServer else {
            phase = .offline
            return
        }
        if entries.isEmpty { phase = .loading }
        var files: [ThreadFile] = []
        var missed = false
        await withTaskGroup(of: [ThreadFile]?.self) { group in
            for id in threads {
                group.addTask {
                    do {
                        return try await client.threadFiles(threadId: id).map { file in
                            var owned = file
                            owned.threadId = id
                            return owned
                        }
                    } catch {
                        // a conversation the server does not give this person (another
                        // person's bot was handed the work) has nothing of theirs to list
                        return DuetPageList.leavesListIncomplete(error) ? nil : []
                    }
                }
            }
            for await batch in group {
                if let batch { files += batch } else { missed = true }
            }
        }
        // one catalogue where the server has it, else its list of pages
        var pages = (try? await client.pageCatalog()) ?? nil
        if pages == nil { pages = try? await client.publishedPages() }
        guard !Task.isCancelled, turn == asked else { return }
        let found = DuetPageList.entries(files: files, pages: pages ?? [], threads: threads)
        partial = missed || pages == nil
        if found.isEmpty, partial {
            // what was read before stays on screen
            if entries.isEmpty { phase = .failed }
            return
        }
        withAnimation(.easeOut(duration: 0.22)) {
            entries = found
            phase = .loaded
        }
    }

    func replace(_ page: PublishedPageSummary) {
        guard let index = entries.firstIndex(where: { $0.id == LibraryEntry.page(page).id }) else { return }
        entries[index] = .page(page)
    }

    func pin(_ entry: LibraryEntry, session: Session) async {
        guard let client = session.profileClient, let index = entries.firstIndex(of: entry) else { return }
        let on = !entry.pinned
        do {
            switch entry {
            case var .file(file):
                guard let thread = file.threadId else { return }
                file.pinned = on
                entries[index] = .file(file)
                try await client.setThreadFilePin(threadId: thread, fileId: file.id, pinned: on)
            case var .page(page):
                page.pinned = on
                entries[index] = .page(page)
                replace(try await client.setPagePinned(id: page.id, pinned: on))
            case .artifact: break
            }
        } catch {
            if let back = entries.firstIndex(where: { $0.id == entry.id }) { entries[back] = entry }
            session.actionError = error.localizedDescription
        }
    }

    func delete(_ page: PublishedPageSummary, session: Session) async {
        guard let client = session.profileClient else { return }
        do {
            try await client.deletePublishedPage(id: page.id)
            withAnimation(.snappy(duration: 0.25)) { entries.removeAll { $0.id == LibraryEntry.page(page).id } }
        } catch { session.actionError = error.localizedDescription }
    }
}

extension Session {
    /// The server answers, or is about to: only a lost one reads as offline.
    var reachesServer: Bool {
        switch status {
        case .live, .connecting: true
        case .unpaired, .unauthorized, .offline: false
        }
    }
}

struct DuetPagesPage: View {
    /// The conversation on screen in Duet, and its thread.
    let chat: Chat
    let threadId: String
    /// Duet's own header and its bar of places, around the page; nil in a
    /// preview, where the page stands alone.
    var frame: DuetPlaceFrame?
    /// Back to the conversation: a request was just sent there.
    let openConversation: () -> Void
    /// Shows a file's message; nil hides that entry.
    var showInChat: ((ThreadFile) -> Void)?
    @StateObject private var model: DuetPagesModel

    /// `model`: the conversation keeps one between two visits, so the list
    /// read last and the reader's drafts are there when the place comes back.
    init(chat: Chat, threadId: String, frame: DuetPlaceFrame? = nil, model: DuetPagesModel? = nil,
         openConversation: @escaping () -> Void, showInChat: ((ThreadFile) -> Void)? = nil) {
        self.chat = chat
        self.threadId = threadId
        self.frame = frame
        self.openConversation = openConversation
        self.showInChat = showInChat
        _model = StateObject(wrappedValue: model ?? DuetPagesModel())
    }

    /// The room the bar of places takes over the screen's bottom edge.
    private var barRoom: CGFloat { frame == nil ? 0 : DuetBarMetrics.bottom + DuetBarMetrics.places }

    @Environment(\.themePalette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @EnvironmentObject private var session: Session
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    @AppStorage("companion.duet.pagesGrid") private var grid = false
    @State private var sort = DuetPageSort.recent
    @State private var kind: DuetPageKind?
    @State private var searching = false
    @State private var search = ""
    @State private var all = false
    @State private var customizing = false
    /// The person writes in the card on top: the round button steps aside.
    @State private var writing = false
    /// A software keyboard is on screen: the bar of places steps aside.
    @State private var keyboardUp = false
    @State private var request: DuetPageRequest?
    @State private var opened: DuetOpenedPage?
    @State private var sharingPage: PublishedPageSummary?
    @State private var sharing: IdentifiedURL?
    @State private var deleting: PublishedPageSummary?
    @State private var policy = PagesPolicy.default
    @FocusState private var searchFocused: Bool
    @Namespace private var zoom
    /// Where the copy shared from a row is written; emptied when its sheet closes.
    @State private var shared = DuetFileCopy.folder()

    private var layout: UILayout { prefs.uiLayout }
    private var threads: [String] {
        ThreadFileRules.deliveryThreads(open: threadId, messages: session.visibleTranscript(forThread: threadId),
                                        tasks: session.state.bots.flatMap { $0.tasks ?? [] })
    }
    private var shown: [LibraryEntry] { DuetPageList.shown(model.entries, kind: kind, search: search, sort: sort) }

    var body: some View {
        let ids = threads
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(layout.visible(.duetPages), id: \.self) { id in section(id) }
            }
            .padding(.horizontal, Duet.edge)
            .padding(.top, 14)
            .padding(.bottom, barRoom + 84)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollDismissesKeyboard(.immediately)
        .refreshable { await model.load(session, threads: ids) }
        .safeAreaInset(edge: .top, spacing: 0) { top }
        // The round button and the bar of places step aside for a keyboard
        // (the card on top, the search, a field of the page): never the page.
        .overlay(alignment: .bottomTrailing) {
            ZStack {
                if layout.shows("pagesAdd", in: .duetPlaceParts), !keyboardUp, !writing {
                    AnyView(addButton.transition(.opacity.combined(with: .scale(scale: 0.8))))
                }
            }
            .animation(.snappy(duration: 0.25), value: keyboardUp)
        }
        // The bar of places, where it stands under the conversation.
        .overlay(alignment: .bottom) {
            ZStack {
                if let frame, !keyboardUp {
                    frame.places("pages", 0) {}
                        .padding(.bottom, DuetBarMetrics.bottom)
                        .background(alignment: .bottom) { DuetPageFoot() }
                        .transition(.opacity)
                }
            }
            .animation(.snappy(duration: 0.25), value: keyboardUp)
        }
        .modifier(DuetKeyboardWatch(up: $keyboardUp))
        .background(palette.bg.color.ignoresSafeArea())
        // as the conversation: the bar stands in the room of the home indicator
        .ignoresSafeArea(.container, edges: .bottom)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("duet-pages")
        .task(id: DuetPagesKey(threads: ids, live: session.reachesServer, messages: session.visibleTranscript(forThread: threadId).count)) {
            await model.load(session, threads: ids)
            if let client = session.profileClient { policy = await client.pagesPolicy() }
        }
        .modifier(DuetPlaceCustomize(open: $customizing, zones: UILayout.Zone.duetPagesPlace))
        .modifier(DuetPagesSheets(chat: chat, request: $request, opened: $opened, sharingPage: $sharingPage, sharing: $sharing,
                                  policy: policy, zoom: zoom, drafts: model, replace: { model.replace($0) }, sent: openConversation))
        // the copy made for the share sheet goes with it
        .onValueChange(of: sharing?.url) { url in if url == nil { DuetFileCopy.clear(shared) } }
        .themedConfirmation(
            String(localized: "Delete this page and all its versions?"),
            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })
        ) {
            Button(String(localized: "Delete"), role: .destructive) {
                guard let page = deleting else { return }
                deleting = nil
                Task { await model.delete(page, session: session) }
            }
            Button(String(localized: "Cancel"), role: .cancel) {}
        }
    }

    // MARK: Top

    /// Duet's own header, the place's name where the bot stands. The place is
    /// called Pages here, the word the bar and the rest of the app use for it.
    private var top: some View {
        VStack(spacing: 0) {
            if let frame { frame.top("Pages") } else { Color.clear.frame(height: Duet.round + Duet.headerTop) }
        }
        .frame(maxWidth: .infinity)
        .background(alignment: .top) { DuetPlaceGround() }
    }

    private var addButton: some View {
        Button {
            Haptics.selection()
            request = DuetPageRequest(kind: .page)
        } label: {
            Image(systemName: "plus")
                .font(.system(size: 21, weight: .regular))
                .foregroundStyle(Color.white)
                .frame(width: 52, height: 52)
                .background(palette.unreadDot.color, in: Circle())
                .overlay { Circle().strokeBorder(Color.white.opacity(0.16), lineWidth: 0.6) }
                .contentShape(Circle())
        }
        .buttonStyle(DuetPress())
        .padding(.trailing, Duet.edge)
        .padding(.bottom, barRoom + 12 + (frame == nil ? DuetBarMetrics.bottom : 0))
        .accessibilityLabel(Text("Create"))
        .accessibilityIdentifier("duet-pages-add")
    }

    // MARK: Sections

    @ViewBuilder private func section(_ id: String) -> some View {
        switch id {
        case "pagesCreate":
            DuetCreateCard(chat: chat, writing: $writing, sent: openConversation) {
                withAnimation(.snappy(duration: 0.28)) { prefs.changeUILayout(session) { $0.toggle(.duetPages, "pagesCreate") } }
            }
            .padding(.bottom, 12)
            .transition(.opacity.combined(with: .scale(scale: 0.96, anchor: .top)))
        case "pagesTools": tools.padding(.bottom, 14)
        case "pagesList": list.padding(.bottom, 30)
        case "pagesTemplates": templates.padding(.bottom, 24)
        default: EmptyView()
        }
    }

    @ViewBuilder private var tools: some View {
        let ids = layout.visible(.duetPagesTools)
        VStack(spacing: 8) {
            HStack(spacing: 22) {
                ForEach(ids, id: \.self) { id in
                    // the words on one side, the icons on the other
                    if id == ids.first(where: { $0 == "pagesSearch" || $0 == "pagesLayout" }) { Spacer(minLength: 0) }
                    tool(id)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            // the place's own way to its Customize, as on the Tasks place
            .contextMenu { Button("Customize", systemImage: "slider.horizontal.3") { customizing = true } }
            if searching, ids.contains("pagesSearch") { searchField.transition(.opacity.combined(with: .move(edge: .top))) }
        }
    }

    @ViewBuilder private func tool(_ id: String) -> some View {
        switch id {
        case "pagesSort":
            Menu {
                Picker("Sort order", selection: $sort) {
                    Text("Most recent").tag(DuetPageSort.recent)
                    Text("Name").tag(DuetPageSort.name)
                }
            } label: { menuWord(sort == .recent ? "Most recent" : "Name") }
                .accessibilityIdentifier("duet-pages-sort")
        case "pagesTypes":
            Menu {
                Picker("Types", selection: $kind) {
                    Text("All types").tag(DuetPageKind?.none)
                    ForEach(DuetPageList.kinds(in: model.entries), id: \.self) { Text($0.plural).tag(DuetPageKind?.some($0)) }
                }
            } label: { menuWord(kind?.plural ?? "All types") }
                .accessibilityIdentifier("duet-pages-types")
        case "pagesSearch":
            icon(searching ? "xmark" : "magnifyingglass", searching ? "Close search" : "Search", "duet-pages-search") {
                withAnimation(.snappy(duration: 0.24)) { searching.toggle() }
                if searching { searchFocused = true } else { search = "" }
            }
        default:
            icon(grid ? "list.bullet" : "square.grid.2x2", grid ? "Show as a list" : "Show as a grid", "duet-pages-layout") {
                withAnimation(reduceMotion ? .easeInOut(duration: 0.15) : .snappy(duration: 0.3)) { grid.toggle() }
            }
        }
    }

    private func menuWord(_ title: LocalizedStringKey) -> some View {
        HStack(spacing: 7) {
            Text(title).font(palette.duetFont(15, .semibold)).foregroundStyle(palette.textPrimary.color).lineLimit(1).minimumScaleFactor(0.8)
            Image(systemName: "chevron.down").font(.system(size: 11, weight: .semibold)).foregroundStyle(palette.textSecondary.color)
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    private func icon(_ symbol: String, _ label: LocalizedStringKey, _ id: String, action: @escaping () -> Void) -> some View {
        Button {
            Haptics.selection()
            action()
        } label: {
            Image(systemName: symbol)
                .font(.system(size: 19, weight: .regular))
                .foregroundStyle(palette.textSecondary.color)
                .frame(width: 28, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(DuetPress())
        .accessibilityLabel(Text(label))
        .accessibilityIdentifier(id)
    }

    private var searchField: some View {
        TextField(text: $search) { Text("Search finished work").foregroundColor(palette.placeholder.color) }
            .font(palette.duetFont(15))
            .foregroundStyle(palette.textPrimary.color)
            .focused($searchFocused)
            .submitLabel(.search)
            .autocorrectionDisabled()
            .padding(.horizontal, 16)
            .frame(minHeight: 44)
            .background(palette.inset.color, in: Capsule())
            .accessibilityIdentifier("duet-pages-query")
    }

    // MARK: List

    @ViewBuilder private var list: some View {
        let rows = shown
        VStack(alignment: .leading, spacing: 0) {
            if model.phase == .offline, !model.entries.isEmpty {
                line("Offline. This is what was read last.")
            } else if model.partial, !model.entries.isEmpty {
                line("Some conversations did not answer.")
            }
            if model.entries.isEmpty {
                emptyState.transition(.opacity)
            } else if rows.isEmpty {
                line("Nothing matches.")
            } else {
                let few = all || !search.isEmpty ? rows : Array(rows.prefix(DuetPageList.preview))
                if grid {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible())], alignment: .leading, spacing: 20) {
                        ForEach(few) { entry in item(entry, tile: true) }
                    }
                } else {
                    LazyVStack(alignment: .leading, spacing: 21) {
                        ForEach(few) { entry in item(entry, tile: false) }
                    }
                }
                if few.count < rows.count {
                    Button {
                        Haptics.selection()
                        withAnimation(.snappy(duration: 0.3)) { all = true }
                    } label: {
                        Text("See all \(rows.count)")
                            .font(palette.duetFont(16))
                            .foregroundStyle(palette.textSecondary.color)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(DuetPress())
                    .padding(.top, 12)
                    .accessibilityIdentifier("duet-pages-all")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func line(_ words: LocalizedStringKey) -> some View {
        Text(words)
            .font(palette.duetFont(13))
            .foregroundStyle(palette.textSecondary.color)
            .padding(.bottom, 14)
            .accessibilityIdentifier("duet-pages-notice")
    }

    @ViewBuilder private var emptyState: some View {
        switch model.phase {
        case .loading:
            DuetWaitingRows(label: "Loading files…").accessibilityIdentifier("duet-pages-loading")
        case .loaded:
            DuetPlaceNote(title: Text("Nothing delivered yet"), words: Text("What your bots finish in this conversation is kept here."),
                          action: ("Ask for a page", { request = DuetPageRequest(kind: .page) }), identifier: "duet-pages-empty") { DuetPageArt() }
        case .failed:
            DuetPlaceNote(title: Text("This list could not be read"), words: Text("Check the connection, then try again."),
                          action: ("Check again", { reload() }), identifier: "duet-pages-failed") { DuetComputerArt(mood: .away) }
        case .offline:
            DuetPlaceNote(title: Text("You are offline"), words: Text("Finished work comes back with the connection."),
                          action: ("Check again", { reload() }), identifier: "duet-pages-offline") { DuetComputerArt(mood: .away) }
        }
    }

    private func reload() {
        let ids = threads
        Task { await model.load(session, threads: ids) }
    }

    private func item(_ entry: LibraryEntry, tile: Bool) -> some View {
        DuetPageItem(entry: entry, tile: tile, thumbs: layout.shows("pagesThumbs", in: .duetPlaceParts),
                     more: layout.shows("pagesMore", in: .duetPlaceParts), zoom: zoom, open: { open(entry) }) { actions(entry) }
    }

    @ViewBuilder private func actions(_ entry: LibraryEntry) -> some View {
        Button { open(entry) } label: { Label("Open", systemImage: "arrow.up.left.and.arrow.down.right") }
        Button { Task { await model.pin(entry, session: session) } } label: {
            Label(entry.pinned ? "Unpin" : "Pin", systemImage: entry.pinned ? "pin.slash" : "pin")
        }
        switch entry {
        case let .file(file):
            if let showInChat { Button { showInChat(file) } label: { Label("Show in chat", systemImage: "bubble.left") } }
            Button { Task { await share(file) } } label: { Label("Share…", systemImage: "square.and.arrow.up") }
        case let .page(page):
            // Only what the server lets this person do with the page: someone
            // else's shared page is theirs to share and to delete.
            if PublishedPagesRules.isMine(page) {
                Button { sharingPage = page } label: { Label("Share…", systemImage: "square.and.arrow.up") }
            }
            if PublishedPagesRules.canDelete(page) {
                Button(role: .destructive) { deleting = page } label: { Label("Delete…", systemImage: "trash") }
            }
        case .artifact: EmptyView()
        }
    }

    private func open(_ entry: LibraryEntry) {
        Haptics.selection()
        switch entry {
        case let .page(page): opened = .page(page)
        case let .file(file): if let owner = file.threadId { opened = .file(file, owner) }
        case .artifact: break
        }
    }

    private func share(_ file: ThreadFile) async {
        guard let owner = file.threadId, let client = session.profileClient else { return }
        do { sharing = IdentifiedURL(url: try DuetFileCopy.write(try await client.threadFileData(threadId: owner, fileId: file.id, preview: false), file, in: shared)) }
        catch { session.actionError = error.localizedDescription }
    }

    // MARK: Templates

    private var templates: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Templates")
                .font(palette.duetFont(16, .semibold))
                .foregroundStyle(palette.textPrimary.color)
                .accessibilityAddTraits(.isHeader)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(DuetTemplate.all) { template in
                        Button {
                            Haptics.selection()
                            request = DuetPageRequest(kind: .page, words: template.ask)
                        } label: { DuetTemplateCard(template: template) }
                            .buttonStyle(DuetPress())
                            .accessibilityIdentifier("duet-template.\(template.id)")
                    }
                }
                .padding(.horizontal, Duet.edge)
            }
            .padding(.horizontal, -Duet.edge)
        }
    }
}

private struct DuetPagesKey: Equatable {
    let threads: [String]
    let live: Bool
    /// A new message may bring a new file.
    let messages: Int
}
