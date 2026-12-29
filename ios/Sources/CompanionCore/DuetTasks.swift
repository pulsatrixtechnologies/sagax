// The Tasks place of the Duet layout: what the bots do for the person, in the
// order the person reads it. It joins the lists the bots keep (`BotTodo`) with
// what is live on this phone (a request waiting, a turn running, an answer not
// read yet), so one piece of work is one row, whichever side knows it.
//
//   Important    waits on the person, moved lately
//   In progress  a bot is on it
//   Suggested    a bot proposed it (the app reads those from its transcripts)
//   Can wait     waits on the person, for longer than `fresh`
//   Archived     done
import Foundation

public enum DuetTaskStatus: String, Hashable, Sendable, CaseIterable {
    /// The bot stopped: it needs an answer.
    case needsInput
    case working
    /// The bot finished and the person has not read it.
    case review
    case done

    public var waitsOnPerson: Bool { self == .needsInput || self == .review }
}

/// The page a task produced, shown under its row.
public struct DuetTaskDocument: Hashable, Identifiable, Sendable {
    public var id: String
    public var title: String
    public var threadId: String
    public var at: Double

    public init(id: String, title: String, threadId: String, at: Double) {
        self.id = id
        self.title = title
        self.threadId = threadId
        self.at = at
    }

    public init(_ page: PublishedPageSummary) {
        self.init(id: page.id, title: page.title, threadId: page.threadId, at: page.createdAt)
    }
}

/// What a conversation does now, without the list its bot keeps.
public struct DuetLiveWork: Hashable, Sendable {
    public var botId: String?
    public var threadId: String
    public var title: String
    public var kind: ChatUpdate.Kind
    public var line: String
    public var at: Double
    /// The person's own conversation with the bot, where everything is said.
    public var isMain: Bool

    public init(botId: String?, threadId: String, title: String, kind: ChatUpdate.Kind, line: String, at: Double, isMain: Bool = false) {
        self.botId = botId
        self.threadId = threadId
        self.title = title
        self.kind = kind
        self.line = line
        self.at = at
        self.isMain = isMain
    }
}

public struct DuetTask: Identifiable, Hashable, Sendable {
    public var id: String
    public var botId: String?
    /// The conversation it is worked on in.
    public var threadId: String?
    public var title: String
    /// One line: the question, what the bot is doing, what it said.
    public var summary: String
    public var status: DuetTaskStatus
    /// Epoch milliseconds: when it last moved.
    public var at: Double
    /// The row of the bot's own list; nil for work only the phone sees.
    public var todo: BotTodo?
    public var document: DuetTaskDocument?

    public init(id: String, botId: String?, threadId: String?, title: String, summary: String, status: DuetTaskStatus,
                at: Double, todo: BotTodo? = nil, document: DuetTaskDocument? = nil) {
        self.id = id
        self.botId = botId
        self.threadId = threadId
        self.title = title
        self.summary = summary
        self.status = status
        self.at = at
        self.todo = todo
        self.document = document
    }

    /// The tick of the task's page: finishes a task of the list, or reads an
    /// answer that only waited to be read. Nil when there is nothing to tick.
    public enum Tick: Hashable, Sendable { case complete, reopen, read }
    public var tick: Tick? {
        if let todo { return todo.state == .done && status != .review ? .reopen : todo.state == .done ? .read : .complete }
        return status == .review ? .read : nil
    }
}

/// How long ago, in the two or three characters a row has.
public enum DuetTaskAge: Hashable, Sendable {
    case now, minutes(Int), hours(Int), days(Int), weeks(Int)

    public static func of(_ at: Double, now: Date = Date()) -> DuetTaskAge {
        let minutes = Int(max(0, now.timeIntervalSince1970 - at / 1000) / 60)
        switch minutes {
        case ..<1: return .now
        case ..<60: return .minutes(minutes)
        case ..<(24 * 60): return .hours(minutes / 60)
        case ..<(7 * 24 * 60): return .days(minutes / (24 * 60))
        default: return .weeks(minutes / (7 * 24 * 60))
        }
    }
}

/// What the filter keeps. `all` lists the archived tasks too.
public enum DuetTaskFilter: String, Hashable, Sendable, CaseIterable {
    case all, needsInput, working, review

    func keeps(_ status: DuetTaskStatus) -> Bool {
        switch self {
        case .all: true
        case .needsInput: status == .needsInput
        case .working: status == .working
        case .review: status == .review
        }
    }
}

public struct DuetTaskSections: Equatable, Sendable {
    public var important: [DuetTask] = []
    public var active: [DuetTask] = []
    public var canWait: [DuetTask] = []
    public var archived: [DuetTask] = []

    public init() {}

    public var isEmpty: Bool { important.isEmpty && active.isEmpty && canWait.isEmpty && archived.isEmpty }
    public var all: [DuetTask] { important + active + canWait + archived }
    /// The older tasks that still need an answer: what the card counts when
    /// nothing recent does.
    public var olderNeedingInput: Int { canWait.filter { $0.status == .needsInput }.count }
}

