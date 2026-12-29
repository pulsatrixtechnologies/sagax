// One task on its own page: its name and where it stands at the top, the tick
// that finishes it, the part of the conversation it covers, what the bot needs
// from the person at the end of it, and a bar to answer. The rows are the
// conversation's own (`MessageRow`): a draft, a request or a question is the
// same card here and there, answered in either place.
import CompanionCore
import PhotosUI
import SwiftUI

struct DuetTaskPage: View {
    @ObservedObject var session: Session
    @ObservedObject var model: DuetTasksModel
    /// The task as it was when it was opened.
    let start: DuetTask
    /// Leaves the page when it stands over its place; nil on a navigation
    /// stack, where the page is popped.
    var close: (() -> Void)?

    @Environment(\.themePalette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    @ObservedObject private var toolCalls = ToolCallsSetting.shared
    @StateObject private var dictation = SpeechDictation()

    @State private var text = ""
    @State private var attachments: [PendingMessageAttachment] = []
    @State private var photos: [PhotosPickerItem] = []
    @State private var pickingPhotos = false
    @State private var pickingFiles = false
    @State private var sending = false
    @State private var problem: String?
    @State private var removing: BotTodo?
    @State private var customizing = false
    @State private var document: DuetTaskDocument?
    @State private var record: RecordSheetItem?
    @State private var loading = true
    @State private var atEnd = true
    /// The page has just opened: cards that grow as they are read keep its end in view.
    @State private var settling = true
    /// What had been said when the person left the end.
    @State private var seen = 0
    @FocusState private var typing: Bool

    private static let end = "duet-task-end"
    private var layout: UILayout { prefs.uiLayout }

    /// The task as it is now. Work that only the phone saw (a request, an
    /// answer to read) leaves the list once dealt with: its page stays, done.
    private var task: DuetTask {
        if let live = model.tasks(session).first(where: { $0.id == start.id }) { return live }
        var last = start
        if start.todo == nil { last.status = chat.map(\.busy) == true ? .working : .done }
        return last
    }

    private var chat: Chat? { DuetTasksModel.chat(of: start, session) }

    var body: some View {
        let task = task, chat = chat
        let inMain = task.botId.map { session.state.duetMains[$0] == task.threadId } ?? false
        let messages = chat.map { DuetTasks.messages(session.visibleTranscript(forThread: $0.threadId), of: task, inMain: inMain) } ?? []
        let updates = DuetTasks.updates(messages)
        let writes = chat.map { session.account?.canWrite(in: $0.threadId) != false } ?? false
        ScrollViewReader { proxy in
            GeometryReader { screen in
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        if let chat, !messages.isEmpty { thread(messages, chat, proxy) }
                        else if loading, chat != nil { ProgressView().frame(maxWidth: .infinity).padding(.top, 80) }
                        else { story(task) }
                        if let page = task.document, layout.shows("taskDocument", in: .duetTaskParts) {
                            Button { document = page } label: { DuetTaskPaper(document: page) }
                                .buttonStyle(DuetPress())
                                .padding(.top, 14)
                                .accessibilityLabel(Text(verbatim: page.title))
                                .accessibilityIdentifier("duet-task-page-document")
                        }
                        if task.status == .working, chat?.busy == true {
                            DuetWorkingPill(words: Text("Working…")).padding(.top, 17)
                        }
                        need(task, chat: chat, messages: messages, writes: writes)
                        // the room the field takes is part of the end: what is
                        // scrolled to stands over the field, never behind it
                        Color.clear.frame(height: writes ? DuetBarMetrics.field + 42 + 24 : 60).id(Self.end)
                    }
                    .padding(.horizontal, Duet.edge)
                    .padding(.top, Duet.headerHeight + 18)
                    .frame(maxWidth: .infinity, minHeight: screen.size.height, alignment: .top)
                }
                .scrollAnchorCompat(.bottom)
                // a request is answered in the thread only where the person may write
                .environment(\.inlineApprovalVisibility, writes ? { _, _ in } : nil)
                .scrollDismissesKeyboard(.interactively)
                .modifier(DuetScrollPlace { place in
                    if settling {
                        if place.left > 1 { proxy.scrollTo(Self.end, anchor: .bottom) }
                    }
                    let near = place.left < 60
                    guard near != atEnd else { return }
                    seen = updates
                    withAnimation(.snappy(duration: 0.22)) { atEnd = near }
                })
            }
            .overlay(alignment: .bottom) {
                VStack(alignment: .trailing, spacing: 14) {
                    if !atEnd, layout.shows("taskPageJump", in: .duetTaskParts) {
                        jump(max(0, updates - seen)) { withAnimation(motion) { proxy.scrollTo(Self.end, anchor: .bottom) } }
                    }
                    if writes, let chat {
                        reply(task, chat, inMain: inMain, proxy)
                            // under the field alone: what stands over it stays clear
                            .background { DuetPageFoot().padding(.horizontal, -Duet.edge).padding(.bottom, typing ? -8 : -42) }
                    }
                }
                .padding(.horizontal, typing ? 8 : Duet.edge)
                .padding(.bottom, typing ? 8 : 42)
                .animation(.snappy(duration: 0.25), value: typing)
            }
            .onValueChange(of: messages.last?.id) { _ in
                guard atEnd else { return }
                withAnimation(motion) { proxy.scrollTo(Self.end, anchor: .bottom) }
            }
            .onValueChange(of: typing) { up in
                guard up, atEnd else { return }
                Task {
                    try? await Task.sleep(nanoseconds: 280_000_000)
                    withAnimation(motion) { proxy.scrollTo(Self.end, anchor: .bottom) }
                }
            }
        }
        .overlay(alignment: .top) { header(task, updates: updates) }
        .background(palette.bg.color.ignoresSafeArea())
        .background { if close == nil { SwipeBackBridge() } }
        .ignoresSafeArea(.container, edges: .bottom)
        .toolbar(.hidden, for: .navigationBar)
        .task(id: start.threadId) {
            if let thread = start.threadId { await session.loadThreadIfNeeded(thread) }
            loading = false
            try? await Task.sleep(nanoseconds: 900_000_000)
            settling = false
        }
        .onDisappear { dictation.stop() }
        .photosPicker(isPresented: $pickingPhotos, selection: $photos, maxSelectionCount: AttachmentPolicy.maximumItems, matching: .images)
        .onValueChange(of: photos) { if !$0.isEmpty { Task { await takePhotos() } } }
        .fileImporter(isPresented: $pickingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { takeFiles($0) }
        .themedFullScreenCover(item: $document) { PageFullScreen(pageId: $0.id, title: $0.title).environmentObject(session) }
        .themedSheet(item: $record) { RecordCardSheet(start: $0).environmentObject(session).presentationDetents([.medium, .large]) }
        .themedSheet(isPresented: $customizing) {
            NavigationStack { UILayoutEditor(zones: UILayout.Zone.duetTasks) { customizing = false } }.environmentObject(session)
        }
        .themedConfirmation(Text("Remove this task?"), isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing) { todo in
            Button(String(localized: "Remove"), role: .destructive) {
                Task { if await model.perform(.remove, on: todo, session) { leave() } }
            }
            Button(String(localized: "Cancel"), role: .cancel) {}
        } message: { Text(verbatim: $0.title) }
        .environmentObject(session)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("duet-task-page")
    }

