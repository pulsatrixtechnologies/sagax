import Foundation

// What Duet's Pages and Computer places list. Pure: the app feeds them what
// the session and the server already said, and draws what comes back.

// MARK: - Pages

/// What a finished piece of work is, for the types menu and the row's words.
public enum DuetPageKind: String, CaseIterable, Hashable, Sendable {
    case page, document, image, media, code, file

    public static func of(_ entry: LibraryEntry) -> DuetPageKind {
        guard case let .file(file) = entry else { return .page }
        switch ThreadFileRules.kind(of: file) {
        case .document: return .document
        case .image: return .image
        case .video, .audio: return .media
        case .code: return .code
        case .archive, .other: return .file
        }
    }
}

public enum DuetPageSort: String, CaseIterable, Hashable, Sendable { case recent, name }

public enum DuetPageList {
    /// Rows before "See all".
    public static let preview = 6

    /// The files delivered in a reply and the pages made in the same
    /// conversations, each once, most recent first.
    public static func entries(files: [ThreadFile], pages: [PublishedPageSummary], threads: [String]) -> [LibraryEntry] {
        let known = Set(threads)
        var seen = Set<String>()
        let all = ThreadFileRules.delivered(files).map(LibraryEntry.file)
            + pages.filter { known.contains($0.threadId) }.map(LibraryEntry.page)
        return ordered(all.filter { seen.insert($0.id).inserted }, by: .recent)
    }

    /// A linked conversation the server refuses or no longer has (another
    /// person's bot handed work over, a deleted thread) is not this person's
    /// to list: nothing is missing from what is shown. Only a read that could
    /// not be made at all leaves the list incomplete.
    public static func leavesListIncomplete(_ error: Error) -> Bool {
        guard case let .status(code, _) = error as? APIError else { return true }
        return ![401, 403, 404].contains(code)
    }

    /// The kinds there are, in the menu's order: no entry that shows nothing.
    public static func kinds(in entries: [LibraryEntry]) -> [DuetPageKind] {
        let there = Set(entries.map(DuetPageKind.of))
        return DuetPageKind.allCases.filter(there.contains)
    }

    public static func shown(_ entries: [LibraryEntry], kind: DuetPageKind?, search: String, sort: DuetPageSort) -> [LibraryEntry] {
        let words = search.trimmingCharacters(in: .whitespacesAndNewlines)
        return ordered(entries.filter { entry in
            (kind == nil || DuetPageKind.of(entry) == kind)
                && (words.isEmpty || entry.orderName.range(of: words, options: [.caseInsensitive, .diacriticInsensitive]) != nil)
        }, by: sort)
    }

    private static func ordered(_ entries: [LibraryEntry], by sort: DuetPageSort) -> [LibraryEntry] {
        entries.sorted { a, b in
            if sort == .name {
                let order = a.orderName.localizedStandardCompare(b.orderName)
                if order != .orderedSame { return order == .orderedAscending }
            }
            return a.at != b.at ? a.at > b.at : a.id < b.id
        }
    }
}

// MARK: - Computer

/// One computer the person can look at, and what runs there.
public struct DuetComputer: Identifiable, Equatable, Sendable {
    /// What a tap opens. Each one goes through the path it already has.
    public enum Place: Equatable, Sendable {
        /// A bot's own screen: the paired computer, or the bot's cloud one.
        case bot(String)
        /// An organization's server environment.
        case cloud
        /// One of the person's own computers, by its id.
        case desktop(String)
        /// An enrolled computer the bot may open.
        case host(String, attached: Bool)
        /// A support session that is open now.
        case support(RemoteSessionView)
    }

    public enum State: String, Equatable, Sendable { case working, ready, paused }

    public var id: String
    /// Nil: the app names it ("Atlas's computer", "Cloud computer").
    public var name: String?
    /// The bot a cloud computer belongs to.
    public var owner: String?
    public var place: Place
    public var state: State
    /// The bots at work there now, by name.
    public var workers: [String]
    /// Milliseconds.
    public var lastSeenAt: Double?
    /// False: it is reachable, but it has no screen to show here.
    public var hasScreen: Bool

    public init(id: String, name: String? = nil, owner: String? = nil, place: Place, state: State, workers: [String] = [], lastSeenAt: Double? = nil, hasScreen: Bool = true) {
        self.id = id
        self.name = name
        self.owner = owner
        self.place = place
        self.state = state
        self.workers = workers
        self.lastSeenAt = lastSeenAt
        self.hasScreen = hasScreen
    }
}

/// A piece of work that waits on the person: it stopped for an answer, or
/// it is finished and nobody read it yet.
public struct DuetComputerAsk: Identifiable, Equatable, Sendable {
    public var id: String { "\(threadId)|\(words)" }
    public var botId: String
    public var botName: String
    public var threadId: String
    public var words: String
    public var finished: Bool

    public init(botId: String, botName: String, threadId: String, words: String, finished: Bool = false) {
        self.finished = finished
        self.botId = botId
        self.botName = botName
        self.threadId = threadId
        self.words = words
    }
}

public struct DuetComputerInput {
    /// The Primary Bot's id.
    public var primary: String
    public var bots: [Bot]
    /// The bots at work now, by id.
    public var working: Set<String>
    /// The paired computer's name.
    public var serverName: String
    /// The phone reaches it now.
    public var connected: Bool
    public var organization: Bool
    /// The person's computers, on an organization server.
    public var bridge: PersonDesktopBridge?
    public var hosts: [RemoteHostPlace]
    public var support: [RemoteSessionView]

