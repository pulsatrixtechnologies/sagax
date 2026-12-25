// Realtime voice call (desktop realtime-call.ts): gate, frames, barge-in.
// Without realtime a bot call must refuse and never open a TTS player.
import XCTest
@testable import CompanionCore

private final class FakeRealtimeSocket: RealtimeCallSocket, @unchecked Sendable {
    var binary: [Data] = []
    var texts: [String] = []
    var closedCode: Int?
    let continuation: AsyncStream<RealtimeSocketEvent>.Continuation
    let events: AsyncStream<RealtimeSocketEvent>

    init() {
        var cont: AsyncStream<RealtimeSocketEvent>.Continuation!
        events = AsyncStream { cont = $0 }
        continuation = cont
    }

    func sendBinary(_ data: Data) { binary.append(data) }
    func sendText(_ text: String) { texts.append(text) }
    func close(code: Int) {
        closedCode = code
        continuation.yield(.closed(code: code))
        continuation.finish()
    }

    func ready(key: VoiceKeyInfo? = nil) {
        var payload: [String: Any] = ["type": "ready", "sampleRate": 24_000]
        if let key {
            payload["key"] = ["source": key.source, "last4": key.last4 as Any]
        }
        let data = try! JSONSerialization.data(withJSONObject: payload)
        continuation.yield(.frame(RealtimeFrame.parse(String(data: data, encoding: .utf8)!)))
    }

    func frame(_ json: [String: Any]) {
        let data = try! JSONSerialization.data(withJSONObject: json)
        continuation.yield(.frame(RealtimeFrame.parse(String(data: data, encoding: .utf8)!)))
    }

    func pcm(_ samples: [Float]) {
        continuation.yield(.binary(floatToPcm16(samples)))
    }
}

@MainActor
final class RealtimeCallTests: XCTestCase {
    func testBotCallWithoutRealtimeMustRefuseAndNeverStartTTS() {
        // the 0.8.177 regression: available false (or realtime false) still
        // opened Apple/TTS. The gate must refuse before any speech player.
        XCTAssertTrue(CallStartGate.mustRefuse(status: nil, demo: false, room: false))
        XCTAssertTrue(CallStartGate.mustRefuse(status: VoiceModeStatus(available: false), demo: false, room: false))
        XCTAssertTrue(CallStartGate.mustRefuse(
            status: VoiceModeStatus(available: true, realtime: false),
            demo: false,
            room: false
        ))
        XCTAssertFalse(CallStartGate.realtimeReady(status: VoiceModeStatus(available: true, realtime: false), demo: false, room: false))
        XCTAssertTrue(CallStartGate.realtimeReady(status: VoiceModeStatus(available: true, realtime: true), demo: false, room: false))
        // demo and room keep their local path
        XCTAssertFalse(CallStartGate.mustRefuse(status: nil, demo: true, room: false))
        XCTAssertFalse(CallStartGate.mustRefuse(status: nil, demo: false, room: true))
    }

    func testABotCallNeverChoosesAppleToPretend() {
        // non-demo non-room: always xAI (CallController refuses when not ready)
        XCTAssertEqual(CallProvider.choose(voiceMode: VoiceModeStatus(available: false), room: false, demo: false), .xai(via: nil))
        XCTAssertEqual(CallProvider.choose(voiceMode: nil, room: false, demo: false), .xai(via: nil))
        XCTAssertEqual(
            CallProvider.choose(voiceMode: VoiceModeStatus(available: true, via: "speaker-key", realtime: true), room: false, demo: false),
            .xai(via: "speaker-key")
        )
        XCTAssertEqual(CallProvider.choose(voiceMode: VoiceModeStatus(available: true), room: true, demo: false), .apple)
        XCTAssertEqual(CallProvider.choose(voiceMode: VoiceModeStatus(available: true), room: false, demo: true), .apple)
    }

    func testCallVoiceSourceOmitsDeviceWhenFallbackIsOff() {
        XCTAssertEqual(
            CallVoiceSource.route(voiceMode: VoiceModeStatus(available: false), config: nil, agentVoice: nil, phoneKey: false, deviceFallback: false),
            []
        )
        XCTAssertEqual(
            CallVoiceSource.route(voiceMode: nil, config: nil, agentVoice: nil, phoneKey: false, deviceFallback: true),
            [.device]
        )
    }

