// Watch Listen mode (#5650, D-20261128-032): copy keys, MeetingRecording
// purpose, start/stop haptic names, and the pill elapsed clock.
import XCTest
@testable import CompanionCore

final class WatchListenTests: XCTestCase {
    func testCopyKeysSayListenNotMeeting() {
        XCTAssertEqual(WatchListen.Copy.title, "Listen")
        XCTAssertEqual(WatchListen.Copy.start, "Listen")
        XCTAssertEqual(WatchListen.Copy.stop, "Stop")
        XCTAssertEqual(WatchListen.Copy.listening, "Listening")
        XCTAssertEqual(WatchListen.Copy.title, WatchListen.Copy.start)
        XCTAssertNotEqual(WatchListen.Copy.title, "Meeting")
        XCTAssertNotEqual(WatchListen.Copy.start, "Listen to the meeting")
    }

    /// The session purpose stays meeting; only the watch UI says Listen.
    func testSessionPurposeStaysMeeting() {
        XCTAssertEqual(MeetingRecording.purpose, "meeting")
        XCTAssertEqual(MeetingRecording.speakerKey, "room")
    }

    func testStartAndStopHapticNames() {
        XCTAssertEqual(WatchListen.startHaptic, "start")
        XCTAssertEqual(WatchListen.stopHaptic, "stop")
        XCTAssertNotEqual(WatchListen.startHaptic, WatchListen.stopHaptic)
    }

    func testElapsedSecondsNeverNegative() {
        let start = Date(timeIntervalSince1970: 1_000)
        XCTAssertEqual(WatchListen.elapsedSeconds(startedAt: nil, now: start), 0)
        XCTAssertEqual(WatchListen.elapsedSeconds(startedAt: start, now: start), 0)
        XCTAssertEqual(WatchListen.elapsedSeconds(startedAt: start, now: start.addingTimeInterval(754)), 754)
        XCTAssertEqual(WatchListen.elapsedSeconds(startedAt: start, now: start.addingTimeInterval(-3)), 0)
    }

    /// Hub and chat idle entries use the same Listen label as the screen title.
    func testListenEntryMatchesChosenBotHubWording() {
        XCTAssertEqual(WatchListen.Copy.title, "Listen")
        XCTAssertEqual(WatchChosenBot.storageKey, "watch.chosenBotId")
    }
}
