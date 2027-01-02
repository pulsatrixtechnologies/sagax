import XCTest
@testable import CompanionCore

final class CallMotionTests: XCTestCase {
    func testEitherSideWakesImmediatelyAndSilenceDrains() {
        for phase in [CallPhase.listening, .hearing, .thinking, .speaking, .interrupted] {
            let state = CallState(phase: phase)
            XCTAssertEqual(CallMotion.mode(state, sound: CallMotion.audible(mic: 0.03, bot: 0)), .live)
            XCTAssertEqual(CallMotion.mode(state, sound: CallMotion.audible(mic: 0, bot: 0.02)), .live)
            XCTAssertEqual(CallMotion.mode(state, sound: CallMotion.audible(mic: 0.002, bot: 0)), .drain)
        }
    }

    func testStoppedEvenWithStaleSound() {
        for state in [CallState.initial, CallState(phase: .held), CallState(phase: .ended)] {
            XCTAssertEqual(CallMotion.mode(state, sound: true), .rest)
        }
        let active = CallState(phase: .listening)
        XCTAssertEqual(CallMotion.mode(active, sound: true, visible: false), .rest)
        XCTAssertEqual(CallMotion.mode(CallState(phase: .speaking, muted: true), sound: true), .live)
        XCTAssertTrue(CallMotion.drain.movesFace(.thinking))
        XCTAssertTrue(CallMotion.drain.movesFace(.speaking))
        XCTAssertFalse(CallMotion.drain.movesFace(.listening))
        XCTAssertFalse(CallMotion.rest.movesFace(.thinking))
        XCTAssertEqual(CallMotion.mode(active, sound: true, running: false), .rest)
    }

    func testOnlyAnExistingWaveCanDrain() {
        XCTAssertFalse(CallMotion.drain.drawsWave(hasHistory: false))
        XCTAssertTrue(CallMotion.drain.drawsWave(hasHistory: true))
        XCTAssertFalse(CallMotion.rest.drawsWave(hasHistory: true))
        XCTAssertTrue(CallMotion.live.drawsWave(hasHistory: false))
    }

    func testFailedMicrophoneCanLeaveAListeningCall() {
        let state = CallMachine.step(.initial, .failed).state
        XCTAssertEqual(state.phase, .listening)
        XCTAssertEqual(CallMotion.mode(state, sound: true, running: false), .rest)
    }

    func testWaveDrainsAtThirtyColumnsPerSecondAndRestartsWithoutBackfill() {
        let wave = WaveHistory()
        wave.advance(to: 0, mic: 0.1, bot: 0, columns: 3)
        wave.advance(to: 0.01, mic: 0, bot: 0, columns: 3)
        XCTAssertEqual(wave.mic.last!, 0.9, accuracy: 0.001)
        wave.advance(to: 0.07, mic: 0, bot: 0, columns: 3)
        XCTAssertGreaterThan(wave.mic[0], 0)
        wave.advance(to: 0.11, mic: 0, bot: 0, columns: 3)
        XCTAssertEqual(wave.mic, [0, 0, 0])
        wave.reset()
        wave.advance(to: 42, mic: 0, bot: 1, columns: 3)
        XCTAssertEqual(wave.bot, [0, 0, 1])
    }
}
