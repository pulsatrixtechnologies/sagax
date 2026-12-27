// A page, open (2026-10-28, the desktop's PageSurface in
// src/components/PageViewer.tsx): the page itself, whole and interactive in
// the app's theme, under a floating row:
//   - top left, a round × that closes it (back to the conversation, at the
//     same place: the conversation stays under the page);
//   - top centre, the title pill: a tap turns it into a field (pencil),
//     Return renames (PATCH /api/pages/:id { title });
//   - top right, « ⋯ » (versions, decline a proposed version, open the
//     shared link) and Share (PageShareSheet), the one place for sharing.
// Over a conversation, its composer floats at the bottom (ChatView); from
// the Library or Settings the page opens alone.
//
// The page is the server's preview wrapper with `bare=1`, the app's theme
// and the place to keep (`y`): its frame reports how far down the reader is
// and a redraw (the bot's newer version, a new theme) starts there again.
// A version that declares capabilities (#3413) gets its broker for each
// drawing: the page's data.read, viewer.get, open and files.download are
// answered with this phone's session, and its strip shows under the row.
import CompanionCore
import SwiftUI

extension Session {
    /// What a page web view draws for this version: the demo's own
    /// document, or the server's preview wrapper with this phone's bearer.
    func pageWebSource(pageId: String, previewPath: String, theme: PageTheme, y: Int) -> PageWebSource? {
        if isDemo, let demo = demoServer { return .html(demo.pageDocument(theme: theme), place: y) }
        guard let client = settingsClient,
              // the person's skin goes with the theme: the page's default theme takes it
              let request = try? client.pagePreviewRequest(path: previewPath, bare: true, theme: theme, y: y,
                                                           skin: ContentTheme.skinParam(Theme.palette.contentTokens)) else { return nil }
        return .request(request)
    }

    var pageApiBase: URL? { settingsClient?.connection.baseURL }

    /// The broker of one drawing of a page version (#3413 lot 8): the
    /// server's preview wrapper only, never the demo's own document.
    func pageCapabilityBroker(pageId: String, version: Int, relay: PageCapRelay,
                              openURL: @escaping (URL) -> Void, opened: @escaping () -> Void,
                              saveFile: @escaping (String, String, Data) -> Void) -> PageCapabilityBroker? {
#if DEBUG
        if isDemo, PageDebugLaunch.capsSample { return PageDebugLaunch.sampleBroker(relay: relay) }
#endif
        guard !isDemo, let client = settingsClient else { return nil }
        let lang = Locale.current.language.languageCode?.identifier == "fr" ? "fr" : "en"
        return PageCapabilityBroker(pageId: pageId, version: version, lang: lang, deps: .init(
            api: { method, path, query, body in try await client.pageCapabilityCall(method, path, query: query, body: body) },
            post: { [weak relay] message in relay?.post(message) },
            openURL: openURL,
            openRef: { [weak self] botId, threadId in
                guard let self, self.state.bot(botId) != nil else { return false }
                if let threadId {
                    Task { _ = await self.openThread(ThreadRef(botId: botId, threadId: threadId, title: ""), shownBotId: nil) }
                } else {
                    self.openBot(id: botId)
                }
                opened()
                return true
            },
            saveFile: saveFile
        ))
    }
}

struct PageSurfaceView: View {
    @Environment(\.themePalette) var themePalette
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    @EnvironmentObject private var session: Session
    let pageId: String
    /// The version to show first; nil: the newest.
    var initialVersion: Int?
    /// The title the card knew, until the page answers.
    var initialTitle = ""
    /// The newest version the conversation names: a newer one is drawn in
    /// place, at the same place.
    var latestVersion: Int?
    let onClose: () -> Void
    /// The page changed (title, sharing) or the version on screen did.
    var onShown: ((PublishedPageSummary?, Int?) -> Void)?
    /// Ask the bot about a selected passage, in place (#4099): the person's
    /// own page over their conversation with its bot, where they can write.
    /// Absent elsewhere (the Library, Settings, a person who only reads).
    var ask: PageAsk?

