// The search sheet's lists (SearchCatalog): grouped by type, pinned then
// recent, people on an organization server only, New chat limited to who
// one can write to, and the bold run of each result.
import XCTest
@testable import CompanionCore

final class SearchCatalogTests: XCTestCase {
    private func bot(_ id: String, name: String, pinned: Bool = false, hidden: Bool = false, tasks: [BotTask]? = nil, createdAt: Double = 1) -> Bot {
        var bot = Bot(
            id: id, threadId: "t-\(id)", name: name, title: "Helper",
            description: "", notifications: true, color: "green", unread: false,
            modelSelection: ModelSelection(instanceId: "engine", model: "default"), createdAt: createdAt,
            tasks: tasks
        )
        bot.pinned = pinned
        bot.hidden = hidden
        return bot
    }

    private func room(_ id: String, name: String, members: [String] = [], peopleDm: Bool? = nil, dm: Bool? = nil) -> Room {
        var room = Room(
            id: id, threadId: "t-\(id)", name: name, memberIds: members, defaultResponder: GroupResponder(kind: "mentions"),
            bulletin: "", unread: false, createdAt: 1
        )
        room.peopleDm = peopleDm
        room.dm = dm
        return room
    }

    private let people = [
        OrgDirectoryPerson(principalId: "pr_sam", name: "Sam Rivera", login: "sam.rivera", email: "sam@x.test", role: "member"),
        OrgDirectoryPerson(principalId: "pr_ali", name: "Alice Martin", login: "alice", email: "alice@x.test", role: "admin"),
    ]

