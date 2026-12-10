// [M-20261210-002] How a teammate's work ended, on the phone and the iPad:
// a result row that carries its outcome as data (shared/handoff-outcome.ts)
// reads in the reader's language, with the desktop's own catalog keys
// (src/locales/en.json and fr.json), in the chat's names line and in the
// conversation list; the row's stored English name is never what a person
// reads. A row stored before the record existed keeps its words.
import XCTest
@testable import CompanionCore

final class HandoffOutcomeTests: XCTestCase {
    private static func catalog(_ name: String) -> [String: String] {
        let file = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("src/locales/\(name).json")
        guard let data = try? Data(contentsOf: file),
              let table = (try? JSONSerialization.jsonObject(with: data)) as? [String: String] else { return [:] }
        return table
    }

    private static let english = catalog("en")
    private static let french = catalog("fr")
    private let en = StepWords(locale: Locale(identifier: "en_US")) { HandoffOutcomeTests.english[$0] }
    private let fr = StepWords(locale: Locale(identifier: "fr_CA")) { HandoffOutcomeTests.french[$0] ?? HandoffOutcomeTests.english[$0] }

    override func setUpWithError() throws {
        if Self.english.isEmpty { throw XCTSkip("src/locales/en.json is not beside ios/") }
    }

    private func receipt(_ id: String = "1", at: Double = 1) -> Message {
        let json = """
        {"id":"\(id)","role":"bot","kind":"activity","at":\(at),"from":{"botId":"wren","name":"Wren","color":"blue"},
         "tool":{"name":"Asked by Wren","ok":true,"input":"Count the stock","handoffId":"h\(id)"},
         "threadRef":{"botId":"nimbus","threadId":"w\(id)","title":"Count the stock"}}
        """
        return try! JSONDecoder().decode(Message.self, from: Data(json.utf8))
    }

    private func result(_ id: String = "1", at: Double = 2, outcome: String?, name: String = "Nimbus — expired: the person did not answer within 240m", ok: Bool = false) -> Message {
        let record = outcome.map { ",\"outcome\":\($0)" } ?? ""
        let json = """
        {"id":"r\(id)","role":"bot","kind":"activity","at":\(at),"roomRequest":{"id":"h\(id)","phase":"result"},
         "from":{"botId":"nimbus","name":"Nimbus","color":"green"},
         "tool":{"name":"\(name)","ok":\(ok)\(record)},"threadRef":{"botId":"nimbus","threadId":"w\(id)","title":"Count the stock"}}
        """
        return try! JSONDecoder().decode(Message.self, from: Data(json.utf8))
    }

    private let expired = #"{"status":"expired","reason":"no_answer","waitMs":14400000,"threadId":"w1","questionMessageId":"q1","askedBy":{"botId":"wren","name":"Wren"}}"#

    private func line(_ messages: [Message]) -> IncomingLine? {
        for row in transcriptRows(messages, detail: .full, showThreads: false) {
            if case let .incoming(line) = row { return line }
        }
        return nil
    }

