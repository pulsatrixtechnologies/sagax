import XCTest
@testable import CompanionCore

/// The phone reads the computer's picture answer; it never judges a model.
final class PictureSupportTests: XCTestCase {
    private func bot(_ extra: String = "", tasks: String = "") throws -> Bot {
        let json = """
        {"id":"ada","threadId":"t-main","name":"Ada","title":"","description":"","notifications":false,
         "color":"green","unread":false,"modelSelection":{"instanceId":"writer","model":"nimbus-large"},
         "createdAt":1\(extra)\(tasks)}
        """
        return try JSONDecoder().decode(Bot.self, from: Data(json.utf8))
    }

    private func room(_ extra: String = "") throws -> Room {
        let json = """
        {"id":"crew","threadId":"t-crew","name":"Crew","memberIds":["ada","scout"],
         "defaultResponder":{"kind":"member","botId":"ada"},"bulletin":"","unread":false,"createdAt":1\(extra)}
        """
        return try JSONDecoder().decode(Room.self, from: Data(json.utf8))
    }

    func testAnOlderComputerPublishesNoAnswer() throws {
        XCTAssertNil(PictureSupport.published(bot: try bot()))
        XCTAssertNil(PictureSupport.published(room: try room(), memberId: "ada"))
    }

    func testTheBotAnswerIsReadAsSent() throws {
        XCTAssertEqual(PictureSupport.published(bot: try bot(",\"picturesAccepted\":true")), true)
        XCTAssertEqual(PictureSupport.published(bot: try bot(",\"picturesAccepted\":false")), false)
    }

    func testAThreadOnItsOwnModelAnswersForItself() throws {
        let tasks = """
        ,"tasks":[{"threadId":"t-main","title":"Main","createdAt":1,"picturesAccepted":false},
                  {"threadId":"t-side","title":"Side","createdAt":2,"picturesAccepted":true},
                  {"threadId":"t-old","title":"Old","createdAt":3}]
        """
        let ada = try bot(",\"picturesAccepted\":true", tasks: tasks)
        XCTAssertEqual(PictureSupport.published(bot: ada), false)
        XCTAssertEqual(PictureSupport.published(bot: ada, threadId: "t-side"), true)
        // a thread with no answer of its own, and a thread the phone does not hold: the bot's answer
        XCTAssertEqual(PictureSupport.published(bot: ada, threadId: "t-old"), true)
        XCTAssertEqual(PictureSupport.published(bot: ada, threadId: "t-gone"), true)
    }

    func testAChannelAnswersPerMemberAndSaysNothingForAMemberWithNoEngine() throws {
        let crew = try room(",\"memberImageSupport\":{\"ada\":true,\"scout\":false}")
        XCTAssertEqual(PictureSupport.published(room: crew, memberId: "ada"), true)
        XCTAssertEqual(PictureSupport.published(room: crew, memberId: "scout"), false)
        XCTAssertNil(PictureSupport.published(room: crew, memberId: "guest"))
    }
}