    func testTypedSnippetsKeepTheServerMarksAndHighlight() throws {
        struct Vector: Decodable { let snippet, needle, marked: String }
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appendingPathComponent("server/messages/typed-search.vectors.json"))
        for row in try JSONDecoder().decode([Vector].self, from: data) {
            var result = hit(row.snippet, start: 0, length: 0)
            let reply = result.plainSnippet
            result.role = .user
            let shown = result.plainSnippet
            XCTAssertEqual(shown, row.snippet)
            let range = try XCTUnwrap(SearchCatalog.highlightRange(in: result, shown: shown, query: row.needle))
            XCTAssertEqual(String(shown[range]), row.marked)
            result.role = .bot
            XCTAssertEqual(result.plainSnippet, reply)
        }
    }

    private func hit(_ snippet: String, start: Int, length: Int) -> SearchHit {
        SearchHit(threadId: "t-a", messageId: "m1", at: 5, role: .bot, kind: .text, snippet: snippet,
                  matchStart: start, matchLength: length, botId: "a", groupId: nil, name: "Aurora", task: nil, onActivePath: true)
    }

    func testFilesKeepTheirMessageAndNeverReadHiddenBots() {
        var message = Message(id: "m", role: .bot, kind: .text, at: 1)
        message.attachments = ["Résumé.pdf", "Resume.txt", "Other"].map {
            MessageImageAttachment(kind: "file", name: $0)
        }
        let rows = SearchCatalog.library(query: "resume", scopes: [.files],
            bots: [bot("a", name: "Ada"), bot("b", name: "Hidden", hidden: true)],
            rooms: [], routines: [], transcript: { thread in
                XCTAssertEqual(thread, "t-a")
                return [message]
            }, schedule: { _ in "" })
        XCTAssertEqual(rows.map(\.id), ["file.t-a:m.0", "file.t-a:m.1"])
        XCTAssertEqual(rows.map(\.scope), [.files, .files])
        XCTAssertFalse(SearchCatalog.scopes(mode: .newChat, organization: true, includeLibrary: true).contains(.files))
    }

    func testRoutineMatchesPromptOwnerAndScheduleWithoutReadingTranscripts() {
        let routine = Routine(id: "r", name: "Morning", prompt: "Prepare **budget**", botId: "a",
                              runOn: "local", enabled: true, schedule: .daily(time: "09:30", weekdays: [1]),
                              durationMinutes: 10, createdAt: 1, updatedAt: 1)
        for query in ["morning", "BUDGET", "Ada", "Monday", "absent"] {
            let rows = SearchCatalog.library(query: query, scopes: [.routines], bots: [bot("a", name: "Ada")],
                rooms: [], routines: [routine], transcript: { _ in XCTFail("Files were not requested"); return [] },
                schedule: { _ in "Monday" })
            XCTAssertEqual(rows.map(\.id), query == "absent" ? [] : ["routine.r"])
        }
    }

    private func ids(_ entries: [SearchEntry]) -> [String] { entries.map(\.id) }

    func testEmptySearchListsBotsThenGroupChatsThenPeoplePinnedFirstThenRecent() {
        let bots = [bot("a", name: "Aurora"), bot("h", name: "Helix", pinned: true), bot("x", name: "Hidden", hidden: true), bot("z", name: "Zed")]
        let rooms = [room("ops", name: "Ops"), room("dm", name: "Sam", peopleDm: true), room("b2b", name: "Pair", dm: true)]
        let recency: (String) -> Double? = { ["t-z": 50, "t-a": 10][$0] }
        let entries = SearchCatalog.entries(
            mode: .search, query: "", scopes: Set(SearchScope.allCases), bots: bots, rooms: rooms,
            people: people, hits: [], canCreateBots: true, recency: recency
        )
        XCTAssertEqual(ids(entries), ["bot.h", "bot.z", "bot.a", "room.ops", "person.pr_ali", "person.pr_sam"])
    }

    func testTypedSearchAddsThreadsAndMessagesAndRanksNameStartsFirst() {
        let tasks = [BotTask(threadId: "t1", title: "Quarterly report", createdAt: 3), BotTask(threadId: "t2", title: "Lunch", createdAt: 4)]
        let bots = [bot("a", name: "Reporter's aide", tasks: tasks), bot("r", name: "Report bot")]
        let entries = SearchCatalog.entries(
            mode: .search, query: " report ", scopes: Set(SearchScope.allCases), bots: bots, rooms: [],
            people: people, hits: [hit("the report is due", start: 4, length: 6)], canCreateBots: true, recency: { _ in nil }
        )
        XCTAssertEqual(ids(entries), ["bot.a", "bot.r", "thread.a.t1", "hit.t-a:m1"])
    }

    func testScopesNarrowTheList() {
        let entries = SearchCatalog.entries(
            mode: .search, query: "a", scopes: [.people], bots: [bot("a", name: "Aurora")], rooms: [room("r", name: "Alpha")],
            people: people, hits: [], canCreateBots: true, recency: { _ in nil }
        )
        XCTAssertEqual(ids(entries), ["person.pr_ali", "person.pr_sam"])
    }

    func testOneLetterNeverListsMessages() {
        let entries = SearchCatalog.entries(
            mode: .search, query: "r", scopes: [.messages], bots: [], rooms: [],
            people: [], hits: [hit("r", start: 0, length: 1)], canCreateBots: true, recency: { _ in nil }
        )
        XCTAssertTrue(entries.isEmpty)
    }

    func testNewChatLeadsWithTheCreateRowsThenBotsAndPeopleOnly() {
        let bots = [bot("a", name: "Aurora")]
        let rooms = [room("ops", name: "Ops")]
        let all = SearchCatalog.entries(
            mode: .newChat, query: "", scopes: [.bots, .people], bots: bots, rooms: rooms,
            people: people, hits: [], canCreateBots: true, recency: { _ in nil }
        )
        XCTAssertEqual(ids(all), ["create-bot", "create-group", "bot.a", "person.pr_ali", "person.pr_sam"])
        let member = SearchCatalog.entries(
            mode: .newChat, query: "sam", scopes: [.bots, .people], bots: bots, rooms: rooms,
            people: people, hits: [], canCreateBots: false, recency: { _ in nil }
        )
        XCTAssertEqual(ids(member), ["person.pr_sam"])
    }

    func testFilterMenuOffersMembersOnlyOnAnOrganizationServer() {
        XCTAssertEqual(SearchCatalog.scopes(mode: .search, organization: false), [.bots, .groups, .threads, .messages])
        XCTAssertEqual(SearchCatalog.scopes(mode: .search, organization: true, includeLibrary: true), SearchScope.allCases)
        XCTAssertEqual(SearchCatalog.scopes(mode: .newChat, organization: false), [.bots])
        XCTAssertEqual(SearchCatalog.scopes(mode: .newChat, organization: true), [.bots, .people])
    }

    func testHighlightUsesTheServerMatchInUtf16Units() throws {
        let snippet = "café 😀 report"
        let start = ("café 😀 " as NSString).length
        let range = try XCTUnwrap(SearchCatalog.highlightRange(in: hit(snippet, start: start, length: 6), query: "zzz"))
        XCTAssertEqual(String(snippet[range]), "report")
    }

    func testHighlightFallsBackToTheQueryIgnoringCaseAndAccents() throws {
        let text = "Équipe Réseau"
        let range = try XCTUnwrap(SearchCatalog.highlightRange(in: text, query: "reseau"))
        XCTAssertEqual(String(text[range]), "Réseau")
        XCTAssertNil(SearchCatalog.highlightRange(in: text, query: "  "))
    }

    /// #10147: an extract showed its table's bars and its back quotes.
    func testAnExtractReadsWithoutItsMarkdownAndKeepsItsHighlight() throws {
        let raw = "Le budget : | Poste | Montant | | --- | --- | | Loyer | `900 $` |"
        let found = hit(raw, start: 3, length: 6)
        XCTAssertEqual(found.plainSnippet, "Le budget : Loyer : 900 $")
        let shown = found.plainSnippet
        let range = try XCTUnwrap(SearchCatalog.highlightRange(in: found, shown: shown, query: "budget"))
        XCTAssertEqual(String(shown[range]), "budget")
        // a column centred with one dash is a column too
        let centred = hit("Le budget : | Poste | Montant | Note | | --- | ---: | :-: | | Loyer | 1200 | a | | Logiciels | 340", start: 3, length: 6)
        XCTAssertEqual(centred.plainSnippet, "Le budget : Loyer : 1200, a; Logiciels : 340")
        // nothing to clean: the server's own match stays
        let plain = hit("mon réseau", start: 4, length: 6)
        XCTAssertEqual(plain.plainSnippet, "mon réseau")
        let kept = try XCTUnwrap(SearchCatalog.highlightRange(in: plain, shown: plain.plainSnippet, query: "zzz"))
        XCTAssertEqual(String(plain.snippet[kept]), "réseau")
        // results of the keystroke before: the word typed is marked whole
        let stale = hit("Envoie-moi le budget.", start: 14, length: 5)
        let whole = try XCTUnwrap(SearchCatalog.highlightRange(in: stale, shown: stale.plainSnippet, query: "budget"))
        XCTAssertEqual(String(stale.snippet[whole]), "budget")
    }

    /// The server cuts an extract anywhere, a link or a table included.
    func testAnExtractCutInsideItsMarkdownReadsAsWords() {
        XCTAssertEqual(hit("…e du fournisseur](https://example.com/fournisseur) et dans `budget-t4.csv`.", start: 0, length: 0).plainSnippet,
                       "…e du fournisseur et dans budget-t4.csv.")
        XCTAssertEqual(hit("Le budget sur [la page du fournisseur](https://exam…", start: 3, length: 6).plainSnippet,
                       "Le budget sur la page du fournisseur…")
        XCTAssertEqual(hit("Le budget sur [la page du four…", start: 3, length: 6).plainSnippet, "Le budget sur la page du four…")
        XCTAssertEqual(hit("Voici **le budget**, *à jour* : | Poste | Budget prévu | Dép…", start: 9, length: 6).plainSnippet,
                       "Voici le budget, à jour : Poste, Budget prévu, Dép…")
        // cut after the line that makes it a table: read as one, never its dashes
        XCTAssertEqual(hit("Le budget : | Poste | Montant | Note | | --- | ---: | :-: | | Loyer | 1200 | a | | Logiciels | 340…", start: 3, length: 6).plainSnippet,
                       "Le budget : Loyer : 1200, a; Logiciels : 340…")
        // cut inside that line, wherever it falls, or before the first row: the header's words
        for cut in ["| -", "| --", "| ---", "| --- |", "| --- | --", "| --- | ---", "| --- | --- |", "| --- | --- | ", "| :", "| :-: | -", "| :--- | ---:"] {
            XCTAssertEqual(hit("Le budget : | Poste | Montant | \(cut)…", start: 3, length: 6).plainSnippet, "Le budget : Poste, Montant…", cut)
            XCTAssertEqual(hit("## Le budget\n\n| Poste | Montant |\n\(cut)…", start: 6, length: 6).plainSnippet, "Le budget Poste, Montant…", "on its lines, \(cut)")
        }
        XCTAssertEqual(hit("Voici le budget | Poste | --…", start: 9, length: 6).plainSnippet, "Voici le budget | Poste | --…", "one bar before the dashes is a cell")
        // a row whose value is a dash is not the line of dashes
        XCTAssertEqual(hit("Le budget : | Loyer | - | 12…", start: 3, length: 6).plainSnippet, "Le budget : Loyer, -, 12…")
        // a bracket, a pipe or a whole link that nothing cut stays as written
        XCTAssertEqual(hit("…le budget [1] et cat a | grep b | wc…", start: 3, length: 6).plainSnippet, "…le budget [1] et cat a | grep b | wc…")
        XCTAssertEqual(hit("…voir [la page](https://example.com/a) du budget", start: 41, length: 6).plainSnippet, "…voir la page du budget")
    }

    func testDesktopComposeListsPeopleAfterTheBotsInBrowseModeOnly() {
        let bots = [bot("a", name: "Aurora")]
        XCTAssertEqual(
            DesktopComposeTo.rows(mode: .browse, bots: bots, canCreateBots: true, people: people),
            // no wizard row: the Mac lists the quick creation only (#2092) [M-20261209-044]
            [.createBot, .createGroup, .bot("a"), .person("pr_sam"), .person("pr_ali")]
        )
        XCTAssertEqual(DesktopComposeTo.rows(mode: .group, bots: bots, canCreateBots: true, people: people), [.createGroup, .bot("a")])
    }
}