    @State private var page: PublishedPageSummary?
    @State private var version: Int?
    @State private var previewPath: String?
    @State private var source: PageWebSource?
    @State private var drawID = 0
    @State private var policy = PagesPolicy.default
    @State private var error: String?
    @State private var busy = false
    @State private var draft: String?
    @State private var sharing = false
    @State private var showingVersions = false
    @State private var capabilities: PageCapabilityBroker?
    @State private var relay = PageCapRelay()
    @State private var handedFile: ShareFile?
    // the in-place ask about a selected passage (#4099)
    @State private var selection: PageSelectionUpdate?
    @State private var asking: AskingPassage?
    @State private var selectionRelay = PageSelectionRelay()
    /// The version the person last asked about from the page, what the bot
    /// answered with, and the newest version they sent back with Undo.
    @State private var askedFrom: Int?
    @State private var edited: (from: Int, to: Int)?
    @State private var skipped = 0
    /// The newest version the live stream led to (page.changed, D-20261210-026).
    @State private var followed: Int?
    /// The person typed in the page and did not save it: a new drawing waits.
    @State private var typing = false
    @State private var held = false
    @FocusState private var titleFocused: Bool

    private var theme: PageTheme { Theme.palette.isDark ? .dark : .light }
    private var title: String { page?.title ?? initialTitle }

