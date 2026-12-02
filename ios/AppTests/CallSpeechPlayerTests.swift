import AVFoundation
import XCTest
@testable import Sagax

@MainActor
final class CallSpeechPlayerTests: XCTestCase {
    private final class SpeechSource: CallSpeechSourcing {
        let buffer: AVAudioPCMBuffer
        var requests: [String] = []
        var nextStream: CallSpeechAudio?

        init(format: AVAudioFormat) throws {
            let frames = AVAudioFrameCount(format.sampleRate * 2)
            buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames))
            buffer.frameLength = frames
            let samples = try XCTUnwrap(buffer.floatChannelData?[0])
            for index in 0..<Int(frames) {
                samples[index] = 0.4 * sin(Float(index) * 0.1)
            }
        }

        func audio(for text: String, speaker: CallSpeaker?) -> CallSpeechAudio {
            requests.append(text)
            if let nextStream {
                self.nextStream = nil
                return nextStream
            }
            return CallSpeechAudio { continuation in
                continuation.yield(buffer)
                continuation.finish()
            }
        }
    }

    private func speak(_ text: String, using player: CallSpeechPlayer) async {
        let started = expectation(description: text)
        player.onSentenceStart = { sentence, _ in
            XCTAssertEqual(sentence, text)
            started.fulfill()
        }
        player.enqueue(text)
        await fulfillment(of: [started], timeout: 3)
    }

    private func pastFade() async {
        await withCheckedContinuation { continuation in
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(50)) { continuation.resume() }
        }
    }

    private func startRendering(_ io: CallAudioIO) throws {
        try io.start(capture: false, offline: true)
        let preroll = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: io.playFormat, frameCapacity: 512))
        XCTAssertEqual(try io.engine.renderOffline(512, to: preroll), .success)
    }

    /// Read the actual output of the manual graph after the old cut was due.
    private func assertAudible(_ io: CallAudioIO, file: StaticString = #filePath, line: UInt = #line) throws {
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: io.engine.manualRenderingFormat, frameCapacity: 512))
        XCTAssertEqual(try io.engine.renderOffline(512, to: buffer), .success, file: file, line: line)
        let samples = try XCTUnwrap(buffer.floatChannelData?[0])
        let peak = UnsafeBufferPointer(start: samples, count: Int(buffer.frameLength)).map { abs($0) }.max() ?? 0
        XCTAssertGreaterThan(peak, 0.1, file: file, line: line)
    }

    func testEngineStopsDuringFadeAndNewSpeechPlaysAfterResume() async throws {
        let io = CallAudioIO()
        let source = try SpeechSource(format: io.playFormat)
        let player = CallSpeechPlayer(io: io, source: source)
        try startRendering(io)
        defer { io.stop() }
        await speak("First", using: player)

        player.cancel()
        io.engine.stop() // a configuration change stops the engine before the owner hears about it
        XCTAssertTrue(io.running)
        XCTAssertFalse(io.engine.isRunning)
        await pastFade()
        XCTAssertFalse(io.voice.isPlaying)

        let idle = expectation(description: "speech received while the engine is stopped")
        player.onIdle = { idle.fulfill() }
        player.onSentenceStart = { _, _ in XCTFail("the stopped graph cannot start a sentence") }
        player.enqueue("While stopped")
        await fulfillment(of: [idle], timeout: 3)
        player.onIdle = {}

        // The first chunk arrives before the route resumes. The next chunk
        // is the first audible one and must still announce the sentence.
        var chunks = 0
        source.nextStream = CallSpeechAudio(unfolding: { @MainActor in
            defer { chunks += 1 }
            switch chunks {
            case 0: return source.buffer
            case 1:
                try io.engine.start()
                return source.buffer
            default: return nil
            }
        })
        await speak("After resume", using: player)
        try assertAudible(io)
    }

    func testDetachedVoiceNodeIsNeverRestartedByADelayedCut() async throws {
        let io = CallAudioIO()
        let player = try CallSpeechPlayer(io: io, source: SpeechSource(format: io.playFormat))
        try startRendering(io)
        defer { io.stop() }
        await speak("Before disconnection", using: player)

        player.cancel()
        io.engine.detach(io.voice)
        XCTAssertNil(io.voice.engine)
        await pastFade()
        XCTAssertFalse(player.busy)
        XCTAssertFalse(io.voice.isPlaying)
    }

    func testNewSpeechFlushesTheCutAndCloseLeavesOnlyTheToneNodePlaying() async throws {
        let io = CallAudioIO()
        let source = try SpeechSource(format: io.playFormat)
        let player = CallSpeechPlayer(io: io, source: source)
        try io.start(capture: false, offline: true)
        defer { io.stop() }
        let silence = try XCTUnwrap(AVAudioPCMBuffer.mono(
            Array(repeating: 0, count: Int(source.buffer.frameLength)), sampleRate: io.playFormat.sampleRate
        ))
        source.nextStream = CallSpeechAudio { continuation in
            continuation.yield(silence)
            continuation.finish()
        }
        await speak("First", using: player)

        player.cancel()
        await speak("Replacement", using: player)
        await pastFade()
        try assertAudible(io)

        player.close()
        player.close()
        player.enqueue("After close")
        await pastFade()
        XCTAssertEqual(source.requests, ["First", "Replacement"])
        XCTAssertFalse(player.busy)
        XCTAssertFalse(io.voice.isPlaying)
        XCTAssertTrue(io.tones.isPlaying)
    }

    func testTeardownInvalidatesTheOldCutWhenTheGraphReusesItsNode() async throws {
        let io = CallAudioIO()
        let source = try SpeechSource(format: io.playFormat)
        let player = CallSpeechPlayer(io: io, source: source)
        try io.start(capture: false, offline: true)
        defer { io.stop() }
        await speak("Before the route change", using: player)

        player.close()
        io.stop()
        try io.start(capture: false, offline: true)
        io.voice.scheduleBuffer(source.buffer, completionHandler: nil)
        await pastFade()
        XCTAssertFalse(player.busy)
        try assertAudible(io)
    }
}