    public init(primary: String, bots: [Bot], working: Set<String>, serverName: String, connected: Bool, organization: Bool,
                bridge: PersonDesktopBridge? = nil, hosts: [RemoteHostPlace] = [], support: [RemoteSessionView] = []) {
        self.primary = primary
        self.bots = bots
        self.working = working
        self.serverName = serverName
        self.connected = connected
        self.organization = organization
        self.bridge = bridge
        self.hosts = hosts
        self.support = support
    }
}

public enum DuetComputerList {
    /// Every computer once. A phone that lost its server lists them all as
    /// paused: none of them can be opened from here.
    public static func computers(_ input: DuetComputerInput) -> [DuetComputer] {
        let rows = (input.organization ? organization(input) : own(input)) + hosts(input) + support(input)
        guard !input.connected else { return rows }
        return rows.map { row in
            var row = row
            row.state = .paused
            row.workers = []
            return row
        }
    }

    public static func rows(_ computers: [DuetComputer], _ state: DuetComputer.State) -> [DuetComputer] {
        computers.filter { $0.state == state }
    }

    /// What waits on the person, a bot's own work only, without what they set aside.
    public static func asks(_ updates: [ChatUpdate], aside: Set<String> = []) -> [DuetComputerAsk] {
        updates.compactMap { update in
            guard update.kind == .needsYou, case let .bot(bot) = update.chat else { return nil }
            let ask = DuetComputerAsk(botId: bot.id, botName: bot.name, threadId: bot.threadId,
                                       // without a card the line is the app's own "Waiting on you", said by the place already
                                       words: update.card == nil ? "" : update.line)
            return aside.contains(ask.id) ? nil : ask
        }
    }

    /// The person's turn: the answers they set aside, then what is finished
    /// and not read yet. A question set aside never leaves the page.
    public static func turns(_ updates: [ChatUpdate], aside: Set<String> = []) -> [DuetComputerAsk] {
        let later = asks(updates).filter { aside.contains($0.id) }
        return later + updates.compactMap { update in
            guard update.kind == .toReview, case let .bot(bot) = update.chat else { return nil }
            return DuetComputerAsk(botId: bot.id, botName: bot.name, threadId: bot.threadId, words: update.line, finished: true)
        }
    }

    /// The bots at work now, from the same updates.
    public static func working(_ updates: [ChatUpdate]) -> Set<String> {
        Set(updates.compactMap { update in
            guard update.kind == .working, case let .bot(bot) = update.chat, bot.busy == true else { return nil }
            return bot.id
        })
    }

    /// A one-person server: the paired computer, where every bot works but
    /// those with a cloud computer of their own.
    private static func own(_ input: DuetComputerInput) -> [DuetComputer] {
        let bots = input.bots.filter { $0.hidden != true }
        let here = bots.filter { DesktopWorksOn.of($0) != .cloud }
        let busy = here.filter { input.working.contains($0.id) }
        var rows: [DuetComputer] = []
        // the screen of the bot at work there, else the Primary Bot's
        if let shown = busy.first(where: { $0.id == input.primary }) ?? busy.first ?? here.first(where: { $0.id == input.primary }) ?? here.first {
            rows.append(DuetComputer(id: "server", name: input.serverName, place: .bot(shown.id),
                                     state: busy.isEmpty ? .ready : .working, workers: busy.map(\.name)))
        }
        for bot in bots where DesktopWorksOn.of(bot) == .cloud {
            let on = input.working.contains(bot.id)
            rows.append(DuetComputer(id: "bot:\(bot.id)", owner: bot.name, place: .bot(bot.id), state: on ? .working : .ready, workers: on ? [bot.name] : []))
        }
        return rows
    }

    /// An organization server: its environment, then the person's own
    /// computers. A bot set to work on one works on the newest online.
    private static func organization(_ input: DuetComputerInput) -> [DuetComputer] {
        let desktops = (input.bridge?.desktops ?? []).sorted { ($0.online ? 1 : 0, $0.lastSeenAt) > ($1.online ? 1 : 0, $1.lastSeenAt) }
        let current = desktops.first(where: \.online)?.id
        let busy = input.bots.filter { $0.hidden != true && input.working.contains($0.id) }
        let local = busy.filter { OrgLocalVmScreen.shows(worksOn: DesktopWorksOn.of($0), organization: true) }.map(\.name)
        let cloud = busy.map(\.name).filter { !local.contains($0) }
        var rows = [DuetComputer(id: "cloud", place: .cloud, state: cloud.isEmpty ? .ready : .working, workers: cloud)]
        for desktop in desktops {
            guard let id = desktop.id, !id.isEmpty else { continue }
            let name = desktop.name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let workers = id == current ? local : []
            rows.append(DuetComputer(id: "desktop:\(id)", name: name.isEmpty ? nil : name, place: .desktop(id),
                                     state: !desktop.online ? .paused : workers.isEmpty ? .ready : .working, workers: workers,
                                     lastSeenAt: milliseconds(desktop.lastSeenAt), hasScreen: desktop.capabilities?.localVm == true))
        }
        return rows
    }

    private static func hosts(_ input: DuetComputerInput) -> [DuetComputer] {
        input.hosts.map { host in
            DuetComputer(id: "host:\(host.hostId)", name: host.label, place: .host(host.hostId, attached: host.attached),
                         state: host.state == "enrolled" ? .ready : .paused)
        }
    }

    private static func support(_ input: DuetComputerInput) -> [DuetComputer] {
        input.support.map { row in
            DuetComputer(id: "support:\(row.id)", name: RemoteBotHostsLogic.sessionTitle(row), place: .support(row), state: .working)
        }
    }

    /// The bridge has answered in seconds and in milliseconds.
    private static func milliseconds(_ at: Double) -> Double? {
        guard at > 0 else { return nil }
        return at > 10_000_000_000 ? at : at * 1000
    }
}
