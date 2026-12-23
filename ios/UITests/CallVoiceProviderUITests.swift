import XCTest

/// A bot's call runs on the voice the person chose (#10208), against the
/// parity fixture with its stand-in voices:
///
///     PARITY_VOICE=1 node ios/parity/fixture-server.mjs
///
/// (ios/parity/voice-lab.mjs; no provider is called). The choice is the
/// computer's: it is written where the desktop app keeps it, never here. The
/// recordings of CallAudio/bot are the microphone, heard and answered through
/// the real server. Skipped without that fixture.
final class CallVoiceProviderUITests: XCTestCase {
    private struct Lab: Decodable {
        let endpoint: String
        let token: String
        let environmentId: String?
        let voiceLab: String?
    }

    private static let iosRoot = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
    private static let studio = "server:sx-0000000001"
    private var lab: Lab!
    private var botId: String?

    override func setUpWithError() throws {
        continueAfterFailure = false
        let file = ProcessInfo.processInfo.environment["PARITY_SESSION"].map { URL(fileURLWithPath: $0) }
            ?? Self.iosRoot.appendingPathComponent("parity/out/session.json")
        guard let data = try? Data(contentsOf: file), let session = try? JSONDecoder().decode(Lab.self, from: data), session.voiceLab != nil else {
            throw XCTSkip("the voice lab is not running (PARITY_VOICE=1)")
        }
        lab = session
        // CALL_XAI=dry: every call with an xAI account out of credits
        try control(["local": "up", "xai": ProcessInfo.processInfo.environment["CALL_XAI"] ?? "ok"])
    }

    override func tearDown() {
        if let botId { _ = try? request("DELETE", lab.endpoint + "/api/bots/\(botId)") }
        super.tearDown()
    }

    // MARK: - The fixture

