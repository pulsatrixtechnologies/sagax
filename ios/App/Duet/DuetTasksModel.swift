// What the Tasks place reads: the list each bot keeps for the person
// (`/api/bots/:id/task-list`), the pages those tasks produced, and what the
// conversations do now (the session's state). `DuetTasks` joins them.
import CompanionCore
import os
import SwiftUI

private let log = Logger(subsystem: "ca.pulsatrix.sagax", category: "duet-tasks")

@MainActor
final class DuetTasksModel: ObservableObject {
    enum Phase: Equatable { case loading, ready, offline, failed }

    /// A bot's proposal the person has not answered.
    struct Suggestion: Identifiable, Equatable {
        let id: String
        let bot: Bot
        let threadId: String
        let title: String
        let detail: String
        let card: OptionCard
        /// Its yes turns on more than the row says: it is read in the
        /// conversation first.
        var readFirst: Bool { ProactiveProposalRules.isChoice(card) }
    }

    @Published private(set) var phase: Phase = .loading
    @Published private(set) var todos: [String: [BotTodo]] = [:]
    @Published private(set) var documents: [DuetTaskDocument] = []
    /// Rows with a request on its way.
    @Published private(set) var busy: Set<String> = []
    @Published private(set) var adding = false
    /// One line over the bar that adds a task.
    @Published var problem: String?

    /// The last lists read, by connection: coming back to the place draws
    /// them at once, then reads again.
    private static var kept: [String: (todos: [String: [BotTodo]], documents: [DuetTaskDocument])] = [:]
    private var connection: String?
    private var retry: Task<Void, Never>?
    private var failures = 0
    private let fixture: DuetTasksFixture?

    init(fixture: DuetTasksFixture? = nil) {
        self.fixture = fixture
        if let fixture {
            phase = fixture.phase
            todos = Dictionary(grouping: fixture.todos, by: \.botId)
            documents = fixture.documents
        }
    }

    // MARK: What the page draws

    func tasks(_ session: Session) -> [DuetTask] {
        if let fixture { return DuetTasks.tasks(todos: todos.values.flatMap { $0 }, live: fixture.live, documents: documents) }
        let shown = Set(session.state.bots.filter { $0.hidden != true }.map(\.id))
        return DuetTasks.tasks(
            todos: todos.filter { shown.contains($0.key) }.values.flatMap { $0 },
            live: session.state.duetLiveWork, documents: documents, mains: session.state.duetMains
        )
    }

    func suggestions(_ session: Session) -> [Suggestion] {
        if let fixture { return fixture.suggestions(session) }
        return session.state.bots.filter { $0.hidden != true }.flatMap { bot -> [Suggestion] in
            let threads = Set([bot.threadId] + (bot.tasks ?? []).map(\.threadId))
            return threads.flatMap { thread in
                session.visibleTranscript(forThread: thread).compactMap { message -> Suggestion? in
                    guard let card = message.card, ProactiveProposalRules.isProposal(card), card.answered == nil,
                          card.dismissed != true, card.expired != true else { return nil }
                    return Suggestion(id: message.id, bot: bot, threadId: thread, title: PlainText.from(markdown: card.title),
                                      detail: PlainText.from(markdown: card.subtitle), card: card)
                }
            }
        }
        .sorted { $0.id < $1.id }
    }

    // MARK: Reading

    /// Every bot's list. The Primary Bot's decides whether the place has
    /// something to say; another one that cannot be read keeps its last rows.
    func load(_ session: Session) async {
        guard fixture == nil else { return }
        let key = "\(session.connection?.id ?? "")|\(session.account?.principalId ?? session.account?.id ?? "")"
        if connection != key {
            connection = key
            failures = 0
            let last = Self.kept[key]
            todos = last?.todos ?? [:]
            documents = last?.documents ?? []
            phase = last == nil ? .loading : .ready
        }
        retry?.cancel()
        guard let client = session.settingsClient else { phase = todos.isEmpty ? .offline : .ready; return }
        let primary = DuetGate.shared.primary(session).bot?.id
        let ids = session.state.bots.filter { $0.hidden != true }.map(\.id).sorted { a, _ in a == primary }
        guard !ids.isEmpty else {
            if case .offline = session.status { phase = .offline }
            return
        }
        var next = todos.filter { ids.contains($0.key) }
        var refused: Error?
        // four at a time: a team can have many bots
        for start in stride(from: 0, to: ids.count, by: 4) {
            let part = ids[start..<min(start + 4, ids.count)]
            let answers = await withTaskGroup(of: (String, Result<[BotTodo], Error>).self) { group in
                for id in part {
                    group.addTask {
                        do { return (id, .success(try await client.botTodos(botId: id))) } catch { return (id, .failure(error)) }
                    }
                }
                var all: [(String, Result<[BotTodo], Error>)] = []
                for await answer in group { all.append(answer) }
                return all
            }
            guard !Task.isCancelled, connection == key else { return }
            for (id, answer) in answers {
                switch answer {
                case let .success(list): next[id] = list
                case let .failure(error):
                    switch BotTodoList.outcome(of: error) {
                    case .loaded, .needsUpdate:
                        // an older server keeps no list: what is live still shows
                        next[id] = []
                    case .failed:
                        log.error("The task list of \(id, privacy: .public) could not be read: \(String(describing: error), privacy: .public)")
                        if id == ids.first { refused = error }
                    }
                }
            }
            // the Primary Bot's rows do not wait for the others
            if start == 0, refused == nil, phase == .loading { settle(next) }
        }
        settle(next)
        if refused != nil {
            var isOffline = false
            if case .offline = session.status { isOffline = true }
            phase = isOffline ? .offline : .failed
            let delay = BotTodoList.retryDelay(attempt: failures)
            failures += 1
            retry = Task { [weak self, weak session] in
                try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
                guard !Task.isCancelled, let self, let session else { return }
                await self.load(session)
            }
            return
        }
        failures = 0
        let pages = (try? await client.pageCatalog()).flatMap { $0 }
        let found: [PublishedPageSummary]
        if let pages { found = pages } else { found = (try? await client.publishedPages()) ?? [] }
        guard !Task.isCancelled, connection == key else { return }
        let mine = PublishedPagesRules.myPages(found, me: session.account?.principalId).map(DuetTaskDocument.init)
        if mine != documents { documents = mine }
        Self.kept[key] = (todos, documents)
    }

