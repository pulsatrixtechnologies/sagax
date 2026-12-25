// [M-20261210-002] [D-20261210-007] On the phone and the iPad, a teammate's
// work that expired on a question nobody answered says which question
// waited and offers Answer now (desktop HandoffOutcomeNote.tsx); a result
// whose request is on an older page is its own "Answer from" line; the
// conversation list says the request in the reader's language and names
// the teammate on the row of the bot that asked. The words are the desktop
// catalog's, and the native catalog carries them.
import XCTest
@testable import CompanionCore

final class HandoffQuestionTests: XCTestCase {
    private static let root = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    private static func catalog(_ name: String) -> [String: String] {
        guard let data = try? Data(contentsOf: root.appendingPathComponent("src/locales/\(name).json")),
              let table = (try? JSONSerialization.jsonObject(with: data)) as? [String: String] else { return [:] }
        return table
    }

    private static let english = catalog("en")
    private static let french = catalog("fr")
    private let en = StepWords(locale: Locale(identifier: "en_US")) { HandoffQuestionTests.english[$0] }
    private let fr = StepWords(locale: Locale(identifier: "fr_CA")) { HandoffQuestionTests.french[$0] ?? HandoffQuestionTests.english[$0] }

    override func setUpWithError() throws {
        if Self.english.isEmpty { throw XCTSkip("src/locales/en.json is not beside ios/") }
    }

    private func decode(_ json: String) -> Message {
        try! JSONDecoder().decode(Message.self, from: Data(json.utf8))
    }

    /// Nimbus's own conversation: Wren asked it for work (the receipt).
    private func receipt(_ id: String = "1", at: Double = 1) -> Message {
        decode("""
        {"id":"\(id)","role":"bot","kind":"activity","at":\(at),"from":{"botId":"wren","name":"Wren","color":"blue"},
         "tool":{"name":"Asked by Wren","ok":true,"input":"Count the stock","handoffId":"h\(id)"},
         "threadRef":{"botId":"nimbus","threadId":"w\(id)","title":"Count the stock"}}
        """)
    }

    /// Wren's conversation: the receipt of the work it sent to Nimbus.
    private func sent(_ id: String = "1", at: Double = 1) -> Message {
        decode("""
        {"id":"s\(id)","role":"bot","kind":"activity","at":\(at),"from":{"botId":"wren","name":"Wren","color":"blue"},
         "tool":{"name":"Sent to Nimbus","ok":true,"input":"Count the stock","handoffId":"h\(id)"},
         "threadRef":{"botId":"nimbus","threadId":"w\(id)","title":"Count the stock"}}
        """)
    }

    private let expired = #"{"status":"expired","reason":"no_answer","waitMs":14400000,"threadId":"w1","questionMessageId":"q1","askedBy":{"botId":"wren","name":"Wren"}}"#

    private func result(_ id: String = "1", at: Double = 2, outcome: String?, ok: Bool = false, name: String = "Nimbus — expired: the person did not answer within 240m") -> Message {
        let record = outcome.map { ",\"outcome\":\($0)" } ?? ""
        return decode("""
        {"id":"r\(id)","role":"bot","kind":"activity","at":\(at),"roomRequest":{"id":"h\(id)","phase":"result"},
         "from":{"botId":"nimbus","name":"Nimbus","color":"green"},
         "tool":{"name":"\(name)","ok":\(ok)\(record)},"threadRef":{"botId":"nimbus","threadId":"w\(id)","title":"Count the stock"}}
        """)
    }

    private func lines(_ messages: [Message], threads: Bool = false) -> [IncomingLine] {
        transcriptRows(messages, detail: .full, showThreads: threads).compactMap { row in
            if case let .incoming(line) = row { return line }
            return nil
        }
    }

    // MARK: the question and Answer now