    @discardableResult
    private func request(_ method: String, _ url: String, _ json: [String: Any]? = nil) throws -> Data {
        var request = URLRequest(url: URL(string: url)!)
        request.httpMethod = method
        request.setValue("Bearer \(lab.token)", forHTTPHeaderField: "Authorization")
        if let json {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: json)
        }
        let done = expectation(description: url)
        var answer: Data?
        URLSession.shared.dataTask(with: request) { data, _, _ in answer = data; done.fulfill() }.resume()
        wait(for: [done], timeout: 20)
        return try XCTUnwrap(answer)
    }

    private func control(_ state: [String: Any]) throws { try request("POST", lab.voiceLab! + "/control", state) }

    /// Which stand-in was asked, in order.
    private func asked() throws -> [String] {
        struct Log: Decodable { let log: [String] }
        return try JSONDecoder().decode(Log.self, from: request("GET", lab.voiceLab! + "/log")).log
    }

    /// The choice as the desktop app saves it on a personal computer.
    private func choose(_ voice: [String: Any]) throws {
        var preference: [String: Any] = ["voice": "", "speed": 1, "language": "auto"]
        preference.merge(voice) { $1 }
        let raw = String(decoding: try JSONSerialization.data(withJSONObject: preference, options: [.sortedKeys]), as: UTF8.self)
        try request("PUT", lab.endpoint + "/api/me/appearance", ["preferences": ["omb.voiceMode.v1": raw]])
    }

    // MARK: - The app

    @MainActor
    private func call(_ name: String) throws -> XCUIApplication {
        struct Created: Decodable { struct Bot: Decodable { let id: String }; let bot: Bot }
        let bot = try JSONDecoder().decode(Created.self, from: request("POST", lab.endpoint + "/api/bots", ["name": name, "title": "Call test"])).bot
        botId = bot.id
        let app = XCUIApplication()
        app.terminate()
        let pad = UIDevice.current.userInterfaceIdiom == .pad
        let language = ProcessInfo.processInfo.environment["CALL_LANGUAGE"] ?? "en"
        app.launchArguments = [
            "-parityEndpoint", lab.endpoint, "-parityToken", lab.token,
            pad ? "-parityIPadScreen" : "-parityScreen", pad ? "main" : "01-home",
            "-AppleLanguages", "(\(language))", "-AppleLocale", language == "fr" ? "fr_CA" : "en_US",
            "-companion.onboarding.welcomeSeen", "YES", "-companion.onboarding.notificationsSeen", "YES",
            "-callInjectAudio", Self.iosRoot.appendingPathComponent("UITests/CallAudio/bot").path, "-callServerEars",
            // the recording is said as soon as the call listens
            "-callInjectPlan", "listening",
            "-omb.voiceCall.v1", "{}", "-desktop.composerVoiceMode", "conversation",
        ] + (lab.environmentId.map { ["-parityEnvironment", $0] } ?? [])
        app.launch()
        if pad {
            let row = app.buttons["desktop-row.\(bot.id)"].firstMatch
            XCTAssertTrue(row.waitForExistence(timeout: 60), "the bot in the sidebar")
            row.tap()
            let voice = app.buttons["desktop-composer-voice"].firstMatch
            XCTAssertTrue(voice.waitForExistence(timeout: 20))
            voice.tap()
        } else {
            let search = app.buttons["home-search"]
            XCTAssertTrue(search.waitForExistence(timeout: 60))
            search.tap()
            let field = app.textFields["search-field"]
            XCTAssertTrue(field.waitForExistence(timeout: 10))
            field.tap()
            field.typeText(name)
            let row = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'search-row.' AND label CONTAINS %@", name)).firstMatch
            XCTAssertTrue(row.waitForExistence(timeout: 20))
            if !row.isHittable { field.typeText("\n") }
            row.tap()
            let voice = app.buttons["composer-voice"]
            XCTAssertTrue(voice.waitForExistence(timeout: 20))
            voice.tap()
        }
        XCTAssertTrue(app.descendants(matching: .any)["call-pill"].waitForExistence(timeout: 30), "the call bar under the name")
        return app
    }

    private func label(_ app: XCUIApplication, _ id: String) -> String {
        let element = app.descendants(matching: .any).matching(identifier: id).firstMatch
        return element.exists ? element.label : ""
    }

    private func wait(_ what: String, _ timeout: TimeInterval = 60, _ condition: () throws -> Bool) rethrows {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if try condition() { return }
            RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        }
        let app = XCUIApplication()
        XCTFail("timed out: \(what) [phase=\(label(app, "call-debug-phase")) provider=\(label(app, "call-provider")) note=\(label(app, "call-note")) notice=\(label(app, "call-notice")) counters=\(label(app, "call-debug-counters")) asked=\((try? asked().joined(separator: ", ")) ?? "")]")
    }

    /// The transcript card's provider line.
    @MainActor
    private func providerLine(_ app: XCUIApplication) -> String {
        if !app.descendants(matching: .any)["call-provider"].exists { app.buttons["call-transcript-toggle"].tap() }
        XCTAssertTrue(app.descendants(matching: .any)["call-provider"].waitForExistence(timeout: 10))
        return label(app, "call-provider")
    }

    private func attach(_ name: String, _ app: XCUIApplication) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    // MARK: - The calls

    @MainActor
    func testACallRunsOnThePersonsOwnSpeechServer() throws {
        try choose(["tts": Self.studio, "stt": Self.studio])
        let before = try asked().count
        let app = try call("Studio \(Int.random(in: 1000...9999))")
        try wait("heard and spoken by the speech server") { let log = try asked().dropFirst(before); return log.contains("local hears") && log.contains("local speaks") }
        XCTAssertTrue(providerLine(app).hasSuffix("Studio"), providerLine(app))
        XCTAssertFalse(try asked().dropFirst(before).contains { $0.hasPrefix("xai") }, "xAI is never asked")
        attach("local", app)
        app.buttons["call-end"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["call-pill"].waitForNonExistence(timeout: 10))
    }

    @MainActor
    func testACallRunsOnAnotherHostedVoice() throws {
        try choose(["tts": "elevenlabs"])
        let before = try asked().count
        let app = try call("Eleven \(Int.random(in: 1000...9999))")
        try wait("spoken by ElevenLabs, heard by the person's transcription") { let log = try asked().dropFirst(before); return log.contains("xai hears") && log.contains("elevenlabs speaks") }
        XCTAssertTrue(providerLine(app).hasSuffix("ElevenLabs"), providerLine(app))
        XCTAssertFalse(try asked().dropFirst(before).contains("xai realtime"))
        attach("elevenlabs", app)
        app.buttons["call-end"].tap()
    }

    @MainActor
    func testAutoStaysOnTheRealtimeVoice() throws {
        try choose(["tts": "auto"])
        let before = try asked().count
        let app = try call("Auto \(Int.random(in: 1000...9999))")
        try wait("heard and spoken by the realtime voice") { let log = try asked().dropFirst(before); return log.contains("xai realtime hears") && log.contains("xai realtime speaks") }
        XCTAssertTrue(providerLine(app).contains("xAI"), providerLine(app))
        attach("xai", app)
        app.buttons["call-end"].tap()
    }

    /// The speech server is away and xAI is out of credits: the voice they
    /// chose is named first, with what to do.
    @MainActor
    func testAnUnreachableChoiceIsNamed() throws {
        try choose(["tts": Self.studio, "stt": Self.studio])
        try control(["local": "down", "xai": "dry"])
        let app = try call("Away \(Int.random(in: 1000...9999))")
        // the list may still offer it: the first turn then finds it away
        wait("the reason") { app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Studio' AND label CONTAINS 'xAI'")).firstMatch.exists }
        attach("unreachable", app)
        // the server is back: "Try again" calls again, on the voice they chose
        try control(["local": "up"])
        let before = try asked().count
        app.buttons.matching(NSPredicate(format: "identifier == 'call-note' OR label IN {'Try again', 'Réessayer'}")).firstMatch.tap()
        wait("the call listens again") { label(app, "call-debug-phase") == "listening" && label(app, "call-note").isEmpty }
        XCTAssertTrue(providerLine(app).hasSuffix("Studio"), providerLine(app))
        XCTAssertFalse(try asked().dropFirst(before).contains("xai realtime"))
        app.buttons["call-end"].tap()
    }

    /// D-20261215-007: xAI refuses the call, the backup the person chose takes it.
    @MainActor
    func testTheBackupTakesTheCallXaiRefuses() throws {
        try choose(["tts": "auto", "ttsBackup": Self.studio, "sttBackup": Self.studio])
        try control(["xai": "dry"])
        let before = try asked().count
        let app = try call("Backup \(Int.random(in: 1000...9999))")
        try wait("the backup hears and speaks") { let log = try asked().dropFirst(before); return log.contains("local hears") && log.contains("local speaks") }
        XCTAssertTrue(providerLine(app).hasSuffix("Studio"), providerLine(app))
        attach("backup", app)
        app.buttons["call-end"].tap()
    }
}
