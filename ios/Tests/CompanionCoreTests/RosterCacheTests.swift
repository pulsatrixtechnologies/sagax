import Foundation
import XCTest
@testable import CompanionCore

final class RosterCacheTests: XCTestCase {
    private var directory: URL!

    override func setUp() {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: directory)
    }

    private func state() throws -> CompanionState {
        let messages = (1...14).map { #"{"id":"m\#($0)","role":"bot","kind":"text","at":\#($0),"text":"line \#($0)"}"# }
        let json = #"""
        {"bots":[{"id":"b1","threadId":"t1","name":"Nova","title":"Helper","description":"","notifications":true,"color":"green","unread":true,
        "modelSelection":{"instanceId":"claude","model":"sonnet"},"createdAt":1,"busy":true,"activity":"working",
        "messages":[\#(messages.joined(separator: ","))]}],
        "groups":[],"sections":["Work"]}
        """#
        var state = CompanionState()
        state.hydrate(try JSONDecoder().decode(Fleet.self, from: Data(json.utf8)))
        return state
    }

    func testTheLastRosterComesBackWithoutAnythingInFlight() throws {
        try RosterCache(state: state(), token: "token-a").write(connectionID: "c1", in: directory)

        let restored = try XCTUnwrap(RosterCache.read(connectionID: "c1", token: "token-a", in: directory)).state()

        XCTAssertEqual(restored.bots.map(\.name), ["Nova"])
        XCTAssertEqual(restored.sectionOrder, ["Work"])
        XCTAssertTrue(restored.bots[0].unread)
        XCTAssertNil(restored.bots[0].busy)
        XCTAssertNil(restored.bots[0].activity)
        XCTAssertNil(restored.cursor)
        XCTAssertEqual(restored.messages["t1"]?.count, RosterCache.keptMessages)
        XCTAssertEqual(restored.messages["t1"]?.last?.id, "m14")
    }

    func testAnotherSignInReadsNothing() throws {
        try RosterCache(state: state(), token: "token-a").write(connectionID: "c1", in: directory)

        XCTAssertNil(RosterCache.read(connectionID: "c1", token: "token-b", in: directory))
        XCTAssertNil(RosterCache.read(connectionID: "c2", token: "token-a", in: directory))
    }

    func testRemovingForgetsIt() throws {
        try RosterCache(state: state(), token: "token-a").write(connectionID: "c1", in: directory)

        RosterCache.remove(connectionID: "c1", in: directory)

        XCTAssertNil(RosterCache.read(connectionID: "c1", token: "token-a", in: directory))
    }
}