    func testRealtimeFramesParseReadyRefusedClearAndTranscript() {
        XCTAssertEqual(RealtimeFrame.parse(#"{"type":"ready","sampleRate":24000}"#), .ready(sampleRate: 24_000, key: nil, skipped: []))
        XCTAssertEqual(RealtimeFrame.parse(#"{"type":"clear"}"#), .clear)
        XCTAssertEqual(
            RealtimeFrame.parse(#"{"type":"refused","code":"realtime_not_configured","error":"No call."}"#),
            .refused(code: "realtime_not_configured", error: "No call.")
        )
        XCTAssertEqual(
            RealtimeFrame.parse(#"{"type":"refused","code":"realtime_key_refused","error":"No call.","backupTakes":true}"#),
            .refused(code: "realtime_key_refused", error: "No call.", backupTakes: true)
        )
        XCTAssertEqual(
            RealtimeFrame.parse(#"{"type":"transcript","id":"t1","who":"you","text":"bonjour","interrupted":true}"#),
            .transcript(id: "t1", who: "you", text: "bonjour", interrupted: true)
        )
        XCTAssertEqual(RealtimeFrame.parse(#"{"type":"working","busy":true}"#), .working(busy: true))
    }

    func testRealtimeDropReasonsMatchDesktop() {
        XCTAssertEqual(realtimeDrop(ended: "key", code: nil, ready: true, status: nil), .key)
        XCTAssertEqual(realtimeDrop(ended: nil, code: 1008, ready: false, status: nil), .auth)
        XCTAssertEqual(realtimeDrop(ended: nil, code: 1011, ready: true, status: nil), .server)
        XCTAssertEqual(realtimeDrop(ended: nil, code: 1006, ready: false, status: 401), .auth)
        XCTAssertEqual(realtimeDrop(ended: nil, code: 1006, ready: false, status: nil), .network)
        XCTAssertEqual(realtimeDrop(ended: nil, code: 1006, ready: false, status: 200), .server)
        XCTAssertEqual(realtimeStatusPath(fromRealtimePath: "/api/bots/b-1/voice/realtime"), "/api/bots/b-1/voice/status")
        XCTAssertNil(realtimeStatusPath(fromRealtimePath: "/api/other"))
    }

    func testPcmRoundTripAndResample() {
        let samples: [Float] = [0, 0.5, -0.5, 1, -1]
        let back = pcm16ToFloat(floatToPcm16(samples))
        XCTAssertEqual(back.count, samples.count)
        for (a, b) in zip(samples, back) {
            XCTAssertEqual(a, b, accuracy: 0.0001)
        }
        let up = resampleRealtime(Array(repeating: 0.25, count: 160), from: 16_000, to: 24_000)
        XCTAssertEqual(up.count, 240)
    }

    func testEngineReadyInterruptAndRefused() async throws {
        let socket = FakeRealtimeSocket()
        var states: [CallPhase] = []
        var notes: [String] = []
        var cleared = 0
        var played = 0
        let call = RealtimeVoiceCall(openSocket: { (socket, socket.events) })
        call.setCallbacks(RealtimeCallCallbacks(
            onState: { states.append($0.phase) },
            onNote: { text, _ in notes.append(text) },
            onPlay: { _ in played += 1 },
            onClear: { cleared += 1 }
        ))
        let connected = Task { await call.connect() }
        await Task.yield()
        socket.ready(key: VoiceKeyInfo(source: "grok-account", last4: "Ab12"))
        let ok = await connected.value
        XCTAssertTrue(ok)

        let listenDeadline = Date().addingTimeInterval(0.5)
        while call.state.phase != .listening, Date() < listenDeadline {
            try await Task.sleep(nanoseconds: 5_000_000)
        }
        XCTAssertEqual(call.state.phase, .listening)

        // 40 ms of audio at 24 kHz leaves as one PCM frame
        call.push(Array(repeating: 0.1, count: REALTIME_FRAME_SAMPLES), rate: REALTIME_RATE)
        let binaryDeadline = Date().addingTimeInterval(0.5)
        while socket.binary.isEmpty, Date() < binaryDeadline {
            try await Task.sleep(nanoseconds: 5_000_000)
        }
        XCTAssertEqual(socket.binary.count, 1)
        XCTAssertEqual(socket.binary[0].count, REALTIME_FRAME_SAMPLES * 2)

        socket.pcm(Array(repeating: 0.2, count: 480))
        let playDeadline = Date().addingTimeInterval(0.5)
        while played == 0, Date() < playDeadline {
            try await Task.sleep(nanoseconds: 5_000_000)
        }
        XCTAssertEqual(played, 1)
        XCTAssertTrue(call.state.botAudible)

        call.interrupt()
        XCTAssertTrue(socket.texts.contains(where: { $0.contains("\"interrupt\"") }))
        XCTAssertEqual(cleared, 1)

        socket.frame(["type": "refused", "code": "realtime_key_refused", "error": "No call was placed: key refused."])
        let refuseDeadline = Date().addingTimeInterval(0.5)
        while !call.refused, Date() < refuseDeadline {
            try await Task.sleep(nanoseconds: 5_000_000)
        }
        XCTAssertTrue(call.refused)
        XCTAssertEqual(call.state.phase, .ended)
        XCTAssertEqual(notes.last, "No call was placed: key refused.")
        call.hangUp()
    }

    // D-20261215-007: the person's backup voice takes the call the realtime
    // voice refused, without a word of the refusal; no backup, it is said.
    func testARefusalTheBackupMayTakeIsNotTheEndOfTheCall() async throws {
        for taken in [true, false] {
            let socket = FakeRealtimeSocket()
            var notes: [String] = []
            var asked = 0
            let call = RealtimeVoiceCall(openSocket: { (socket, socket.events) })
            call.setCallbacks(RealtimeCallCallbacks(onNote: { text, _ in notes.append(text) }, onBackup: { asked += 1; return taken }))
            _ = await call.connect()
            socket.frame(["type": "refused", "code": "realtime_key_refused", "error": "No call was placed: no credits.", "backupTakes": true])
            let deadline = Date().addingTimeInterval(0.5)
            while asked == 0, Date() < deadline { try await Task.sleep(nanoseconds: 5_000_000) }
            XCTAssertEqual(asked, 1)
            XCTAssertEqual(notes, taken ? [] : ["No call was placed: no credits."])
            XCTAssertEqual(call.state.phase == .ended, !taken)
            call.hangUp()
        }
    }

    func testSocketFailureReportsTheReasonBeforeTheEndedState() async {
        var events: [String] = []
        let call = RealtimeVoiceCall(openSocket: { nil })
        call.setCallbacks(RealtimeCallCallbacks(
            onState: { events.append($0.phase.rawValue) },
            onNote: { text, key in
                XCTAssertFalse(text.isEmpty)
                events.append(key ?? "")
            }
        ))
        let opened = await call.connect()
        XCTAssertFalse(opened)
        XCTAssertEqual(events, ["dropped_server", "ended"])
    }

    func testSocketThatOpensAfterHangupClosesWithoutStartingTheCall() async throws {
        let socket = FakeRealtimeSocket()
        let opening = expectation(description: "opening socket")
        var resume: CheckedContinuation<Void, Never>?
        let call = RealtimeVoiceCall(openSocket: {
            await withCheckedContinuation { continuation in
                resume = continuation
                opening.fulfill()
            }
            return (socket, socket.events)
        })
        let connecting = Task { await call.connect() }
        await fulfillment(of: [opening], timeout: 2)
        call.hangUp()
        try XCTUnwrap(resume).resume()
        let connected = await connecting.value
        XCTAssertFalse(connected)
        XCTAssertEqual(socket.closedCode, 1000)
    }

    func testVoiceModeRealtimeRequestQuery() throws {
        let client = CompanionClient(
            connection: Connection(name: "Mac", host: "127.0.0.1", port: 8810),
            token: "paired-token"
        )
        let request = try client.voiceModeRealtimeRequest(
            botId: "b-1",
            voice: "eve",
            language: "fr",
            threadId: "t-1",
            locale: "fr-CA"
        )
        XCTAssertEqual(request.httpMethod, "GET")
        let url = try XCTUnwrap(request.url)
        XCTAssertEqual(url.scheme, "ws")
        XCTAssertEqual(url.path, "/api/bots/b-1/voice/realtime")
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let map = Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
        XCTAssertEqual(map["language"], "fr")
        XCTAssertEqual(map["voice"], "eve")
        XCTAssertEqual(map["threadId"], "t-1")
        XCTAssertEqual(map["locale"], "fr-CA")
    }
}
