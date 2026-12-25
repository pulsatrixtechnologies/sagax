// The server's fixed English sentences, worded on the phone (ServerText.swift).
// The package's tests run without the app's catalog, so a sentence reads as
// its English key here.
import XCTest
@testable import CompanionCore

final class ServerTextTests: XCTestCase {
    func testAnUnknownSentenceStaysAsTheServerWroteIt() {
        XCTAssertEqual(ServerText.localized("disk is 100% full"), "disk is 100% full")
    }

    func testASentenceWithADashIsLookedUpWithAColon() {
        let sentence = "too many incorrect codes \u{2014} start pairing again"
        XCTAssertEqual(ServerText.catalogKey(sentence), "too many incorrect codes: start pairing again")
        XCTAssertEqual(ServerText.catalogKey("the engine stopped"), "the engine stopped")
        // Without an entry the server's own words stay as they came.
        XCTAssertEqual(ServerText.localized(sentence), sentence)
    }

    func testALockoutShowsItsEndOnThisDevicesClock() throws {
        let now = Date(timeIntervalSince1970: 1_790_000_000)
        let shown = try XCTUnwrap(ServerText.lockedPairing("too many wrong codes from this device — try again at 14:05 UTC", now: now))
        XCTAssertTrue(shown.hasPrefix("Too many wrong codes from this device."))
        XCTAssertFalse(shown.contains("UTC"))
        XCTAssertNil(ServerText.lockedPairing("that pairing credential is not right"))
    }

    func testAStoppedTurnWithANumberIsReworded() {
        XCTAssertEqual(ServerText.stoppedTurn("no activity for 20 minutes, so the turn was stopped"), "No activity for 20 minutes, so the turn was stopped.")
        XCTAssertNotNil(ServerText.stoppedTurn("the command `npm test` ran for 12 minutes without finishing and looks stuck, so the turn was stopped"))
        XCTAssertNil(ServerText.stoppedTurn("the engine stopped"))
    }

    func testTeamNoteCounts() {
        XCTAssertEqual(ServerText.teamNotes("1 team note"), "1 team note")
        XCTAssertEqual(ServerText.teamNotes("3 team notes"), "3 team notes")
        XCTAssertNil(ServerText.teamNotes("team notes"))
    }

    func testAnUnnamedThreadAndTheUntouchedQuickReplies() {
        XCTAssertEqual(ThreadTitle.shown("New thread"), "New thread")
        XCTAssertEqual(ThreadTitle.shown("Budget"), "Budget")
        XCTAssertEqual(QuickReply.defaults.map(\.localized), QuickReply.defaults)
        let mine = QuickReply(id: "default.diff", title: "Mon diff", prompt: "Montre", icon: "sparkles")
        XCTAssertEqual(mine.localized, mine)
    }
}

final class FailedTurnWordsTests: XCTestCase {
    func testAFailedTurnReadsAsItsCause() {
        XCTAssertEqual(FailedTurnWords.shown("error: the engine stopped"), "the engine stopped")
        XCTAssertEqual(FailedTurnWords.shown("error: turn stopped"), "Turn stopped")
        XCTAssertEqual(FailedTurnWords.shown("Bash"), "Bash")
    }
}
