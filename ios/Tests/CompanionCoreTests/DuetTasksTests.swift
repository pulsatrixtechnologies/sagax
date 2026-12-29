import Foundation
import XCTest
@testable import CompanionCore

final class DuetTasksTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private func ago(_ hours: Double) -> Double { (now.timeIntervalSince1970 - hours * 3600) * 1000 }

    private func todo(_ id: String, _ state: BotTodoState, thread: String? = nil, created: Double = 10, moved: Double = 5, note: String? = nil,
                      startedBy: BotTodoEvent.Actor = .bot, lastBy: BotTodoEvent.Actor = .bot) -> BotTodo {
        BotTodo(id: id, botId: "bot", threadId: thread, title: "Task \(id)", state: state, note: note,
                history: [BotTodoEvent(state: .doing, at: ago(created), by: startedBy), BotTodoEvent(state: state, at: ago(moved), by: lastBy)],
                createdAt: ago(created), updatedAt: ago(moved))
    }

    private func live(_ thread: String, _ kind: ChatUpdate.Kind, _ line: String = "line", hours: Double = 1, main: Bool = false) -> DuetLiveWork {
        DuetLiveWork(botId: "bot", threadId: thread, title: "Live \(thread)", kind: kind, line: line, at: ago(hours), isMain: main)
    }

    func testARequestJoinsTheTaskOfItsConversation() {
        let tasks = DuetTasks.tasks(todos: [todo("a", .doing, thread: "t")], live: [live("t", .needsYou, "May I publish?")])
        XCTAssertEqual(tasks.count, 1)
        XCTAssertEqual(tasks[0].status, .needsInput)
        XCTAssertEqual(tasks[0].summary, "May I publish?")
        XCTAssertEqual(tasks[0].at, ago(1))
    }

    func testATaskWithoutAThreadIsWorkedOnInTheMainConversation() {
        let tasks = DuetTasks.tasks(todos: [todo("a", .doing)], live: [live("main", .working, "Reading", main: true)], mains: ["bot": "main"])
        XCTAssertEqual(tasks.map(\.id), ["todo:a"])
        XCTAssertEqual(tasks[0].threadId, "main")
        XCTAssertEqual(tasks[0].summary, "Reading")
    }

    func testWorkTheListDoesNotKnowHasItsOwnRow() {
        let tasks = DuetTasks.tasks(todos: [], live: [live("x", .needsYou), live("y", .working), live("z", .toReview), live("m", .toReview, main: true)])
        XCTAssertEqual(tasks.map(\.status), [.needsInput, .working, .review], "an unread line in the conversation itself is not a task")
        XCTAssertEqual(tasks[0].title, "Live x")
    }

    func testAWaitingTaskStaysWaitingWhileTheBotTalksOfSomethingElse() {
        let tasks = DuetTasks.tasks(todos: [todo("a", .waiting, thread: "t", note: "Which day?")], live: [live("t", .working)])
        XCTAssertEqual(tasks.map(\.status), [.needsInput])
        XCTAssertEqual(tasks[0].summary, "Which day?")
    }

    func testATaskTheBotFinishedIsReadyForReviewUntilRead() {
        XCTAssertEqual(DuetTasks.tasks(todos: [todo("a", .done, thread: "t")], live: [live("t", .toReview)]).map(\.status), [.review])
        XCTAssertEqual(DuetTasks.tasks(todos: [todo("a", .done, thread: "t")], live: []).map(\.status), [.done])
        // the person ticked it off: the unread answer is another matter
        XCTAssertEqual(DuetTasks.tasks(todos: [todo("a", .done, thread: "t", lastBy: .person)], live: [live("t", .toReview)]).map(\.status), [.done, .review])
    }

    func testSectionsPutWhatWaitsFirstAndOlderWaitsUnderCanWait() {
        let tasks = DuetTasks.tasks(todos: [
            todo("fresh", .waiting, thread: "1", moved: 3), todo("old", .waiting, thread: "2", created: 90, moved: 80),
            todo("on", .doing, thread: "3"), todo("over", .done, thread: "4"),
        ], live: [live("5", .toReview, hours: 0.5), live("6", .toReview, hours: 200)])
        let sections = DuetTasks.sections(tasks, now: now)
        XCTAssertEqual(sections.important.map(\.id), ["todo:fresh", "thread:5"], "an answer to give goes before an answer to read")
        XCTAssertEqual(sections.active.map(\.id), ["todo:on"])
        XCTAssertEqual(sections.canWait.map(\.id), ["todo:old", "thread:6"])
        XCTAssertEqual(sections.archived.map(\.id), ["todo:over"])
        XCTAssertEqual(sections.olderNeedingInput, 1)
    }

    func testSearchAndFilter() {
        let tasks = DuetTasks.tasks(todos: [todo("été", .waiting, thread: "1"), todo("b", .doing, thread: "2", note: "Budget")], live: [])
        XCTAssertEqual(DuetTasks.sections(tasks, query: "ete", now: now).all.map(\.id), ["todo:été"])
        XCTAssertEqual(DuetTasks.sections(tasks, query: "budget task", now: now).all.map(\.id), ["todo:b"])
        XCTAssertEqual(DuetTasks.sections(tasks, filter: .working, now: now).all.map(\.id), ["todo:b"])
        XCTAssertTrue(DuetTasks.sections(tasks, botId: "other", now: now).isEmpty)
    }

    func testAPageGoesToTheTaskItWasMadeFor() {
        let tasks = DuetTasks.tasks(
            todos: [todo("early", .waiting, thread: "t", created: 50, moved: 40), todo("late", .doing, thread: "t", created: 5), todo("over", .done, thread: "t", created: 90, moved: 80)],
            live: [], documents: [
                DuetTaskDocument(id: "p1", title: "One", threadId: "t", at: ago(45)), DuetTaskDocument(id: "p2", title: "Two", threadId: "t", at: ago(1)),
                DuetTaskDocument(id: "p3", title: "Other", threadId: "elsewhere", at: ago(1)),
            ])
        XCTAssertEqual(tasks.map { $0.document?.id }, ["p1", "p2", nil])
        let page = [DuetTaskDocument(id: "p", title: "P", threadId: "t", at: ago(5.1))]
        XCTAssertNil(DuetTasks.tasks(todos: [todo("mine", .doing, thread: "t", created: 5, startedBy: .person)], live: [], documents: page)[0].document,
                     "a task the person just wrote takes no page made before it")
        XCTAssertNotNil(DuetTasks.tasks(todos: [todo("its", .doing, thread: "t", created: 5)], live: [], documents: page)[0].document)
    }

    func testTitlesAreOneLineCutAtAWord() {
        XCTAssertNil(DuetTasks.title(from: " \n "))
        XCTAssertEqual(DuetTasks.title(from: "  Review\nnotes "), "Review notes")
        let long = DuetTasks.title(from: String(repeating: "word ", count: 60))!
        XCTAssertLessThanOrEqual(long.utf16.count, 160)
        XCTAssertTrue(long.hasSuffix("word…"))
        XCTAssertLessThanOrEqual(DuetTasks.title(from: String(repeating: "👩‍🚀", count: 90))!.utf16.count, 160)
    }

    func testAges() {
        XCTAssertEqual(DuetTaskAge.of(ago(0), now: now), .now)
        XCTAssertEqual(DuetTaskAge.of(ago(0.5), now: now), .minutes(30))
        XCTAssertEqual(DuetTaskAge.of(ago(23.9), now: now), .hours(23))
        XCTAssertEqual(DuetTaskAge.of(ago(24 * 3), now: now), .days(3))
        XCTAssertEqual(DuetTaskAge.of(ago(24 * 8), now: now), .weeks(1))
    }

    func testTheTick() {
        func tick(_ status: DuetTaskStatus, _ todo: BotTodo?) -> DuetTask.Tick? {
            DuetTask(id: "x", botId: nil, threadId: nil, title: "", summary: "", status: status, at: 0, todo: todo).tick
        }
        XCTAssertEqual(tick(.needsInput, todo("a", .waiting)), .complete)
        XCTAssertEqual(tick(.done, todo("a", .done)), .reopen)
        XCTAssertEqual(tick(.review, todo("a", .done)), .read)
        XCTAssertEqual(tick(.review, nil), .read)
        XCTAssertNil(tick(.needsInput, nil), "a request is answered on its card")
    }

    private func said(_ id: String, _ role: Message.Role, _ hours: Double) -> Message { Message(id: id, role: role, kind: .text, at: ago(hours), text: id) }

    func testATaskCoversItsPartOfTheMainConversation() {
        let talk = [said("before", .user, 20), said("ask", .user, 11), said("answer", .bot, 9), said("later", .user, 2), said("end", .bot, 1)]
        func ids(_ item: BotTodo, main: Bool = true) -> [String] {
            let task = DuetTask(id: "x", botId: "bot", threadId: "t", title: "", summary: "", status: .working, at: 0, todo: item)
            return DuetTasks.messages(talk, of: task, inMain: main).map(\.id)
        }
        XCTAssertEqual(ids(todo("a", .doing)), ["ask", "answer", "later", "end"], "from the ask that made the bot note it")
        XCTAssertEqual(ids(todo("a", .doing, startedBy: .person)), ["answer", "later", "end"], "a request follows a task the person wrote")
        XCTAssertEqual(ids(todo("a", .done, moved: 8)), ["ask", "answer"], "up to the end of the exchange that finished it")
        XCTAssertEqual(ids(todo("a", .done, moved: 8), main: false).count, 5, "a thread of its own is all of it")
        XCTAssertEqual(DuetTasks.updates(talk), 2)
    }

    func testTheDemoShowsEveryStateAndTakesATask() async throws {
        let server = DemoServer(now: now, language: .french, chunkDelay: 0)
        let client = server.makeClient()
        defer { server.stop() }
        let first = try await client.botTodos(botId: "demo-atlas")
        XCTAssertEqual(Set(first.map(\.state)), Set(BotTodoState.allCases))
        let made = try await client.addBotTodo(botId: "demo-atlas", title: "Relire la page")
        XCTAssertEqual(made.state, .doing)
        try await client.act(.complete, onBotTodo: made.id, botId: "demo-atlas")
        let after = try await client.botTodos(botId: "demo-atlas")
        XCTAssertEqual(after.first { $0.id == made.id }?.state, .done)
        var state = CompanionState()
        state.hydrate(server.fleet)
        XCTAssertTrue(state.duetLiveWork.contains { $0.threadId == "demo-thread-scout" && $0.kind == .needsYou })
        XCTAssertTrue(state.duetLiveWork.contains { $0.threadId == "demo-thread-forge" && $0.kind == .working && $0.line.isEmpty })
        XCTAssertFalse(state.duetLiveWork.contains { $0.botId == nil }, "a group's talk is not a task")
    }

    func testThePrimaryBotsListIsReadFirstAndTheOthersKeepTheirOrder() {
        XCTAssertEqual(DuetTasks.readOrder(["a", "b", "c", "d"], primary: "c"), ["c", "a", "b", "d"])
        XCTAssertEqual(DuetTasks.readOrder(["c", "a"], primary: "c"), ["c", "a"])
        XCTAssertEqual(DuetTasks.readOrder(["a", "b"], primary: "gone"), ["a", "b"], "a Primary Bot that is hidden reads nothing first")
        XCTAssertEqual(DuetTasks.readOrder(["a", "b"], primary: nil), ["a", "b"])
        XCTAssertEqual(DuetTasks.readOrder([], primary: "c"), [])
    }

    func testAProposalThePersonNeverWantsAgainIsNoLongerSuggested() throws {
        func card(_ extra: [String: Any]) throws -> OptionCard {
            let base: [String: Any] = ["title": "Watch the inbox", "subtitle": "Every morning", "options": ["Yes", "Not now"],
                                       "proactiveProposal": ["id": "proposal-1", "botId": "atlas"]]
            return try JSONDecoder().decode(OptionCard.self, from: JSONSerialization.data(withJSONObject: base.merging(extra) { _, new in new }))
        }
        XCTAssertTrue(DuetTasks.isOpenSuggestion(try card([:])))
        XCTAssertFalse(DuetTasks.isOpenSuggestion(try card(["feedback": "never"])), "Never suggest again")
        XCTAssertFalse(DuetTasks.isOpenSuggestion(try card(["answered": "Yes"])))
        XCTAssertFalse(DuetTasks.isOpenSuggestion(try card(["dismissed": true])))
        XCTAssertFalse(DuetTasks.isOpenSuggestion(try card(["expired": true])))
        var plain = try card([:])
        plain.proactiveProposal = nil
        XCTAssertFalse(DuetTasks.isOpenSuggestion(plain), "any other card is not a suggestion")
    }

    func testEveryPartOfThePlaceCanBeHiddenAndTheSectionsMoved() {
        var layout = UILayout()
        XCTAssertEqual(layout.visible(.duetTasks), ["important", "active", "suggested", "canWait", "archived"])
        layout.move(.duetTasks, "archived", beside: "important")
        XCTAssertEqual(layout.visible(.duetTasks).first, "archived")
        layout.move(.duetTaskTools, "taskFilter", beside: "taskSearch")
        XCTAssertEqual(layout.visible(.duetTaskTools), ["taskFilter", "taskSearch"])
        XCTAssertFalse(UILayout.Zone.duetTaskParts.ordered)
        for zone in [UILayout.Zone.duetTasks, .duetTaskTools, .duetTaskParts] {
            for id in zone.items { layout.toggle(zone, id, keepingDuetWay: true) }
            XCTAssertEqual(layout.visible(zone), [])
        }
        XCTAssertEqual(UILayout(layout.encoded).hidden(.duetTaskParts), UILayout.Zone.duetTaskParts.items)
    }
}
