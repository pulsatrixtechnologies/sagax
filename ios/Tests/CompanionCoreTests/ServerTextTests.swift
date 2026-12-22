// The server's fixed English sentences, worded on the phone (ServerText.swift).
// The package's tests run without the app's catalog, so a sentence reads as
// its English key here.
import XCTest
@testable import CompanionCore

final class ServerTextTests: XCTestCase {
    func testAnUnknownSentenceStaysAsTheServerWroteIt() {
        XCTAssertEqual(ServerText.localized("disk is 100% full"), "disk is 100% full")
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

final class ExpiryAndFailedTurnWordsTests: XCTestCase {
    func testALongDelayReadsInDaysAndAShortOneCountsDown() {
        XCTAssertEqual(ExpiryWords.remaining(10_079 * 60 + 41), "7 days")
        XCTAssertEqual(ExpiryWords.remaining(3 * 3_600 + 5 * 60), "3 h 05")
        XCTAssertEqual(ExpiryWords.remaining(581), "9:41")
    }

    func testAFailedTurnReadsAsItsCause() {
        XCTAssertEqual(FailedTurnWords.shown("error: the engine stopped"), "the engine stopped")
        XCTAssertEqual(FailedTurnWords.shown("error: turn stopped"), "Turn stopped")
        XCTAssertEqual(FailedTurnWords.shown("Bash"), "Bash")
    }
}
