// A call runs on the voice the person chose, as the server answers it
// (`call` of GET /voice/status, shared/voice-call-route.ts), and the choice
// follows them between this phone and their computer (#10208).
import XCTest
@testable import CompanionCore

private final class RouteStub: URLProtocol {
    nonisolated(unsafe) static var answers: [String: (Int, String)] = [:]
    nonisolated(unsafe) static var requests: [(URLRequest, Data?)] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        var body = request.httpBody
        if body == nil, let stream = request.httpBodyStream {
            stream.open()
            var data = Data()
            var buffer = [UInt8](repeating: 0, count: 4_096)
            while stream.hasBytesAvailable {
                let count = stream.read(&buffer, maxLength: buffer.count)
                if count <= 0 { break }
                data.append(buffer, count: count)
            }
            stream.close()
            body = data
        }
        Self.requests.append((request, body))
        let (status, text) = Self.answers["\(request.httpMethod ?? "") \(request.url?.path ?? "")"] ?? (404, "{}")
        let headers = ["Content-Type": "application/json", "x-voice-key": "computer:", "x-voice-provider": "computer"]
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(text.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

@MainActor
final class CallVoiceRouteTests: XCTestCase {
    private var client: CompanionClient!
    private var defaults: UserDefaults!
    private let suite = "CallVoiceRouteTests"

    override func setUp() async throws {
        RouteStub.answers = [:]
        RouteStub.requests = []
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [RouteStub.self]
        client = CompanionClient(connection: Connection(name: "T", host: "127.0.0.1", port: 8810), token: "t", session: URLSession(configuration: configuration))
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
    }

    private func status(_ json: String) throws -> VoiceModeStatus { try JSONDecoder().decode(VoiceModeStatus.self, from: Data(json.utf8)) }
    private func query(_ name: String) -> String? {
        URLComponents(url: RouteStub.requests.last!.0.url!, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == name }?.value
    }
    private func body() throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(RouteStub.requests.last?.1)) as? [String: Any])
    }

    // MARK: - The server's verdict

    func testTheCallRunsOnTheChosenProviderAndNamesIt() throws {
        let local = try status(#"{"provider":"xai","available":true,"realtime":true,"chosen":{"tts":"server:lab","stt":"auto"},"providers":{"tts":["xai","server:lab"],"stt":["server:lab"],"labels":{"server:lab":"Studio"}},"call":{"kind":"local","tts":"server:lab","stt":"server:lab","canFallback":true,"duplex":false}}"#)
        XCTAssertEqual(local.callRoute?.source, VoiceCallRoute.Source(tts: "server:lab", stt: "server:lab", canFallback: true))
        XCTAssertFalse(CallStartGate.mustRefuse(status: local, demo: false, room: false))
        XCTAssertFalse(CallStartGate.realtimeReady(status: local, demo: false, room: false), "the realtime voice is not asked")
        let provider = CallProvider.choose(voiceMode: local, room: false, demo: false)
        XCTAssertEqual(provider, .source(id: "server:lab", name: "Studio"))
        XCTAssertTrue(provider.recognizesOnServer, "heard by the person's provider, never by Apple")
        XCTAssertTrue(WatchCall.offersContinuous(local))
        // without any realtime voice too: a local voice needs no xAI key
        let alone = try status(#"{"provider":"xai","available":true,"realtime":false,"chosen":{"tts":"computer","stt":"computer"},"call":{"kind":"local","tts":"computer","stt":"computer","canFallback":false,"duplex":true}}"#)
        XCTAssertFalse(CallStartGate.mustRefuse(status: alone, demo: false, room: false))
        XCTAssertEqual(CallProvider.choose(voiceMode: alone, room: false, demo: false), .source(id: "computer", name: "This computer"))
        XCTAssertNil(VoiceWords.chosenUnavailable(nil))
        // a group and the demo keep the phone's own path
        XCTAssertEqual(CallProvider.choose(voiceMode: local, room: true, demo: false), .apple)
    }

    func testAutoAndAnOlderServerKeepTheRealtimeVoice() throws {
        let auto = try status(#"{"provider":"xai","available":true,"realtime":true,"via":"speaker-key","chosen":{"tts":"auto","stt":"auto"},"call":{"kind":"realtime","localUnavailable":false}}"#)
        XCTAssertTrue(CallStartGate.realtimeReady(status: auto, demo: false, room: false))
        XCTAssertEqual(CallProvider.choose(voiceMode: auto, room: false, demo: false), .xai(via: "speaker-key"))
        XCTAssertNil(VoiceWords.chosenUnavailable(auto))
        let older = try status(#"{"provider":"xai","available":true,"realtime":true}"#)
        XCTAssertEqual(older.callRoute, .realtime)
        XCTAssertNil(try status(#"{"provider":"xai","available":true,"realtime":false}"#).callRoute)
        // a route this app does not know is no route
        XCTAssertNil(try status(#"{"provider":"xai","available":true,"realtime":true,"chosen":{"tts":"auto","stt":"auto"},"call":{"kind":"later"}}"#).callRoute)
    }

    func testAChosenVoiceThatCannotServeIsNamedNotXai() throws {
        let away = try status(#"{"provider":"xai","available":false,"chosen":{"tts":"computer","stt":"computer"},"refusal":{"cause":"no_credentials"}}"#)
        XCTAssertTrue(CallStartGate.mustRefuse(status: away, demo: false, room: false))
        let line = try XCTUnwrap(VoiceWords.chosenUnavailable(away))
        XCTAssertTrue(line.contains("This computer"))
        XCTAssertTrue(line.contains("not reachable"))
        XCTAssertFalse(line.contains("xAI"))
        // a hosted voice without a key: what to add, by its name
        let keyless = try status(#"{"provider":"xai","available":true,"realtime":true,"chosen":{"tts":"elevenlabs","stt":"auto"},"providers":{"tts":["xai"],"stt":["xai"]},"call":{"kind":"realtime","localUnavailable":false}}"#)
        let missing = try XCTUnwrap(VoiceWords.chosenUnavailable(keyless))
        XCTAssertTrue(missing.contains("ElevenLabs"))
        XCTAssertTrue(missing.contains("no key"))
    }

    // MARK: - What the call asks for

    func testTheRequestsCarryTheCallsOwnProvider() async throws {
        let raw = #"{"voice":"eve","speed":1,"language":"fr","tts":"openai","sttBackup":"computer","voices":{"computer":"warm","openai":"cedar"},"bots":{"b-1":{"tts":"computer","stt":"openai","ttsBackup":"xai"}}}"#
        let settings = VoiceModeSettings.decode(raw)
        RouteStub.answers["GET /api/bots/b-1/voice/status"] = (200, #"{"provider":"xai","available":true}"#)
        _ = try await client.voiceModeStatus(botId: "b-1", settings: settings)
        XCTAssertEqual(["tts", "stt", "ttsBackup", "sttBackup"].map(query), ["computer", "openai", "xai", "computer"])
        // nothing held here: what the server keeps for the person decides
        _ = try await client.voiceModeStatus(botId: "b-1")
        XCTAssertNil(query("tts"))

        RouteStub.answers["POST /api/bots/b-1/voice/transcribe"] = (200, #"{"text":"allo"}"#)
        let heard = try await client.voiceModeTranscription(botId: "b-1", wav: Data(count: 64), language: "fr", threadId: nil, stt: "computer")
        XCTAssertEqual([query("stt"), query("localCall")], ["computer", "1"])
        XCTAssertEqual(heard.key.used?.provider, "computer")
        _ = try await client.voiceModeTranscription(botId: "b-1", wav: Data(count: 64), language: "fr", threadId: nil, stt: "openai")
        XCTAssertNil(query("localCall"))

        RouteStub.answers["POST /api/bots/b-1/voice/stream"] = (200, "pcm!")
        let audio = try await client.voiceModeStream(botId: "b-1", text: "Allo", settings: settings.speaking(as: "computer", botId: "b-1"), threadId: nil, localCall: true)
        XCTAssertEqual(audio?.key.used, VoiceKeyInfo(source: "computer", provider: "computer"))
        XCTAssertEqual(query("localCall"), "1")
        XCTAssertEqual(try body()["tts"] as? String, "computer")
        XCTAssertEqual(try body()["voice"] as? String, "warm")
        // the realtime voice takes xAI's voice, whatever provider the bot speaks with
        XCTAssertEqual(settings.speaking(as: "xai", botId: "b-1").voice, "eve")

        RouteStub.answers["GET /api/bots/b-1/voice/voices"] = (200, #"{"voices":[{"id":"warm","label":"Warm"}]}"#)
        let voices = try await client.voiceModeVoices(botId: "b-1", provider: "server:lab")
        XCTAssertEqual(voices.map(\.id), ["warm"])
        XCTAssertEqual(query("provider"), "server:lab")
    }

    func testAProviderThatDoesNotAnswerIsToldFromARefusedKey() throws {
        let away = try XCTUnwrap(VoiceFailure.parse(status: 503, data: Data(#"{"code":"local_voice_unavailable","error":"The selected provider is not reachable. Check its connection."}"#.utf8)))
        XCTAssertTrue(away.sourceUnavailable)
        XCTAssertTrue(unreachableVoiceFailure(away))
        XCTAssertFalse(away.permanent)
        let credits = try XCTUnwrap(VoiceFailure.parse(status: 502, data: Data(#"{"code":"out_of_credits","failure":"quota","error":"x","key":{"source":"voice-key","last4":"n8Qq","provider":"openai"}}"#.utf8)))
        XCTAssertFalse(unreachableVoiceFailure(credits))
        let line = VoiceWords.line(credits)
        XCTAssertTrue(line.contains("OpenAI") && line.contains("n8Qq"))
        XCTAssertFalse(line.contains("xAI"))
        XCTAssertTrue(unreachableVoiceFailure(APIError.transport("The network connection was lost.")))
        XCTAssertFalse(unreachableVoiceFailure(APIError.status(code: 403, message: nil)))
        XCTAssertTrue(CallVoiceSource.chosen(provider: "computer").throughServer)
        XCTAssertFalse(CallVoiceSource.device.throughServer)
    }

    // MARK: - The choice follows the person

    private let computer = #"{"language":"auto","speed":1,"tts":"computer","voice":""}"#
    private let openai = #"{"language":"auto","speed":1,"tts":"openai","voice":""}"#
    private let plain = #"{"language":"fr","speed":1.25,"voice":"eve"}"#

    func testTheComputersChoiceReachesAPhoneThatAlreadyHeldSettings() {
        XCTAssertEqual(VoicePreferenceSync.step(local: nil, synced: nil, remote: computer), .adopt(computer))
        // the defect: any value here kept the phone on Auto for good
        XCTAssertEqual(VoicePreferenceSync.step(local: plain, synced: nil, remote: computer), .adopt(computer))
        XCTAssertEqual(VoicePreferenceSync.step(local: plain, synced: plain, remote: computer), .adopt(computer))
        // the same value written another way is no change
        XCTAssertEqual(VoicePreferenceSync.step(local: computer, synced: nil, remote: #"{"voice":"","tts":"computer","speed":1,"language":"auto"}"#), .keep)
        XCTAssertEqual(VoicePreferenceSync.step(local: nil, synced: nil, remote: nil), .keep)
    }

    func testAChoiceMadeHereGoesToTheComputer() {
        XCTAssertEqual(VoicePreferenceSync.step(local: openai, synced: computer, remote: computer), .save(openai))
        XCTAssertEqual(VoicePreferenceSync.step(local: openai, synced: nil, remote: plain), .save(openai))
        XCTAssertEqual(VoicePreferenceSync.step(local: openai, synced: nil, remote: nil), .save(openai))
        // agreed with another computer: never pushed to one that holds nothing
        XCTAssertEqual(VoicePreferenceSync.step(local: openai, synced: openai, remote: nil), .keep)
    }

    func testReconcileReadsThePersonsRecordThenAPersonalComputers() async throws {
        defaults.set(plain, forKey: VoiceModeSettings.storageKey)
        let record = { (raw: String) in #"{"stored":true,"preferences":{"omb-skin":"lagoon","omb.voiceMode.v1":\#(String(decoding: try! JSONEncoder().encode(raw), as: UTF8.self))}}"# }
        RouteStub.answers["GET /api/me/preferences"] = (200, record(computer))
        await VoicePreferenceSync.reconcile(client, defaults: defaults)
        XCTAssertEqual(defaults.string(forKey: VoiceModeSettings.storageKey), computer)

        // a personal computer has no person's record: beside the desktop's look
        RouteStub.answers["GET /api/me/preferences"] = (404, "{}")
        RouteStub.answers["GET /api/me/appearance"] = (200, record(computer))
        RouteStub.answers["PUT /api/me/appearance"] = (200, record(openai))
        defaults.set(openai, forKey: VoiceModeSettings.storageKey)
        await VoicePreferenceSync.reconcile(client, defaults: defaults)
        XCTAssertEqual(RouteStub.requests.last?.0.httpMethod, "PUT")
        let sent = try XCTUnwrap(body()["preferences"] as? [String: String])
        XCTAssertEqual(sent, ["omb-skin": "lagoon", "omb.voiceMode.v1": openai], "the look kept there stays")
        XCTAssertEqual(defaults.string(forKey: VoicePreferenceSync.syncedKey), openai)

        // a computer that cannot say changes nothing here
        RouteStub.answers = [:]
        await VoicePreferenceSync.reconcile(client, defaults: defaults)
        XCTAssertEqual(defaults.string(forKey: VoiceModeSettings.storageKey), openai)
    }
}
