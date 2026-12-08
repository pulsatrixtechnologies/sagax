import XCTest
@testable import CompanionCore

final class VoiceProvidersTests: XCTestCase {
    func testASoloInstallationsVoiceBecomesThePersonsChoiceElevenLabsByDefault() {
        XCTAssertEqual(VoiceModeSettings.installed(provider: nil, voice: nil).personTts, "elevenlabs")
        XCTAssertEqual(VoiceModeSettings.installed(provider: "openai", voice: "nova").personTts, "openai")
        XCTAssertEqual(VoiceModeSettings.installed(provider: "openai", voice: "nova").personVoice(of: "openai"), "nova")
        XCTAssertEqual(VoiceModeSettings.installed(provider: "bogus", voice: nil).personTts, "elevenlabs")
    }

    /// #6191: a computer or a catalog server chosen on the desktop stays chosen.
    /// A name this build does not know still falls back, and Auto does not
    /// speak with a catalog source.
    func testAComputerOrServerChosenOnTheDesktopStaysChosen() throws {
        let computer = VoiceModeSettings().withTts("computer")
        XCTAssertEqual(computer.personTts, "computer")
        XCTAssertEqual(VoiceModeSettings.decode(computer.encoded).personTts, "computer")
        XCTAssertEqual(computer.ttsChoice(botId: nil), "computer")
        let server = VoiceModeSettings().withTts("server:speech.example")
        XCTAssertEqual(server.personTts, "server:speech.example")
        XCTAssertEqual(VoiceModeSettings().withTts("bogus").personTts, "auto")
        XCTAssertEqual(VoiceModeSettings().withStt("computer").personStt, "computer")
        XCTAssertEqual(VoiceModeSettings().withStt("elevenlabs").personStt, "auto")
        XCTAssertEqual(VoiceModeSettings.installed(provider: "computer", voice: nil).personTts, "computer")
        XCTAssertEqual(VoiceModeSettings.installed(provider: "bogus", voice: nil).personTts, "elevenlabs")
        var bot = VoiceModeSettings()
        bot.extraJSON = #"{"bots":{"b1":{"tts":"computer"}}}"#
        XCTAssertEqual(bot.ttsChoice(botId: "b1"), "computer")
        XCTAssertEqual(bot.personTts, "auto")
        XCTAssertEqual(VoiceProviderChoice.label("computer", system: "System", chatterbox: "Chatterbox"), "This computer")
        XCTAssertEqual(VoiceProviderChoice.label("server:speech.example", system: "System", chatterbox: "Chatterbox"), "Server")
        let options = VoiceProviderChoice.options(
            offered: ["xai", "computer", "server:speech.example"], all: VoiceModeSettings.ttsProviders,
            picked: "server:gone.example", auto: "Auto",
            label: { VoiceProviderChoice.label($0, system: "System", chatterbox: "Chatterbox") },
            noKey: { "\($0) (no key)" })
        XCTAssertEqual(options.map(\.0), ["auto", "xai", "computer", "server:speech.example", "server:gone.example"])
        XCTAssertEqual(options.map(\.1), ["Auto", "xAI", "This computer", "Server", "Server (Unavailable)"])
        let named = VoiceProviderChoice.options(
            offered: ["server:speech.example"], all: VoiceModeSettings.ttsProviders, picked: "auto", auto: "Auto",
            label: { VoiceProviderChoice.label($0, system: "System", chatterbox: "Chatterbox", names: ["server:speech.example": "Lab speech"]) },
            noKey: { "\($0) (no key)" })
        XCTAssertEqual(named.map(\.1), ["Auto", "Lab speech"])
        let data = Data(#"{"providers":{"tts":["computer"],"labels":{"server:speech.example":"Lab speech"}}}"#.utf8)
        let decoded = try JSONDecoder().decode(VoiceProvidersStatus.self, from: data)
        XCTAssertEqual(decoded.providerLabels["server:speech.example"], "Lab speech")
        let status = VoiceProvidersStatus(providers: .init(tts: ["computer", "xai"], stt: ["xai"]), tts: "computer")
        XCTAssertEqual(VoiceProviderChoice.speaking(picked: "auto", status: status), "xai")
        XCTAssertEqual(VoiceProviderChoice.speaking(picked: "computer", status: status), "computer")
    }

    func testThePickedProviderStaysListedWithoutItsKey() {
        let options = VoiceProviderChoice.options(
            offered: ["xai", "openai"], all: VoiceModeSettings.ttsProviders, picked: "elevenlabs", auto: "Auto",
            label: { VoiceProviderChoice.label($0, system: "System", chatterbox: "Chatterbox") },
            noKey: { "\($0) (no key)" })
        XCTAssertEqual(options.map(\.1), ["Auto", "xAI", "OpenAI", "ElevenLabs (no key)"])
    }

    func testSpeechToTextIsThePersonsOwnProvider() {
        let settings = VoiceModeSettings().withStt("openai")
        XCTAssertEqual(settings.personStt, "openai")
        XCTAssertEqual(settings.withStt(nil).personStt, "auto")
        XCTAssertEqual(VoiceModeSettings.decode(settings.encoded).personStt, "openai")
    }

    func testTheStatusAsksForTheChoiceAndTheTestNamesTheProvider() throws {
        let client = CompanionClient(connection: Connection(id: "c", name: "c", host: "example.test", port: 443), token: "t")
        let status = try client.voiceProvidersStatusRequest(tts: "elevenlabs", stt: "auto")
        XCTAssertEqual(status.url?.path, "/api/voice/status")
        XCTAssertTrue(status.url?.query?.contains("tts=elevenlabs") == true)
        let test = try client.testVoiceRequest(text: "Hi", settings: VoiceModeSettings().withTts("openai"))
        let body = try JSONSerialization.jsonObject(with: test.httpBody ?? Data()) as? [String: Any]
        XCTAssertEqual(body?["tts"] as? String, "openai")
        XCTAssertEqual(test.url?.path, "/api/voice/speak")
    }
}
