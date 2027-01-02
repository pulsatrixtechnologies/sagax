import XCTest
@testable import CompanionCore

/// A bot that waits for the person is never drawn asleep (#11390).
final class BotWaitsTests: XCTestCase {
    private func bot(_ extra: String) throws -> Bot {
        try JSONDecoder().decode(Bot.self, from: Data("""
        {"id":"scout","threadId":"main","name":"Scout","title":"","description":"","notifications":true,
         "color":"green","unread":false,"modelSelection":{"instanceId":"e","model":"m"},"createdAt":1\(extra)}
        """.utf8))
    }

    func testACardOnTheBotOrOnATopicWaits() throws {
        XCTAssertTrue(try bot(#","activity":"waiting-on-you""#).waitsForPerson(last: nil))
        XCTAssertTrue(try bot(#","tasks":[{"threadId":"t","title":"T","createdAt":1,"activity":"waiting-on-you"}]"#).waitsForPerson(last: nil))
        XCTAssertFalse(try bot(#","activity":"idle""#).waitsForPerson(last: nil))
    }
}