    private var motion: Animation { reduceMotion ? .easeInOut(duration: 0.2) : .spring(response: 0.4, dampingFraction: 0.9) }

    private func leave() {
        typing = false
        if let close { close() } else { dismiss() }
    }

    // MARK: Header

    private func header(_ task: DuetTask, updates: Int) -> some View {
        HStack(spacing: 12) {
            round("chevron.left", label: Text("Back"), id: "duet-task-back") { leave() }
            Menu {
                DuetTaskMoves(task: task, session: session, model: model, remove: { removing = $0 })
                Section { Button(String(localized: "Customize"), systemImage: "slider.horizontal.3") { customizing = true } }
            } label: {
                HStack(spacing: 8) {
                    if layout.shows("taskPageIcon", in: .duetTaskParts) { mark }
                    VStack(alignment: .leading, spacing: 2) {
                        DuetFadedLine(text: Text(verbatim: task.title)).font(palette.duetFont(13.5, .semibold)).foregroundStyle(palette.textPrimary.color)
                        DuetFadedLine(text: standing(task, updates)).font(palette.duetFont(12.5)).foregroundStyle(palette.textSecondary.color)
                    }
                }
                .padding(.leading, 16).padding(.trailing, 22)
                .frame(maxWidth: .infinity).frame(height: Duet.menuButton)
                .contentShape(Capsule())
            }
            .menuOrder(.fixed)
            .buttonStyle(DuetPress())
            .duetGlass(Capsule())
            .accessibilityLabel(Text(verbatim: "\(task.title), \(DuetTaskWords.state(task.status))"))
            .accessibilityHint(Text("More actions"))
            .accessibilityIdentifier("duet-task-title")
            if let tick = task.tick, layout.shows("taskPageTick", in: .duetTaskParts) {
                round(tick == .reopen ? "arrow.counterclockwise" : "checkmark",
                      label: tick == .reopen ? Text("Reopen") : tick == .read ? Text("duetTasks.read") : Text("Mark done"), id: "duet-task-tick") {
                    Task { if await model.tick(task, session), tick != .reopen { leave() } }
                }
                .disabled(task.todo.map { model.busy.contains($0.id) } ?? false)
            }
        }
        .frame(height: Duet.round)
        .padding(.horizontal, Duet.edge)
        .padding(.top, Duet.headerTop)
        .background(alignment: .top) {
            // the thread stays readable under the glass, and leaves under the clock
            LinearGradient(stops: [
                .init(color: palette.bg.color.opacity(0.92), location: 0), .init(color: palette.bg.color.opacity(0.72), location: 0.42),
                .init(color: palette.bg.color.opacity(0), location: 1),
            ], startPoint: .top, endPoint: .bottom)
                .padding(.bottom, -14)
                .ignoresSafeArea()
                .allowsHitTesting(false)
        }
    }