    func testAnExpiredRequestCarriesTheQuestionToReadAndTheBotThatAskedIt() throws {
        let line = try XCTUnwrap(lines([receipt(), result(outcome: expired)]).first)
        let awaited = try XCTUnwrap(line.awaited)
        XCTAssertEqual(awaited.outcome.questionMessageId, "q1")
        XCTAssertEqual(awaited.worker, IncomingAsker(botId: "nimbus", name: "Nimbus", agent: false))
        // only an expiry on a question nobody answered, with its question known
        let gone = #"{"status":"expired","reason":"question_gone","threadId":"w1","questionMessageId":"q1"}"#
        XCTAssertNil(lines([receipt(), result(outcome: gone)]).first?.awaited)
        let unnamed = #"{"status":"expired","reason":"no_answer","waitMs":14400000,"threadId":"w1"}"#
        XCTAssertNil(lines([receipt(), result(outcome: unnamed)]).first?.awaited)
        XCTAssertNil(lines([receipt(), result(outcome: #"{"status":"failed","reason":"stalled","threadId":"w1"}"#)]).first?.awaited)
        // a row stored before the record, and a running request: nothing to answer
        XCTAssertNil(lines([receipt(), result(outcome: nil)]).first?.awaited)
        XCTAssertNil(lines([receipt()]).first?.awaited)
    }

    func testTheQuestionIsReadFromItsMessageInTheWorkThread() throws {
        let line = decode(#"{"id":"q1","role":"bot","kind":"text","at":5,"text":"I counted 40 boxes.\n\nNEEDS INPUT: Should I count the back room too?"}"#)
        let page = [decode(#"{"id":"b","role":"user","kind":"text","at":1,"text":"Count the stock","from":{"botId":"wren","name":"Wren","color":"blue"}}"#), line]
        XCTAssertEqual(HandoffQuestion.reading(page, questionMessageId: "q1"), .init(question: "Should I count the back room too?", answered: false))
        // the message is not on the page the route gave, or says no question: nothing shows
        XCTAssertNil(HandoffQuestion.reading(page, questionMessageId: "q2"))
        XCTAssertNil(HandoffQuestion.reading([decode(#"{"id":"q1","role":"bot","kind":"text","at":5,"text":"Done."}"#)], questionMessageId: "q1"))
        // a marker quoted in a code block is not a question
        XCTAssertNil(HandoffQuestion.text(of: decode(#"{"id":"q","role":"bot","kind":"text","at":5,"text":"```\nNEEDS INPUT: Which one?\n```"}"#)))
        // a card: its own question before its generic title
        let card = decode(#"{"id":"c","role":"bot","kind":"options","at":5,"card":{"title":"Nimbus has a question for you","subtitle":"","options":["Yes","No"],"questionRequest":{"questions":[{"question":"Keep the old shelf?","options":[{"label":"Yes"},{"label":"No"}]}]}}}"#)
        XCTAssertEqual(HandoffQuestion.text(of: card), "Keep the old shelf?")
        let plain = decode(#"{"id":"c","role":"bot","kind":"options","at":5,"card":{"title":"Nimbus has a question for you","subtitle":"Which supplier?","options":[]}}"#)
        XCTAssertEqual(HandoffQuestion.text(of: plain), "Which supplier?")
    }

    func testAQuestionThePersonAlreadyAnsweredIsNotOfferedTwice() {
        let asked = decode(#"{"id":"q1","role":"bot","kind":"text","at":5,"text":"NEEDS INPUT: Should I count the back room too?"}"#)
        // a teammate bot's follow-up is stored with peerAsk and no from
        let followUp = decode(#"{"id":"f","role":"user","kind":"text","at":6,"text":"Any news?","peerAsk":{"botId":"wren","name":"Wren"}}"#)
        let page = [asked, followUp]
        XCTAssertEqual(HandoffQuestion.reading(page, questionMessageId: "q1")?.answered, false)
        // another signed-in person's line carries sender and is not this person's answer
        let other = page + [decode(#"{"id":"o","role":"user","kind":"text","at":8,"text":"Count it.","sender":{"name":"Sam","id":"pr_sam"}}"#)]
        XCTAssertEqual(HandoffQuestion.reading(other, questionMessageId: "q1", viewerId: "pr_me")?.answered, false)
        XCTAssertEqual(HandoffQuestion.reading(other, questionMessageId: "q1")?.answered, false)
        // a line an interface relayed, or one that names a speaker in from, is not an answer
        let relayed = [asked, decode(#"{"id":"rl","role":"user","kind":"text","at":8,"text":"Count it.","relayed":true}"#)]
        XCTAssertEqual(HandoffQuestion.reading(relayed, questionMessageId: "q1", viewerId: "pr_me")?.answered, false)
        let spoken = [asked, decode(#"{"id":"sp","role":"user","kind":"text","at":8,"text":"Count it.","from":{"botId":"wren","name":"Wren","color":"blue"}}"#)]
        XCTAssertEqual(HandoffQuestion.reading(spoken, questionMessageId: "q1")?.answered, false)
        // an application they authorized is not them, though its line carries their sender
        let application = [asked, decode(#"{"id":"ap","role":"user","kind":"text","at":8,"text":"Count it.","application":"Osprey Desk","sender":{"name":"Me","id":"pr_me"}}"#)]
        XCTAssertEqual(HandoffQuestion.reading(application, questionMessageId: "q1", viewerId: "pr_me")?.answered, false)
        // the person's own line: no sender, or sender is the viewer
        let answered = page + [decode(#"{"id":"a","role":"user","kind":"text","at":7,"text":"Yes, the back room too."}"#)]
        XCTAssertEqual(HandoffQuestion.reading(answered, questionMessageId: "q1")?.answered, true)
        let named = page + [decode(#"{"id":"a2","role":"user","kind":"text","at":7,"text":"Yes, the back room too.","sender":{"name":"Ada","id":"pr_me"}}"#)]
        XCTAssertEqual(HandoffQuestion.reading(named, questionMessageId: "q1", viewerId: "pr_me")?.answered, true)
    }

    func testTheCardAnswersTheTeammateInItsWorkThreadAndSaysTheLateAnswerGoesThereOnly() throws {
        let outcome = try XCTUnwrap(result(outcome: expired).tool?.outcome)
        let worker = IncomingAsker(botId: "nimbus", name: "Nimbus", agent: false)
        let card = HandoffQuestion.card(outcome, reading: .init(question: "Should I count the back room too?", answered: false), worker: worker)
        XCTAssertEqual(card.kind, "question")
        XCTAssertEqual(card.botId, "nimbus")
        XCTAssertEqual(card.threadId, "w1")
        XCTAssertEqual(card.sourceMessageId, "q1")
        XCTAssertEqual(card.items.map(\.text), ["Should I count the back room too?"])
        XCTAssertEqual(card.openedBy?.name, "Wren")
        XCTAssertTrue(card.isWaiting)
        XCTAssertFalse(HandoffQuestion.card(outcome, reading: .init(question: "?", answered: true), worker: worker).isWaiting)
        XCTAssertEqual(HandoffQuestion.lateAnswerNote(outcome, worker: "Nimbus", words: en),
                       "Wren was told this work expired and will not get your answer by itself. Your answer goes to Nimbus only.")
        XCTAssertEqual(HandoffQuestion.lateAnswerNote(outcome, worker: "Nimbus", words: fr),
                       "Wren a été avisé que ce travail a expiré et ne recevra pas ta réponse par lui-même. Ta réponse va à Nimbus seulement.")
        var alone = outcome
        alone.askedBy = nil
        XCTAssertEqual(HandoffQuestion.lateAnswerNote(alone, worker: "Nimbus", words: en),
                       "The bot that asked was told this work expired and will not get your answer by itself. Your answer goes to Nimbus only.")
    }

    // MARK: a result whose request is on an older page

    func testAResultWhoseRequestIsNotOnThePageIsItsOwnAnswerFromLine() throws {
        for threads in [false, true] {
            let line = try XCTUnwrap(lines([result(outcome: expired)], threads: threads).first, "threads \(threads)")
            XCTAssertEqual(line.verb, .answerFrom)
            XCTAssertEqual(line.askers.map(\.name), ["Nimbus"])
            XCTAssertEqual(line.outcome?.reason, "no_answer")
            XCTAssertNil(line.exchanges[0].reply, "never the stored English name")
            XCTAssertEqual(line.awaited?.worker.botId, "nimbus")
        }
        // with its receipt on the page, it is read behind the receipt's name
        XCTAssertEqual(lines([receipt(), result(outcome: expired)]).map(\.verb), [.askedBy])
        // a completed answer reads its words; two in a row fold into one line
        let done = [result("1", at: 1, outcome: #"{"status":"completed","threadId":"w1"}"#, ok: true, name: "Nimbus replied"),
                    result("2", at: 2, outcome: #"{"status":"completed","threadId":"w2"}"#, ok: true, name: "Nimbus replied")]
        XCTAssertEqual(lines(done).map(\.exchanges.count), [2])
        // an answer never folds into a line of requests received
        XCTAssertEqual(lines([receipt("1", at: 1), done[1]]).map(\.verb), [.askedBy, .answerFrom])
    }

    // MARK: the conversation list

    func testTheListSaysARequestReceivedInTheReadersLanguage() {
        XCTAssertEqual(rosterPreview([receipt()], detail: .full, words: en, selfBotId: "nimbus"), "Asked by Wren")
        XCTAssertEqual(rosterPreview([receipt()], detail: .full, words: fr, selfBotId: "nimbus"), "Demandé par Wren")
        // done, and stored before the record: the same words
        let done = result(outcome: #"{"status":"completed","threadId":"w1"}"#, ok: true, name: "Nimbus replied")
        XCTAssertEqual(rosterPreview([receipt(), done], detail: .full, words: fr, selfBotId: "nimbus"), "Demandé par Wren")
        // the bot that sent the work keeps its own line
        XCTAssertEqual(rosterPreview([sent()], detail: .full, words: fr, selfBotId: "wren"), "Sent to Nimbus")
    }

    func testTheRowOfTheBotThatAskedNamesTheTeammate() {
        let asked = result(outcome: expired)
        XCTAssertEqual(rosterPreview([sent(), asked], detail: .full, words: en, selfBotId: "wren"), "Nimbus's work expired: no answer from you in 4 h")
        XCTAssertEqual(rosterPreview([sent(), asked], detail: .full, words: fr, selfBotId: "wren"), "Le travail de Nimbus a expiré : tu n'as pas répondu en 4 h")
        // its receipt on an older page: the same line
        XCTAssertEqual(rosterPreview([asked], detail: .full, words: en, selfBotId: "wren"), "Nimbus's work expired: no answer from you in 4 h")
        // the teammate's own row still says who the work was for
        XCTAssertEqual(rosterPreview([result(outcome: expired)], detail: .full, words: en, selfBotId: "nimbus"), "Work for Wren expired: no answer from you in 4 h")
    }

    // MARK: the native catalog

    func testTheNativeCatalogCarriesTheDesktopWords() throws {
        let data = try Data(contentsOf: Self.root.appendingPathComponent("ios/App/Localizable.xcstrings"))
        let strings = try XCTUnwrap((try JSONSerialization.jsonObject(with: data) as? [String: Any])?["strings"] as? [String: Any])
        func native(_ key: String, _ lang: String) -> String? {
            (((strings[key] as? [String: Any])?["localizations"] as? [String: Any])?[lang] as? [String: Any])
                .flatMap { ($0["stringUnit"] as? [String: Any])?["value"] as? String }
        }
        let keys = Self.english.keys.filter { $0.hasPrefix("chat.handoffOutcome.") } + [
            "chat.incoming.answerFrom", "chat.incoming.askedBy", "sidebar.preview.handoffOutcome", "sidebar.preview.handoffOutcomeAlone",
        ]
        XCTAssertGreaterThan(keys.count, 20)
        for key in keys {
            XCTAssertEqual(native(key, "en"), Self.english[key], "\(key) (en)")
            XCTAssertEqual(native(key, "fr"), Self.french[key], "\(key) (fr)")
        }
    }

    // MARK: a question does not outlive the right to read it

    private func awaitedOutcome() -> HandoffOutcome {
        HandoffOutcome(
            status: "expired", reason: "no_answer", waitMs: 14_400_000, threadId: "w1",
            questionMessageId: "q1", askedBy: .init(botId: "wren", name: "Wren")
        )
    }

    private func askedQuestion() -> Message {
        decode(#"{"id":"q1","role":"bot","kind":"text","at":5,"text":"NEEDS INPUT: Should I count the back room too?"}"#)
    }

    /// A refused read drops the question an earlier read kept. The store is
    /// keyed by message id only, and reopening the conversation reads again
    /// while keeping the words so the line does not flash empty. Without
    /// clearing on a refusal, a person who can no longer read the work
    /// thread still sees the question and Answer now.
    @MainActor
    func testARefusedReadClearsTheQuestionAnEarlierReadKept() async {
        let store = HandoffQuestions()
        let outcome = awaitedOutcome()
        let question = askedQuestion()
        await store.load(outcome, viewerId: "pr_me", client: FixedHandoffPage(messages: [question]))
        XCTAssertEqual(store.readings["q1"]?.question, "Should I count the back room too?")
        store.reopen("q1")
        await store.load(outcome, viewerId: "pr_me", client: FixedHandoffPage(status: 403))
        XCTAssertNil(store.readings["q1"])
        // a refusal is not tried again until the conversation reopens
        let again = CountingHandoffPage(messages: [question])
        await store.load(outcome, viewerId: "pr_me", client: again)
        XCTAssertEqual(again.calls, 0)
    }

    /// A page that no longer holds the question drops the words kept from
    /// the earlier read. Without that, the line keeps showing them.
    @MainActor
    func testAPageWithNoQuestionClearsTheQuestionAnEarlierReadKept() async {
        let store = HandoffQuestions()
        let outcome = awaitedOutcome()
        await store.load(outcome, viewerId: "pr_me", client: FixedHandoffPage(messages: [askedQuestion()]))
        XCTAssertNotNil(store.readings["q1"])
        store.reopen("q1")
        let gone = decode(#"{"id":"q1","role":"bot","kind":"text","at":5,"text":"Done."}"#)
        await store.load(outcome, viewerId: "pr_me", client: FixedHandoffPage(messages: [gone]))
        XCTAssertNil(store.readings["q1"])
    }

    /// clear() drops every stored question and the already-read marks. Without
    /// it the words stay for the life of the process, and the next person on
    /// the device still sees the question. A later read is allowed again.
    @MainActor
    func testClearDropsTheQuestionsAndAllowsAnotherRead() async {
        let store = HandoffQuestions()
        let outcome = awaitedOutcome()
        let question = askedQuestion()
        await store.load(outcome, viewerId: "pr_me", client: FixedHandoffPage(messages: [question]))
        XCTAssertNotNil(store.readings["q1"])
        store.clear()
        XCTAssertNil(store.readings["q1"])
        let again = CountingHandoffPage(messages: [question])
        await store.load(outcome, viewerId: "pr_me", client: again)
        XCTAssertEqual(again.calls, 1)
        XCTAssertEqual(store.readings["q1"]?.question, "Should I count the back room too?")
    }
}

/// One page, or a refusal, of the work thread.
private struct FixedHandoffPage: HandoffQuestionClient {
    var messages: [Message] = []
    var status: Int?

    func messagesAround(threadId: String, messageId: String) async throws -> [Message] {
        if let status { throw APIError.status(code: status, message: nil) }
        return messages
    }
}

/// Counts how many times the work thread is read.
private final class CountingHandoffPage: HandoffQuestionClient, @unchecked Sendable {
    let messages: [Message]
    var calls = 0

    init(messages: [Message]) { self.messages = messages }

    func messagesAround(threadId: String, messageId: String) async throws -> [Message] {
        calls += 1
        return messages
    }
}
