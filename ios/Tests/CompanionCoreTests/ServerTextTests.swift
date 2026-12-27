// The server's fixed English sentences, worded on the phone (ServerText.swift).
// The package's tests run without the app's catalog, so a sentence reads as
// its English key here.
import XCTest
@testable import CompanionCore

final class ServerTextTests: XCTestCase {
    func testAnUnknownSentenceStaysAsTheServerWroteIt() {
        XCTAssertEqual(ServerText.localized("disk is 100% full"), "disk is 100% full")
    }

    // A sentence the app's catalog knows comes back translated; one it does
    // not know comes back as the server wrote it. The lookup is the app's
    // catalog read from source (Bundle.main has none under swift test).
    func testAKnownSentenceIsLookedUpAndAnUnknownOneStays() throws {
        let data = try Data(contentsOf: sourceRoot.appendingPathComponent("App/Localizable.xcstrings"))
        let catalog = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let strings = try XCTUnwrap(catalog["strings"] as? [String: Any])
        let lookup: ServerText.Lookup = { key in
            let localizations = (strings[key] as? [String: Any])?["localizations"] as? [String: Any]
            let fr = (localizations?["fr"] as? [String: Any])?["stringUnit"] as? [String: Any]
            return fr?["value"] as? String ?? key
        }
        for sentence in ["turn interrupted \u{2014} Sagax restarted", "Couldn't deliver that answer \u{2014} the request is no longer open, so the action was not run"] {
            let value = ServerText.localized(sentence, lookup: lookup)
            XCTAssertNotEqual(value, sentence, "a catalog-known sentence is looked up under its catalog key")
            XCTAssertFalse(value.contains("\u{2014}"))
        }
        for key in ["Approval needed", "Bot's computer", "New thread", "Page saved: %@"] + QuickReply.defaults.map(\.title) {
            XCTAssertNotEqual(lookup(key), key, key)
        }
        let unknown = "disk is 100% full"
        XCTAssertNil(strings[unknown])
        XCTAssertEqual(ServerText.localized(unknown, lookup: lookup), unknown)
    }

    var sourceRoot: URL {
        URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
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

    func testOnlyPageReceiptsMatch() {
        XCTAssertEqual(ServerText.savedPage("Page saved: Board"), "Page saved: Board")
        XCTAssertNil(ServerText.savedPage("Please confirm Page saved: Board"))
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