    private func standing(_ task: DuetTask, _ updates: Int) -> Text {
        let state = Text(verbatim: DuetTaskWords.state(task.status)).foregroundColor(task.status.color(palette))
        return updates == 0 ? state : state + Text(verbatim: " · " + String(localized: "duetTasks.updates \(updates)"))
    }

    /// A page with a few lines: a task's own mark.
    private var mark: some View {
        VStack(alignment: .leading, spacing: 3.4) {
            Capsule().fill(palette.textPrimary.color).frame(width: 8, height: 1.8)
            Capsule().fill(palette.textTertiary.color).frame(width: 12.5, height: 1.5)
            Capsule().fill(palette.textTertiary.color).frame(width: 9.5, height: 1.5)
        }
        .frame(width: 26, height: 26)
        .background(palette.bg.color, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(palette.hairline.color, lineWidth: 0.8) }
        .accessibilityHidden(true)
    }

    private func round(_ symbol: String, label: Text, id: String, action: @escaping () -> Void) -> some View {
        Button {
            Haptics.selection()
            action()
        } label: {
            Image(systemName: symbol).font(.system(size: 18)).foregroundStyle(palette.textPrimary.color)
                .frame(width: Duet.menuButton, height: Duet.menuButton).contentShape(Circle())
        }
        .buttonStyle(DuetPress())
        .duetGlass(Circle())
        .accessibilityLabel(label)
        .accessibilityIdentifier(id)
    }

    // MARK: The thread