public enum DuetTasks {
    /// Past this, a task that waits on the person moves to "Can wait".
    public static let fresh: TimeInterval = 48 * 3600
    /// A page written this long before its task was noted still belongs to it.
    static let documentSlack: Double = 15 * 60 * 1000
    static let titleLimit = 160

    // MARK: Joining

    /// One row per piece of work. `mains`: each bot's main conversation, where
    /// a task without a thread of its own is worked on.
    public static func tasks(todos: [BotTodo], live: [DuetLiveWork], documents: [DuetTaskDocument] = [], mains: [String: String] = [:]) -> [DuetTask] {
        func thread(_ todo: BotTodo) -> String? {
            if let own = todo.threadId, !own.isEmpty { return own }
            return mains[todo.botId]
        }
        var tasks = todos.map { todo in
            DuetTask(id: "todo:\(todo.id)", botId: todo.botId, threadId: thread(todo), title: todo.title,
                     summary: todo.notePreview.map { PlainText.from(markdown: $0) } ?? "",
                     status: todo.state == .waiting ? .needsInput : todo.state == .doing ? .working : .done,
                     at: todo.updatedAt, todo: todo)
        }
        for work in live {
            let here = tasks.indices.filter { tasks[$0].todo != nil && tasks[$0].threadId == work.threadId }
            let newest: ([Int]) -> Int? = { places in places.max { tasks[$0].at < tasks[$1].at } }
            let open = newest(here.filter { tasks[$0].todo?.state != .done })
            switch work.kind {
            case .needsYou:
                if let open {
                    tasks[open].status = .needsInput
                    if !work.line.isEmpty { tasks[open].summary = work.line }
                    tasks[open].at = max(tasks[open].at, work.at)
                    continue
                }
            case .working:
                if let open {
                    // a task that waits on the person still does while the bot talks of something else
                    if tasks[open].status == .working, !work.line.isEmpty { tasks[open].summary = work.line }
                    continue
                }
            case .toReview:
                if open != nil { continue }
                if let done = newest(here.filter { tasks[$0].todo?.history?.last?.by == .bot }) {
                    tasks[done].status = .review
                    if tasks[done].summary.isEmpty { tasks[done].summary = work.line }
                    continue
                }
                // an answer not read in the conversation itself is that place's news
                if work.isMain { continue }
            }
            tasks.append(DuetTask(
                id: "thread:\(work.threadId)", botId: work.botId, threadId: work.threadId, title: work.title, summary: work.line,
                status: work.kind == .needsYou ? .needsInput : work.kind == .working ? .working : .review, at: work.at
            ))
        }
        return attach(documents, to: tasks)
    }

    /// The newest page of a task's conversation, made while it was open. Each
    /// page goes to one task: the one noted last before it.
    static func attach(_ documents: [DuetTaskDocument], to tasks: [DuetTask]) -> [DuetTask] {
        var out = tasks
        for document in documents.sorted(by: { $0.at < $1.at }) {
            let owners = out.indices.filter { index in
                let task = out[index]
                guard task.threadId == document.threadId else { return false }
                guard let todo = task.todo else { return true }
                let end = todo.state == .done ? todo.updatedAt + documentSlack : .infinity
                // a task the person wrote starts when it is written: what was made before is not its work
                let start = todo.history?.first?.by == .person ? todo.createdAt : todo.createdAt - documentSlack
                return document.at >= start && document.at <= end
            }
            guard let owner = owners.max(by: { (out[$0].todo?.createdAt ?? 0) < (out[$1].todo?.createdAt ?? 0) }) else { continue }
            out[owner].document = document
        }
        return out
    }

    /// The bots whose lists are read, the Primary Bot's first: its rows are
    /// the ones the place draws before the others answer. The others keep
    /// the order they came in.
    public static func readOrder(_ ids: [String], primary: String?) -> [String] {
        guard let primary, ids.contains(primary) else { return ids }
        return [primary] + ids.filter { $0 != primary }
    }

    /// A bot's proposal the person can still start: not answered, not put
    /// away, not expired, and not one they asked never to see again.
    public static func isOpenSuggestion(_ card: OptionCard) -> Bool {
        ProactiveProposalRules.isProposal(card) && card.answered == nil && card.dismissed != true
            && card.expired != true && !ProactiveProposalRules.saidNever(card)
    }

    // MARK: Sections

