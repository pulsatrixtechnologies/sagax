import XCTest
@testable import CompanionCore

final class RemoteViewerLifecycleTests: XCTestCase {
    func testASystemAlertKeepsControlAndTheBackgroundReleasesIt() {
        var life = RemoteViewerLifecycle()
        XCTAssertEqual(life.scene(.inactive), .liftInputs)
        XCTAssertEqual(life.scene(.active), .none)
        XCTAssertEqual(life.scene(.inactive), .liftInputs)
        XCTAssertEqual(life.scene(.background), .releaseControl)
    }

    func testALongLockReopensTheStreamOnReturn() {
        var life = RemoteViewerLifecycle()
        life.started()
        life.pictured()
        _ = life.scene(.background)
        life.dropped()
        XCTAssertFalse(life.gaveUp(), "nothing reopens in the background")
        XCTAssertEqual(life.scene(.inactive), .liftInputs)
        XCTAssertEqual(life.scene(.active), .reconnect)
    }

    func testAReturnDuringAnExpiredReconnectionStartsANewOneOnce() {
        var life = RemoteViewerLifecycle()
        life.started()
        _ = life.scene(.background)
        life.dropped()
        XCTAssertEqual(life.scene(.active), .none, "the attempt under way is left alone")
        XCTAssertTrue(life.gaveUp())
        life.started()
        life.dropped()
        XCTAssertFalse(life.gaveUp(), "one return gives one new window")
    }

    func testALiveStreamAndAnEndedSessionAreLeftAlone() {
        var life = RemoteViewerLifecycle()
        life.started()
        life.pictured()
        _ = life.scene(.background)
        XCTAssertEqual(life.scene(.active), .none)
        life.stopped()
        _ = life.scene(.background)
        XCTAssertEqual(life.scene(.active), .none)
    }

    func testAnAlertDoesNotReopenAStream() {
        var life = RemoteViewerLifecycle()
        life.started()
        life.dropped()
        XCTAssertFalse(life.gaveUp())
        _ = life.scene(.inactive)
        XCTAssertEqual(life.scene(.active), .none)
    }

    /// The server drops what passes 200 key, button and text events a second
    /// (INPUT_EVENTS_PER_SECOND in remote-control-session.ts).
    func testALongPasteStaysUnderTheServersInputRate() throws {
        var keyboard = RemoteKeyboardTranslator()
        var batcher = ComputerInputBatcher()
        var wire = RemoteWire()
        let lines = (0..<400).map { "line \($0)" }
        batcher.append(contentsOf: keyboard.insert(lines.joined(separator: "\n")))

        var clock = 0.0
        var sent = [(at: Double, count: Int)]()
        var typed = ""
        while !batcher.isEmpty {
            for message in try wire.messages(batcher.drain(), width: 100, height: 100) {
                let body = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(message.text.utf8)) as? [String: Any])
                let events = try XCTUnwrap(body["e"] as? [[String: Any]])
                sent.append((clock, events.count))
                for event in events {
                    if let text = event["s"] as? String { typed += text }
                    if event["k"] as? Int == 13, event["d"] as? Int == 1 { typed += "\n" }
                }
                clock += Double(message.pauseNanoseconds) / 1_000_000_000
            }
        }
        XCTAssertEqual(typed, lines.joined(separator: "\n"))
        for start in sent {
            let window = sent.filter { $0.at >= start.at && $0.at < start.at + 1 }.reduce(0) { $0 + $1.count }
            XCTAssertLessThanOrEqual(window, 200)
        }
    }

    func testMovesAreNotSlowedDown() throws {
        var wire = RemoteWire()
        let messages = try wire.messages([.move(dx: 1, dy: 1)], width: 100, height: 100)
        XCTAssertEqual(messages.map(\.pauseNanoseconds), [0])
    }
}