    private func settle(_ next: [String: [BotTodo]]) {
        if next != todos { withAnimation(.snappy(duration: 0.3)) { todos = next } }
        if phase != .ready { withAnimation(.easeOut(duration: 0.2)) { phase = .ready } }
    }

    func stop() { retry?.cancel() }

    // MARK: Moves

    @discardableResult
    func perform(_ action: BotTodoAction, on todo: BotTodo, _ session: Session) async -> Bool {
        guard fixture == nil, let client = session.settingsClient, !busy.contains(todo.id) else { return false }
        busy.insert(todo.id)
        defer { busy.remove(todo.id) }
        do {
            try await client.act(action, onBotTodo: todo.id, botId: todo.botId)
            Haptics.success()
        } catch {
            // gone meanwhile (404) is not a failure: the list says so
            guard case .loaded = BotTodoList.outcome(of: error) else {
                problem = String(localized: "duetTasks.problem.move")
                return false
            }
        }
        await load(session)
        return true
    }

    /// The tick of a task's page.
    func tick(_ task: DuetTask, _ session: Session) async -> Bool {
        switch task.tick {
        case .complete: return await perform(.complete, on: task.todo!, session)
        case .reopen: return await perform(.reopen, on: task.todo!, session)
        case .read:
            guard let chat = Self.chat(of: task, session) else { return false }
            await session.markRead(chat)
            return true
        case nil: return false
        }
    }

    /// A task written by the person: listed on the bot, then asked for in its
    /// conversation, so the work starts now. False leaves the words in the bar.
    func add(_ text: String, to bot: Bot, _ session: Session) async -> Bool {
        guard fixture == nil, !adding, let title = DuetTasks.title(from: text), let client = session.settingsClient,
              let target = bot.projected(forThread: session.state.duetMains[bot.id] ?? bot.threadId) else {
            problem = String(localized: "duetTasks.problem.start")
            return false
        }
        adding = true
        problem = nil
        defer { adding = false }
        var made: BotTodo?
        do {
            made = try await client.addBotTodo(botId: bot.id, title: title)
        } catch {
            // an older server keeps no list: the words alone still start the work
            guard case .needsUpdate = BotTodoList.outcome(of: error) else {
                problem = String(localized: "duetTasks.problem.start")
                return false
            }
        }
        if let made { withAnimation(.snappy(duration: 0.35)) { todos[bot.id, default: []].append(made) } }
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let request = made == nil ? words : String(localized: "duetTasks.request \(words)")
        let sent = await session.send(text: request, attachments: [], to: .bot(target), options: Self.options(typed: true))
        guard sent else {
            if let made {
                withAnimation(.snappy(duration: 0.35)) { todos[bot.id]?.removeAll { $0.id == made.id } }
                try? await client.act(.remove, onBotTodo: made.id, botId: bot.id)
            }
            problem = String(localized: "duetTasks.problem.start")
            return false
        }
        await load(session)
        return true
    }

    func start(_ suggestion: Suggestion, _ session: Session) async {
        guard fixture == nil, !busy.contains(suggestion.id), let yes = suggestion.card.options.first,
              let bot = suggestion.bot.projected(forThread: suggestion.threadId) else { return }
        busy.insert(suggestion.id)
        defer { busy.remove(suggestion.id) }
        if await !session.answer(chat: .bot(bot), card: suggestion.card, choice: yes) {
            problem = String(localized: "duetTasks.problem.start")
        }
    }

    static func options(typed: Bool) -> SendOptions {
        var options = SendOptions()
        options.singleStream = !SidebarPrefsModel.shared.showThreads
        options.typed = typed
        return options
    }

    /// The conversation a task is worked on in, as the phone has it now.
    static func chat(of task: DuetTask, _ session: Session) -> Chat? {
        guard let thread = task.threadId else { return nil }
        if let id = task.botId, let bot = session.state.bot(id) { return bot.projected(forThread: thread).map(Chat.bot) }
        return session.state.rooms.first { $0.threadId == thread }.map(Chat.room)
    }
}

/// Made-up tasks for the SwiftUI preview and for a screen pass.
struct DuetTasksFixture {
    var phase: DuetTasksModel.Phase = .ready
    var todos: [BotTodo] = []
    var live: [DuetLiveWork] = []
    var documents: [DuetTaskDocument] = []
    var suggestion: (title: String, detail: String)?

    @MainActor func suggestions(_ session: Session) -> [DuetTasksModel.Suggestion] {
        // the card has no initializer of its own: it always comes from the wire
        guard let suggestion, let bot = session.state.bots.first,
              let data = try? JSONSerialization.data(withJSONObject: ["title": suggestion.title, "subtitle": suggestion.detail, "options": ["Yes", "No"]]),
              let card = try? JSONDecoder().decode(OptionCard.self, from: data) else { return [] }
        return [.init(id: "fixture", bot: bot, threadId: bot.threadId, title: suggestion.title, detail: suggestion.detail, card: card)]
    }
}