    public static func sections(_ tasks: [DuetTask], filter: DuetTaskFilter = .all, query: String = "", botId: String? = nil, now: Date = Date()) -> DuetTaskSections {
        let words = query.split(whereSeparator: \.isWhitespace).map(String.init)
        let kept = tasks.filter { task in
            filter.keeps(task.status) && (botId == nil || task.botId == botId)
                && words.allSatisfy { task.title.localizedStandardContains($0) || task.summary.localizedStandardContains($0) }
        }
        .sorted { $0.at != $1.at ? $0.at > $1.at : $0.id < $1.id }
        let edge = (now.timeIntervalSince1970 - fresh) * 1000
        // an answer the bot waits for goes before an answer to read
        func waiting(_ rows: [DuetTask]) -> [DuetTask] { rows.filter { $0.status == .needsInput } + rows.filter { $0.status == .review } }
        var out = DuetTaskSections()
        out.important = waiting(kept.filter { $0.status.waitsOnPerson && $0.at >= edge })
        out.active = kept.filter { $0.status == .working }
        out.canWait = waiting(kept.filter { $0.status.waitsOnPerson && $0.at < edge })
        out.archived = kept.filter { $0.status == .done }
        return out
    }

    // MARK: Adding

    /// The one line a task is listed under: the person's words, cut at a word
    /// when they are longer than a title may be. Nil for nothing written.
    public static func title(from input: String) -> String? {
        let line = input.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard !line.isEmpty else { return nil }
        guard line.utf16.count > titleLimit else { return line }
        var cut = ""
        for word in line.split(separator: " ") {
            let next = cut.isEmpty ? String(word) : cut + " " + word
            if next.utf16.count > titleLimit - 1 { break }
            cut = next
        }
        if cut.isEmpty {
            // one endless word
            for character in line {
                if (cut + String(character)).utf16.count > titleLimit - 1 { break }
                cut.append(character)
            }
        }
        return cut + "…"
    }

    // MARK: The task's own page

    /// The part of its conversation a task covers. In a thread of its own, all
    /// of it. In the main conversation: from the ask that started it, to the
    /// end of the exchange that finished it.
    public static func messages(_ transcript: [Message], of task: DuetTask, inMain: Bool) -> [Message] {
        guard inMain, let todo = task.todo else { return transcript }
        let start: Int
        if todo.history?.first?.by == .person {
            // written on this page: its request follows it
            start = transcript.firstIndex { $0.at >= todo.createdAt } ?? transcript.endIndex
        } else {
            start = transcript.lastIndex { $0.role == .user && $0.at <= todo.createdAt }
                ?? transcript.firstIndex { $0.at >= todo.createdAt } ?? transcript.endIndex
        }
        var rows = Array(transcript[start...])
        if todo.state == .done, let next = rows.firstIndex(where: { $0.role == .user && $0.at > todo.updatedAt }) {
            rows = Array(rows[..<next])
        }
        return rows
    }

    /// "17 updates": what the bot said on the task.
    public static func updates(_ messages: [Message]) -> Int {
        messages.filter { $0.role == .bot && $0.kind != .activity && $0.kind != .digest && $0.kind != .compaction }.count
    }
}

extension CompanionState {
    /// Each bot's main conversation, by bot.
    public var duetMains: [String: String] {
        Dictionary(bots.map { ($0.id, SingleStream.home(of: $0) ?? $0.mainThreadId ?? $0.threadId) }, uniquingKeysWith: { first, _ in first })
    }

    /// What the conversations do now, from the one definition the app has of
    /// "what needs you" (`updates`). A group takes part only when it waits on
    /// the person: its talk is not a task.
    public var duetLiveWork: [DuetLiveWork] {
        let mains = duetMains
        let asks = Dictionary(pendingApprovals.map { ($0.threadId, $0.message.at) }, uniquingKeysWith: { first, _ in first })
        return updates.compactMap { update in
            let thread = update.chat.threadId
            var botId: String?
            var since = 0.0
            if case let .bot(bot) = update.chat {
                botId = bot.id
                since = bot.tasks?.first { $0.threadId == thread }?.createdAt ?? 0
            } else if update.kind != .needsYou {
                return nil
            }
            let latest = visibleTranscript(forThread: thread).last
            let last = latest?.at
            let isMain = botId.map { mains[$0] == thread } ?? false
            // "Waiting on you" is what the row's state already says
            let silent = update.kind == .needsYou && update.card == nil
                // a tool's own name ("Bash") tells the person nothing
                || update.kind == .working && latest?.kind == .activity && (streaming[thread] ?? "").isEmpty
            let line = silent ? "" : update.line
            let title = update.chat.threadTitle
            return DuetLiveWork(
                botId: botId, threadId: thread,
                title: title == String(localized: "Untitled thread") || title.isEmpty ? update.chat.name : title,
                kind: update.kind, line: line, at: asks[thread] ?? last ?? since, isMain: isMain
            )
        }
    }
}

extension CompanionClient {
    /// The person adds a task to a bot's list, in progress.
    public func addBotTodo(botId: String, title: String) async throws -> BotTodo {
        struct Created: Decodable { let task: BotTodo }
        guard let path = BotTodoList.listPath(botId: botId) else { throw APIError.badURL }
        return try await send(try makeRequest("POST", path, body: ["title": title]), as: Created.self).task
    }
}