    func testAResultRowDecodesItsOutcomeAndARowWithoutOneStillDecodes() {
        let with = result(outcome: expired)
        XCTAssertEqual(with.tool?.outcome, HandoffOutcome(status: "expired", reason: "no_answer", waitMs: 14_400_000, threadId: "w1", questionMessageId: "q1", askedBy: .init(botId: "wren", name: "Wren")))
        XCTAssertNil(result(outcome: nil).tool?.outcome)
        // a record this app cannot read never fails the row
        XCTAssertNil(result(outcome: #"{"status":7}"#).tool?.outcome)
        XCTAssertEqual(result(outcome: #"{"status":7}"#).tool?.name, "Nimbus — expired: the person did not answer within 240m")
    }

    func testAnExpiredRequestSaysSoInTheReadersLanguageNeverTheStoredEnglishName() throws {
        let line = try XCTUnwrap(line([receipt(), result(outcome: expired)]))
        let outcome = try XCTUnwrap(line.outcome)
        XCTAssertEqual(HandoffOutcomeWords.say(outcome, words: en), "expired: no answer from you in 4 h")
        XCTAssertEqual(HandoffOutcomeWords.say(outcome, words: fr), "a expiré : tu n'as pas répondu en 4 h")
        // behind the name: the request, then the outcome's words; no raw reply bubble
        XCTAssertNil(line.exchanges[0].reply)
        XCTAssertEqual(line.exchanges[0].request, "Count the stock")
        XCTAssertEqual(line.exchanges[0].outcome, outcome)
    }

    func testEachOtherEndingHasItsOwnWords() {
        func say(_ status: String, _ reason: String?) -> String {
            HandoffOutcomeWords.say(HandoffOutcome(status: status, reason: reason, threadId: "w1"), words: en)
        }
        XCTAssertEqual(say("failed", "stalled"), "did not finish: the bot stopped responding")
        XCTAssertEqual(say("failed", "provider_error"), "did not finish: the model returned an error")
        XCTAssertEqual(say("failed", nil), "did not finish")
        XCTAssertEqual(say("failed", "refused"), "was refused: the request could not go through")
        XCTAssertEqual(say("cancelled", "stopped"), "was stopped before it finished")
        XCTAssertEqual(say("expired", "question_gone"), "expired: its question could no longer be answered")
        XCTAssertEqual(say("expired", "never_started"), "expired: it never started")
        XCTAssertEqual(say("expired", "a_reason_from_a_newer_server"), "expired")
        XCTAssertEqual(say("completed", nil), "")
        XCTAssertEqual(HandoffOutcomeWords.duration(90 * 60_000), "1 h 30 m")
        XCTAssertEqual(HandoffOutcomeWords.duration(30 * 60_000), "30 m")
    }

    func testTheConversationListSaysTheSameWords() {
        let messages = [receipt(), result(outcome: expired)]
        XCTAssertEqual(rosterPreview(messages, detail: .full, words: en, selfBotId: "nimbus"), "Work for Wren expired: no answer from you in 4 h")
        XCTAssertEqual(rosterPreview(messages, detail: .full, words: fr, selfBotId: "nimbus"), "Le travail pour Wren a expiré : tu n'as pas répondu en 4 h")
        XCTAssertEqual(rosterPreviewLine(messages, detail: .full, words: en, selfBotId: "nimbus").text, "Work for Wren expired: no answer from you in 4 h")
        // without the catalog (a caller that has none) the line is as before
        XCTAssertEqual(rosterPreview(messages, detail: .full), "Asked by Wren")
    }

    func testTheFailureMarkOfSuchARowLastsUntilTheConversationIsRead() {
        let rows = [receipt(), result(outcome: expired)]
        XCTAssertTrue(lastVisibleStepFailed(rows, unread: true))
        XCTAssertFalse(lastVisibleStepFailed(rows, unread: false))
        // a row stored without the record keeps the rule it had: until a newer row
        let old = [receipt(), result(outcome: nil)]
        XCTAssertTrue(lastVisibleStepFailed(old, unread: false))
        XCTAssertTrue(lastVisibleStepFailed(old))
    }

    func testARowStoredBeforeTheRecordKeepsItsWords() throws {
        let stored = "Nimbus — expired: the person did not answer within 4 h"
        let line = try XCTUnwrap(line([receipt(), result(outcome: nil, name: stored)]))
        XCTAssertNil(line.outcome)
        XCTAssertEqual(line.exchanges[0].reply, stored)
        XCTAssertEqual(rosterPreview([receipt(), result(outcome: nil, name: stored)], detail: .full, words: en, selfBotId: "nimbus"), "Asked by Wren")
    }

    func testACompletedRequestReadsAsBefore() throws {
        let done = result(outcome: #"{"status":"completed","threadId":"w1"}"#, name: "Nimbus replied", ok: true)
        let line = try XCTUnwrap(line([receipt(), done]))
        XCTAssertNil(line.outcome)
        XCTAssertEqual(line.exchanges[0].reply, "Nimbus replied")
    }

    func testARequestThatSaysHowItEndedKeepsALineOfItsOwn() {
        let messages = [
            receipt("1", at: 1), receipt("2", at: 2), receipt("3", at: 3),
            result("2", at: 4, outcome: #"{"status":"expired","reason":"no_answer","waitMs":14400000,"threadId":"w2"}"#),
        ]
        let lines = transcriptRows(messages, detail: .full, showThreads: false).compactMap { row -> IncomingLine? in
            if case let .incoming(line) = row { return line }
            return nil
        }
        XCTAssertEqual(lines.map(\.exchanges.count), [1, 1, 1])
        XCTAssertEqual(lines[1].outcome?.status, "expired")
        XCTAssertNil(lines[0].outcome)
    }
}