    @ViewBuilder
    private func thread(_ messages: [Message], _ chat: Chat, _ proxy: ScrollViewProxy) -> some View {
        let rows = transcriptRows(messages, detail: toolCalls.detail, showThreads: false, threadBotId: chat.isBot ? chat.id : "", hidesPreSendRefusals: chat.isBot)
        let context = session.rowContext(forThread: chat.threadId)
        LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                if index == 0 || row.at - rows[index - 1].endAt > 30 * 60 * 1000 {
                    DuetDateLine(date: row.head.date, first: index == 0)
                } else {
                    Color.clear.frame(height: DuetThread.gap(after: rows[index - 1], before: row))
                }
                switch row {
                case let .message(message):
                    MessageRow(chat: chat, message: message, endsRun: true, openLink: follow, rowContext: context).equatable()
                case let .activityRun(run):
                    StepRunRow(run: run, chat: chat, openLink: follow, scrollToMessage: { proxy.scrollTo($0, anchor: .center) }, rowContext: context)
                case let .voiceCall(card):
                    VoiceCallCard(chat: chat, card: card, forceOpen: false, live: session.streamingStore)
                case let .incoming(line):
                    IncomingLineView(line: line)
                }
            }
        }
    }

    private func follow(_ url: URL, _ message: Message) -> OpenURLAction.Result {
        if let ref = RecordLinks.parse(url.absoluteString) {
            record = RecordSheetItem(ref: ref, label: RecordLinks.label(of: url.absoluteString, in: message.recordText), sourceMessageID: message.id)
            return .handled
        }
        if let ref = ThreadRefs.parse(url.absoluteString) {
            session.openChat(threadId: ref.threadId)
            return .handled
        }
        if case let .web(address)? = LocalMessageLink.resolve(url) { return .systemAction(address) }
        problem = String(localized: "This link can't be opened securely.")
        return .handled
    }

    /// A task whose conversation is not on this phone: what its list knows.
    private func story(_ task: DuetTask) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            DuetDateLine(date: Date(timeIntervalSince1970: (task.todo?.createdAt ?? task.at) / 1000), first: true)
            if let note = task.todo?.noteText ?? (task.summary.isEmpty ? nil : task.summary), task.status != .needsInput {
                CardMarkdown(source: note)
                    .font(Theme.Font.body).foregroundStyle(palette.bubbleAssistantText.color)
                    .padding(.horizontal, 14).padding(.vertical, 13)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(palette.bubbleAssistant.color, in: RoundedRectangle(cornerRadius: DuetThread.cardRadius, style: .continuous))
            }
            ForEach(Array((task.todo?.history ?? []).enumerated()), id: \.offset) { _, event in
                Text(verbatim: BotTodoWording.historyLine(event))
                    .font(palette.duetFont(13)).foregroundStyle(palette.textTertiary.color)
                    .padding(.leading, 14)
            }
        }
        .accessibilityIdentifier("duet-task-story")
    }

    // MARK: What it needs

    /// A request or a question is its own card in the thread. A task the bot
    /// only marked as waiting says here what it waits for.
    @ViewBuilder
    private func need(_ task: DuetTask, chat: Chat?, messages: [Message], writes: Bool) -> some View {
        let asked = messages.contains { $0.card?.isPending == true }
        if let todo = task.todo, todo.state == .waiting, !asked {
            DuetWaitCard {
                Text("duetTasks.needsAnswer").font(palette.duetFont(15.5, .semibold)).foregroundStyle(palette.attentionText.color)
                    .accessibilityAddTraits(.isHeader)
                if let note = todo.noteText {
                    CardMarkdown(source: note).font(palette.duetFont(15)).foregroundStyle(palette.attentionText.color)
                        .padding(.top, 7)
                        .accessibilityIdentifier("duet-task-need")
                }
                if writes {
                    HStack(spacing: 12) {
                        DuetButton(title: Text("duetTasks.resume"), height: 42) { Task { await model.perform(.resume, on: todo, session) } }
                            .accessibilityIdentifier("duet-task-resume")
                        DuetButton(title: Text("Answer"), filled: true, height: 42) { typing = true }
                            .accessibilityIdentifier("duet-task-answer")
                    }
                    .disabled(model.busy.contains(todo.id))
                    .padding(.top, 18)
                }
            }
            .padding(.top, 17)
            .transition(.opacity)
        }
    }

    private func jump(_ count: Int, action: @escaping () -> Void) -> some View {
        DuetJumpButton(action: action)
            .overlay(alignment: .topTrailing) {
                if count > 0 {
                    Text(verbatim: "\(count)").font(palette.duetFont(11.5, .semibold)).foregroundStyle(.white)
                        .frame(minWidth: 18, minHeight: 18)
                        .background(palette.unreadDot.color, in: Capsule())
                        .allowsHitTesting(false)
                }
            }
    }

    // MARK: Answering

    private func reply(_ task: DuetTask, _ chat: Chat, inMain: Bool, _ proxy: ScrollViewProxy) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let line = problem ?? model.problem {
                Text(verbatim: line).font(palette.duetFont(13.5)).foregroundStyle(palette.danger.readable(on: palette.bg).color)
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(palette.bg.color, in: Capsule())
            }
            if !attachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) { ForEach(attachments) { chip($0) } }
                }
            }
            DuetTaskField(
                text: $text, prompt: String(localized: "duetTasks.reply"), focused: $typing, dictation: dictation,
                showsMic: layout.shows("taskPageMic", in: .duetTaskParts), busy: sending, ready: !attachments.isEmpty, id: "duet-task-reply",
                ears: { @MainActor in await session.dictationEars(for: chat) },
                submit: { send(task, chat, inMain: inMain, proxy) }
            ) {
                if layout.shows("taskPagePlus", in: .duetTaskParts) {
                    Menu {
                        Button(String(localized: "Photo Library"), systemImage: "photo") { pickingPhotos = true }
                        Button(String(localized: "Choose File"), systemImage: "doc") { pickingFiles = true }
                    } label: {
                        Image(systemName: "plus").font(.system(size: 20)).foregroundStyle(palette.textPrimary.color)
                            .frame(width: 49, height: DuetBarMetrics.field).contentShape(Rectangle())
                    }
                    .menuOrder(.fixed)
                    .disabled(sending)
                    .accessibilityLabel(Text("More"))
                    .accessibilityIdentifier("duet-task-plus")
                } else {
                    Color.clear.frame(width: 21, height: 1)
                }
            }
        }
    }

    private func chip(_ item: PendingMessageAttachment) -> some View {
        HStack(spacing: 6) {
            Image(systemName: item.kind == .image ? "photo" : "doc").font(.system(size: 13))
            Text(verbatim: item.name).font(palette.duetFont(13.5)).lineLimit(1)
            Button { attachments.removeAll { $0.id == item.id } } label: {
                Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)).frame(width: 30, height: 36).contentShape(Rectangle())
            }
            .accessibilityLabel(Text("Remove"))
        }
        .foregroundStyle(palette.textPrimary.color)
        .padding(.leading, 12)
        .background(palette.card.color, in: Capsule())
    }

    /// In the main conversation the words name the task, or the bot could not
    /// tell which one they answer. A task that waited goes on.
    private func send(_ task: DuetTask, _ chat: Chat, inMain: Bool, _ proxy: ScrollViewProxy) {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines), files = attachments
        guard !sending, !words.isEmpty || !files.isEmpty else { return }
        sending = true
        problem = nil
        Task {
            defer { sending = false }
            let prefix = inMain && task.todo != nil ? task.todo.map(BotTodoWording.answerDraft) ?? "" : ""
            guard await session.send(text: prefix + words, attachments: files, to: chat, options: DuetTasksModel.options(typed: true)) else {
                problem = String(localized: "duetTasks.problem.send")
                return
            }
            text = ""
            attachments = []
            typing = false
            if let todo = task.todo, todo.state == .waiting { await model.perform(.resume, on: todo, session) }
            withAnimation(motion) { proxy.scrollTo(Self.end, anchor: .bottom) }
        }
    }

    private func takePhotos() async {
        let picked = photos
        photos = []
        for item in picked {
            // read as the message bar reads it: same types, same limits
            guard let media = try? await item.loadTransferable(type: PickedAttachmentMedia.self) else {
                problem = String(localized: "duetTasks.problem.file")
                continue
            }
            take([media.attachment])
        }
    }

    private func takeFiles(_ result: Result<[URL], Error>) {
        guard case let .success(urls) = result, !urls.isEmpty else { return }
        Task {
            do {
                take(try await AttachmentSource.read(urls.map(AttachmentSource.picked), existing: attachments, sharedHost: session.surfaceGate.organization))
            } catch { problem = error.localizedDescription }
        }
    }

    private func take(_ files: [PendingMessageAttachment]) {
        do {
            try AttachmentPolicy.validate(attachments + files, sharedHost: session.surfaceGate.organization)
            attachments += files
        } catch { problem = error.localizedDescription }
    }
}