    var body: some View {
        ZStack(alignment: .top) {
            Theme.bg.ignoresSafeArea()
            Group {
                if let source {
                    VStack(spacing: 0) {
                        if let capabilities { PageCapabilityStrip(broker: capabilities) }
                        PageWebView(source: source, apiBase: session.pageApiBase, drawID: drawID, dark: theme == .dark, onPlace: { y in
                            PagePlaces.shared.remember(pageId, y: y)
                        }, onTyping: { typing = $0 }, capabilities: capabilities, relay: relay,
                        onSelection: ask == nil ? nil : { selection = $0 },
                        askTitle: ask.map { String(localized: "Ask \($0.chat.name)") },
                        onAsk: ask == nil ? nil : { openAsk() },
                        selectionRelay: selectionRelay)
                        .accessibilityIdentifier("page-surface-web")
                        .overlay {
                            if let ask, asking != nil {
                                PageSelectionAskView(
                                    asking: Binding(get: { asking ?? AskingPassage(quote: PageQuote(quote: ""), rect: PageSelectionRect(x: 0, y: 0, w: 0, h: 0)) }, set: { asking = $0 }),
                                    chat: ask.chat, working: ask.working, onSend: { sendAsk(ask) }, onCancel: { closeAsk() })
                            }
                        }
                    }
                    .padding(.top, 52)
                } else if error == nil {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .ignoresSafeArea(.container, edges: .bottom)
            header
            if let ask, let edited, asking == nil {
                PageEditUndoLine(name: ask.chat.name, busy: busy, onUndo: { Task { await undoEdit(edited) } }, onClose: { self.edited = nil })
                    .padding(.top, 58)
                    .padding(.horizontal, 12)
                    .transition(.opacity)
            }
            if held, asking == nil {
                PageUpdatedLine(onReload: { reloadHeld() }, onClose: { held = false })
                    .padding(.top, 58)
                    .padding(.horizontal, 12)
                    .transition(.opacity)
            }
            if let error {
                Text(verbatim: error)
                    .font(Theme.Font.label)
                    .foregroundStyle(Theme.danger)
                    .padding(.horizontal, 16)
                    .padding(.top, 60)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("page-surface-error")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("page-surface-\(pageId)")
        .task(id: pageId) { await load(asked: initialVersion) }
        .task(id: PageViewRules.followedVersion(PageViewRules.newerVersion(shown: version, latest: newest), skipped: skipped)) {
            // the bot changed this page: its new version, at the same place
            guard let newer = PageViewRules.followedVersion(PageViewRules.newerVersion(shown: version, latest: newest), skipped: skipped), page != nil else { return }
            // what the person types in the page is never wiped: the quiet line waits for their tap
            if typing {
                held = true
                return
            }
            // the answer to an ask about a passage: said once, with Undo
            if let from = askedFrom, newer > from {
                askedFrom = nil
                edited = (from, newer)
                if asking != nil { closeAsk() }
            }
            await load(asked: newer)
        }
        .onValueChange(of: ask?.working ?? false) { working in
            // the bot finished: the composer's working line goes
            guard var current = asking, current.sent else { return }
            if working { current.sawWorking = true; asking = current } else if current.sawWorking { closeAsk() }
        }
        .task(id: "\(version ?? 0)") { await loadPreview() }
        .onReceive(NotificationCenter.default.publisher(for: .sagaxPageChanged)) { note in
            guard let change = note.object as? PageChangedFrame, change.pageId == pageId else { return }
            Task { await follow(change) }
        }
        .onValueChange(of: theme) { _ in redraw() }
        .onValueChange(of: scenePhase) { phase in
            // back in the app: the page reads again what it read (no timer)
            if phase == .active { capabilities?.refocused() }
        }
        .themedSheet(item: $handedFile) { file in
            ActivityShareSheet(items: [file.url])
        }
        .themedSheet(isPresented: $sharing) {
            if let page, let version {
                PageShareSheet(page: page, version: version, policy: policy) { next in
                    self.page = next
                    onShown?(next, version)
                }
            }
        }
        .themedSheet(isPresented: $showingVersions) {
            if let page { versionsSheet(page) }
        }
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 8) {
            Button {
                Haptics.selection()
                onClose()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.textPrimary)
                    .frame(width: 40, height: 40)
                    .themeGlass(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text(String(localized: "Close")))
            .accessibilityIdentifier("page-close")
            Spacer(minLength: 0)
            titlePill
                .layoutPriority(1)
            Spacer(minLength: 0)
            if let page { moreMenu(page) }
            Button {
                Haptics.selection()
                sharing = true
            } label: {
                HStack(spacing: 5) {
                    Image(systemName: "square.and.arrow.up").font(.system(size: 13, weight: .semibold))
                    // Duet's reader names its actions by their icon alone
                    if !Theme.isDuet { Text(String(localized: "Share")).font(.system(size: 14, weight: .medium)).lineLimit(1).fixedSize() }
                }
                .foregroundStyle(Theme.textPrimary)
                .padding(.horizontal, Theme.isDuet ? 0 : 12)
                .frame(minWidth: 40)
                .frame(height: 40)
                .themeGlass(Capsule())
            }
            .buttonStyle(.plain)
            .disabled(page == nil || version == nil)
            .accessibilityLabel(Text(String(localized: "Share")))
            .accessibilityIdentifier("page-share")
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
    }

    @ViewBuilder
    private var titlePill: some View {
        if let draft {
            HStack(spacing: 6) {
                PageGlyph(size: 18)
                TextField(String(localized: "Rename the page"), text: Binding(get: { draft }, set: { self.draft = $0 }))
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.textPrimary)
                    .focused($titleFocused)
                    .submitLabel(.done)
                    .onSubmit { Task { await rename() } }
                    .disabled(busy)
                    .accessibilityIdentifier("page-title-field")
                Image(systemName: "pencil").font(.system(size: 12)).foregroundStyle(Theme.textSecondary)
            }
            .padding(.horizontal, 12)
            .frame(height: 40)
            .themeGlass(Capsule())
            .overlay(Capsule().strokeBorder(Theme.accent.opacity(0.6), lineWidth: 1))
            .onValueChange(of: titleFocused) { focused in
                // leaving the field without a change cancels it
                if !focused, PageViewRules.renameTitle(draft: self.draft ?? "", current: title) == nil { self.draft = nil }
            }
        } else {
            Button {
                draft = title
                titleFocused = true
            } label: {
                HStack(spacing: 6) {
                    PageGlyph(size: 18)
                    Text(verbatim: title.isEmpty ? String(localized: "Untitled page") : title)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.textPrimary)
                        .lineLimit(1)
                }
                .padding(.horizontal, 12)
                .frame(height: 40)
                .themeGlass(Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text(String(localized: "Rename the page")))
            .accessibilityValue(Text(verbatim: title))
            .accessibilityIdentifier("page-title")
        }
    }

    private func moreMenu(_ page: PublishedPageSummary) -> some View {
        let shown = page.versions.first { $0.n == version }
        let proposed = shown.map { $0.state == "proposed" && page.currentVersion != $0.n } ?? false
        return Menu {
            if page.versions.count > 1 {
                Button(String(localized: "Versions (\(page.versions.count))"), systemImage: "clock.arrow.circlepath") { showingVersions = true }
            }
            if page.isPublished, let url = page.url, RichBlocks.isSafeHttpUrl(url), let link = URL(string: url) {
                Link(destination: link) { Label(String(localized: "Open in browser"), systemImage: "safari") }
            }
            Button(String(localized: "Reload"), systemImage: "arrow.clockwise") { redraw() }
            Section {
                if proposed, let n = shown?.n {
                    Button(String(localized: "Decline version \(n)"), systemImage: "xmark.circle", role: .destructive) {
                        Task { await step(PageShareStep(method: "POST", path: "/decline", body: ["version": n])) }
                    }
                }
            }
        } label: {
            // AXe reads the Menu's label Button; put the name on the label
            // itself so VoiceOver and UI tests see "More" / page-more.
            Image(systemName: "ellipsis")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.textPrimary)
                .frame(width: 40, height: 40)
                .themeGlass(Circle())
                .accessibilityLabel(Text(String(localized: "More")))
                .accessibilityIdentifier("page-more")
        }
    }

    private func versionsSheet(_ page: PublishedPageSummary) -> some View {
        NavigationStack {
            ThemedList(ink: false) {
                ForEach(page.versions.reversed()) { entry in
                    Button {
                        version = entry.n
                        showingVersions = false
                        onShown?(page, entry.n)
                    } label: {
                        HStack {
                            Image(systemName: "checkmark").opacity(entry.n == version ? 1 : 0)
                            Text(String(localized: "Version \(entry.n)")).foregroundStyle(Theme.textPrimary)
                            Spacer()
                            if page.currentVersion == entry.n, page.status == "published" {
                                Text(String(localized: "Published")).foregroundStyle(Theme.success)
                            } else if entry.state == "declined" {
                                Text(String(localized: "Declined")).foregroundStyle(Theme.textTertiary)
                            }
                        }
                        .font(Theme.Font.body)
                    }
                    .accessibilityIdentifier("page-version-\(entry.n)")
                }
            }
            .navigationTitle(String(localized: "Versions (\(page.versions.count))"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(String(localized: "Close")) { showingVersions = false } }
            }
        }
        .presentationDetents([.medium])
    }

    // MARK: Loading

    private func load(asked: Int?) async {
        guard let client = session.settingsClient else {
            error = String(localized: "Sagax is not connected.")
            return
        }
        policy = await client.pagesPolicy()
        do {
            let next = try await client.publishedPage(id: pageId)
            page = next
            let shown = PageViewRules.versionToShow(page: next, asked: asked ?? version)
            version = shown
            error = nil
            onShown?(next, shown)
#if DEBUG
            if PageDebugLaunch.opensShare, asked == initialVersion {
                try? await Task.sleep(nanoseconds: 1_500_000_000)
                sharing = true
            }
#endif
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func loadPreview() async {
        guard let version, let client = session.settingsClient else { return }
        do {
            let preview = try await client.pageVersionPreview(id: pageId, version: version)
            previewPath = preview.previewPath
            redraw()
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Draw the page again (a new version, the theme), at the reader's place.
    private func redraw() {
        guard let previewPath else { return }
        drawID += 1
        typing = false
        // one broker per drawing, like the desktop's: what the frame received starts over
        capabilities = version.flatMap { shown in
            session.pageCapabilityBroker(pageId: pageId, version: shown, relay: relay,
                                         openURL: { url in openURL(url) },
                                         opened: { onClose() },
                                         saveFile: { name, _, bytes in hand(name: name, bytes: bytes) })
        }
        source = session.pageWebSource(pageId: pageId, previewPath: previewPath, theme: theme, y: PagePlaces.shared.place(pageId))
    }

    // MARK: Live updates (page.changed, D-20261210-026)

    /// The newest version this view knows of: the conversation's or the live stream's.
    private var newest: Int? {
        let known = max(latestVersion ?? 0, followed ?? 0)
        return known > 0 ? known : nil
    }

    /// A page.changed frame for this page: a new version is asked again with
    /// this phone's rights and drawn; new data goes into the frame when it
    /// watches it, else the page is drawn again at the same place.
    private func follow(_ change: PageChangedFrame) async {
        if change.change == .version {
            guard let client = session.settingsClient, let next = try? await client.publishedPage(id: pageId) else { return }
            page = next
            followed = next.versions.last?.n
            onShown?(next, version)
            return
        }
        let sources = change.sources ?? capabilities?.state.caps?.data ?? []
        let taken = sources.map { capabilities?.dataChanged($0) ?? false }
        if PageViewRules.dataStaysInPlace(taken: taken, connectors: change.connectors) { return }
        if typing { held = true } else { redraw() }
    }

    /// The quiet line's Reload: the newest version, or the same one drawn again.
    private func reloadHeld() {
        held = false
        typing = false
        if let newer = PageViewRules.followedVersion(PageViewRules.newerVersion(shown: version, latest: newest), skipped: skipped) {
            Task { await load(asked: newer) }
        } else {
            redraw()
        }
    }

    // MARK: Ask about a passage

    /// "Ask <bot>" in the selection's edit menu: the composer opens at the
    /// passage the frame last reported.
    private func openAsk() {
        guard ask != nil, case let .selected(quote, rect)? = selection else { return }
        edited = nil
        asking = AskingPassage(quote: quote, rect: rect)
    }

    /// Put the composer away and drop the selection in the page.
    private func closeAsk() {
        asking = nil
        selection = nil
        selectionRelay.request(nil)
    }

    /// Send is the person's ordinary message about the page and the passage.
    private func sendAsk(_ ask: PageAsk) {
        guard var current = asking, !current.sent else { return }
        let words = current.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { return }
        askedFrom = version
        edited = nil
        ask.send(words, PageContextRef(pageId: pageId, title: title, version: version, selection: current.quote))
        current.sent = true
        current.sawWorking = ask.working
        asking = current
    }

    /// Undo of the bot's edit: the version asked about again; the bot's
    /// version stays in the page's list.
    private func undoEdit(_ edit: (from: Int, to: Int)) async {
        guard let page, let client = session.settingsClient else { return }
        skipped = max(skipped, edit.to, latestVersion ?? 0)
        busy = true
        defer { busy = false }
        do {
            var next = page
            for step in PageViewRules.undoSteps(page: page, from: edit.from, to: edit.to) {
                next = try await client.pageStep(id: pageId, step)
            }
            self.page = next
            version = edit.from
            edited = nil
            error = nil
            onShown?(next, edit.from)
        } catch {
            self.error = error.localizedDescription
        }
    }

    // MARK: Actions

    /// files.download: the file the page hands over, through the share sheet
    /// (Save to Files, AirDrop, another app).
    private func hand(name: String, bytes: Data) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("page-files", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let file = folder.appendingPathComponent(name)
            try bytes.write(to: file, options: .atomic)
            handedFile = ShareFile(url: file)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func rename() async {
        guard let next = PageViewRules.renameTitle(draft: draft ?? "", current: title) else {
            draft = nil
            return
        }
        guard let client = session.settingsClient else { return }
        busy = true
        defer { busy = false }
        do {
            let renamed = try await client.renamePage(id: pageId, title: next)
            page = renamed
            draft = nil
            error = nil
            onShown?(renamed, version)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func step(_ step: PageShareStep) async {
        guard let client = session.settingsClient else { return }
        busy = true
        defer { busy = false }
        do {
            let next = try await client.pageStep(id: pageId, step)
            page = next
            error = nil
            onShown?(next, version)
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// The page over anything else (the Library, Settings): the same surface,
/// full screen, without a composer.
struct PageFullScreen: View {
    let pageId: String
    var version: Int?
    var title = ""
    var onChange: ((PublishedPageSummary) -> Void)?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        PageSurfaceView(pageId: pageId, initialVersion: version, initialTitle: title, onClose: { dismiss() }) { page, _ in
            if let page { onChange?(page) }
        }
    }
}
