// Continuous voice call on the watch (#5649, D-20261128-031): call id prefix,
// when continuous is offered (realtimeCallReady), silence-gated turn end, and
// the WCSession relay message shape.
import XCTest
@testable import CompanionCore

final class WatchCallTests: XCTestCase {
    func testCallIdIsAWatchContinuousCall() {
        let id = WatchCall.callId()
        XCTAssertTrue(id.hasPrefix(WatchCall.callPrefix))
        // hold-to-talk stays on WatchTalk.callPrefix ("watch-"); continuous is
        // "watch-call-", so a hold id never matches the continuous prefix
        XCTAssertFalse(WatchTalk.callId().hasPrefix(WatchCall.callPrefix))
        XCTAssertFalse(id.hasPrefix("ptt-"))
        XCTAssertNotEqual(id.prefix(5), "call-")
        // server/voice/voice-call-prompt.ts CALL_ID
        XCTAssertNotNil(id.range(of: #"^[A-Za-z0-9_-]{8,80}$"#, options: .regularExpression))
        XCTAssertNotEqual(id, WatchCall.callId())
    }

    /// Continuous call follows the phone's live-call gate (`realtimeCallReady`),
    /// not hold-to-talk's any-STT `available` (#5129 / WatchTalk.offersHold).
    func testContinuousIsOfferedFromRealtimeCallReadyNotOnlyAvailable() throws {
        let realtime = #"{"provider":"xai","available":true,"via":"speaker-key","realtime":true}"#
        XCTAssertTrue(WatchCall.offersContinuous(try status(realtime)))
        XCTAssertTrue(WatchTalk.offersHold(try status(realtime)))

        // available but not on the realtime voice: hold yes, continuous no
        let sttOnly = #"{"provider":"xai","available":true,"via":"speaker-key","realtime":false,"providers":{"tts":["openai"],"stt":["openai"]},"tts":"openai","stt":"openai"}"#
        XCTAssertFalse(WatchCall.offersContinuous(try status(sttOnly)))
        XCTAssertTrue(WatchTalk.offersHold(try status(sttOnly)))

        // older server with no realtime field: phone keeps the call
        let legacy = #"{"provider":"xai","available":true,"via":"org-key"}"#
        XCTAssertTrue(WatchCall.offersContinuous(try status(legacy)))

        let refused = #"{"provider":"xai","available":false,"refusal":{"cause":"no_credentials"}}"#
        XCTAssertFalse(WatchCall.offersContinuous(try status(refused)))
        XCTAssertFalse(WatchCall.offersContinuous(nil))
    }

    func testSilenceAfterSpeechEndsTheTurn() {
        let quiet = Array(repeating: 0.001, count: 20)
        XCTAssertFalse(WatchCall.shouldEndTurn(levels: quiet, elapsedSeconds: 2))

        var levels = Array(repeating: 0.05, count: 10)
        levels += Array(repeating: 0.001, count: Int(ceil(WatchCall.silenceSeconds / WatchCall.levelInterval)))
        XCTAssertTrue(WatchCall.shouldEndTurn(levels: levels, elapsedSeconds: 2))
    }

    func testMaxTurnSecondsEndsEvenWithoutSilence() {
        let loud = Array(repeating: 0.1, count: 50)
        XCTAssertFalse(WatchCall.shouldEndTurn(levels: loud, elapsedSeconds: WatchCall.maxTurnSeconds - 1))
        XCTAssertTrue(WatchCall.shouldEndTurn(levels: loud, elapsedSeconds: WatchCall.maxTurnSeconds))
    }

    func testTooShortSpeechDoesNotEndYet() {
        var levels = Array(repeating: 0.05, count: 2)
        levels += Array(repeating: 0.001, count: 30)
        XCTAssertFalse(WatchCall.shouldEndTurn(levels: levels, elapsedSeconds: 0.2))
    }

    func testRelayStartAndEndMessages() {
        let start = WatchCallRelay.startMessage(botId: "pixel", threadId: "main")
        XCTAssertEqual(WatchCallRelay.parseStart(start)?.botId, "pixel")
        XCTAssertEqual(WatchCallRelay.parseStart(start)?.threadId, "main")
        XCTAssertNil(WatchCallRelay.parseStart([WatchCallRelay.startKey: true, WatchCallRelay.botIdKey: ""]))
        XCTAssertTrue(WatchCallRelay.isEnd(WatchCallRelay.endMessage()))
        XCTAssertFalse(WatchCallRelay.isEnd(start))
        XCTAssertTrue(WatchCallRelay.isEndedNotice([WatchCallRelay.endedKey: true]))
    }

    private func status(_ json: String) throws -> VoiceModeStatus {
        try JSONDecoder().decode(VoiceModeStatus.self, from: Data(json.utf8))
    }
}
