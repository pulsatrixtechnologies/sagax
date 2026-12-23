import Foundation
import XCTest
@testable import CompanionCore

private final class AppearanceStub: URLProtocol {
    /// path -> (status, body)
    static var routes: [String: (Int, String)] = [:]
    static var requests: [(method: String, path: String, body: Data?)] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let path = request.url!.path
        var body = request.httpBody
        if body == nil, let stream = request.httpBodyStream {
            stream.open()
            var data = Data()
            var buffer = [UInt8](repeating: 0, count: 1_024)
            while stream.hasBytesAvailable {
                let count = stream.read(&buffer, maxLength: buffer.count)
                if count <= 0 { break }
                data.append(buffer, count: count)
            }
            stream.close()
            body = data
        }
        Self.requests.append((request.httpMethod ?? "GET", path, body))
        let (status, text) = Self.routes["\(request.httpMethod ?? "GET") \(path)"] ?? (404, #"{"error":"not found"}"#)
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(text.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

final class ClientAppearanceTests: XCTestCase {
    private var client: CompanionClient!

    override func setUp() {
        super.setUp()
        AppearanceStub.routes = [:]
        AppearanceStub.requests = []
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [AppearanceStub.self]
        client = CompanionClient(
            connection: Connection(name: "Test", host: "127.0.0.1", port: 8810),
            token: "paired-token",
            session: URLSession(configuration: configuration)
        )
    }

    func testNamingADefaultSkinRemembersItAsAChoice() {
        XCTAssertEqual(CompanionClient.remembering("sagax", in: nil), #"{"sagax":"basic"}"#)
        XCTAssertEqual(CompanionClient.remembering("pulsatrix", in: #"{"studio":"pink"}"#), #"{"pulsatrix":"basic","studio":"pink"}"#)
        XCTAssertEqual(CompanionClient.remembering("pulsatrix", in: #"{"pulsatrix":"red"}"#), #"{"pulsatrix":"red"}"#)
    }

    func testADefaultNobodyChoseFollowsTheComputersSystem() {
        func auto(_ preferences: [String: String]) -> Bool { ComputerAppearance(preferences: preferences, personRecord: true).auto }
        XCTAssertTrue(auto([:]))
        XCTAssertTrue(auto(["omb-skin": "sagax-light"]))
        XCTAssertFalse(auto(["omb-skin": "sagax-light", "omb-skin-variants": #"{"sagax":"basic"}"#]))
        XCTAssertFalse(auto(["omb-skin": "midnight"]))
        // a personal computer says Auto itself
        XCTAssertFalse(ComputerAppearance(preferences: ["omb-skin": "sagax-dark"]).auto)
    }

    func testOrganizationServerReadsThePersonsPreferences() async throws {
        AppearanceStub.routes["GET /api/me/preferences"] = (200, #"{"stored":true,"preferences":{"omb-skin":"dusk","omb-font":"serif","omb-language":"fr"},"updatedAt":1}"#)
        let record = try await client.computerAppearance()
        XCTAssertEqual(record?.source, .organization)
        // Dusk is a legacy skin now: worn as Midnight in Pink, as the desktop wears it
        XCTAssertEqual(record?.appearance.skin, .midnight)
        XCTAssertEqual(record?.appearance.tint, .pink)
        XCTAssertEqual(record?.appearance.font, .serif)
    }

    func testTheComputersVariantIsReadAndWrittenBack() async throws {
        AppearanceStub.routes["GET /api/me/appearance"] = (200, #"{"stored":true,"preferences":{"omb-skin":"foundry","omb-skin-tint":"red","omb-skin-depth":"full","omb-skin-texture":"grid"},"updatedAt":1}"#)
        let read = try await client.computerAppearance()
        let record = try XCTUnwrap(read)
        XCTAssertEqual(record.appearance.skin, .foundry)
        XCTAssertEqual(record.appearance.tint, .red)
        XCTAssertEqual(record.appearance.depth, .full)
        XCTAssertEqual(record.appearance.texture, .grid)
        AppearanceStub.routes["PUT /api/me/appearance"] = (200, #"{"stored":true,"preferences":{},"updatedAt":2}"#)
        let values = ComputerAppearance.preferences(skin: .midnight, font: .skin, retroUnlocked: false, tint: .aurore, depth: .accent, texture: .dots)
        try await client.saveComputerAppearance(values, to: .personal)
        let put = try XCTUnwrap(AppearanceStub.requests.last)
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: put.body ?? Data()) as? [String: [String: String]])
        XCTAssertEqual(json["preferences"], ["omb-skin": "midnight", "omb-skin-tint": "aurore", "omb-skin-texture": "dots", "omb-font": "skin"])
    }

    func testPersonalComputerFallsBackToTheDesktopAppearance() async throws {
        AppearanceStub.routes["GET /api/me/appearance"] = (200, #"{"stored":true,"preferences":{"omb-skin":"atelier"},"updatedAt":1}"#)
        let record = try await client.computerAppearance()
        XCTAssertEqual(record?.source, .personal)
        XCTAssertEqual(record?.appearance.skin, .atelier)
    }

    func testOlderComputerHasNoAppearance() async throws {
        let record = try await client.computerAppearance()
        XCTAssertNil(record)
    }

    func testWritingBackKeepsTheOtherPreferences() async throws {
        AppearanceStub.routes["GET /api/me/preferences"] = (200, #"{"stored":true,"preferences":{"omb-skin":"dusk","omb-language":"fr","omb.retro98.unlocked":"1"},"updatedAt":1}"#)
        AppearanceStub.routes["PUT /api/me/preferences"] = (200, #"{"stored":true,"preferences":{},"updatedAt":2}"#)
        try await client.saveComputerAppearance(ComputerAppearance.preferences(skin: .lagoon, font: .skin, retroUnlocked: false), to: .organization)
        let put = try XCTUnwrap(AppearanceStub.requests.last { $0.method == "PUT" })
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: put.body ?? Data()) as? [String: [String: String]])
        XCTAssertEqual(json["preferences"], ["omb-skin": "lagoon", "omb-font": "skin", "omb-language": "fr", "omb.retro98.unlocked": "1"])
    }

    func testWritingBackToAPersonalComputer() async throws {
        AppearanceStub.routes["PUT /api/me/appearance"] = (200, #"{"stored":true,"preferences":{},"updatedAt":2}"#)
        try await client.saveComputerAppearance(ComputerAppearance.preferences(skin: .retro98, font: .serif, retroUnlocked: true), to: .personal)
        let put = try XCTUnwrap(AppearanceStub.requests.last)
        XCTAssertEqual(put.path, "/api/me/appearance")
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: put.body ?? Data()) as? [String: [String: String]])
        XCTAssertEqual(json["preferences"], ["omb-skin": "retro98", "omb-font": "serif", "omb.retro98.on": "1", "omb.retro98.unlocked": "1"])
    }

    /// Changes the font only, from what the phone reads on the computer, and returns what it writes back.
    private func afterAFontChange(_ stored: [String: String], source: ComputerAppearanceSource = .personal) async throws -> [String: String] {
        try await writtenBack(stored, source: source) { look, unlocked in
            ComputerAppearance.preferences(skin: look.skin ?? .sagaxDark, font: .serif, retroUnlocked: unlocked, auto: look.auto,
                                           tint: look.tint, depth: look.depth, texture: look.texture)
        }
    }

    private func writtenBack(_ stored: [String: String], source: ComputerAppearanceSource = .personal,
                             _ change: (ComputerAppearance, Bool) -> [String: String]) async throws -> [String: String] {
        let path = source == .personal ? "/api/me/appearance" : "/api/me/preferences"
        let body = String(decoding: try JSONSerialization.data(withJSONObject: ["stored": true, "preferences": stored, "updatedAt": 1]), as: UTF8.self)
        AppearanceStub.routes["GET \(path)"] = (200, body)
        AppearanceStub.routes["PUT \(path)"] = (200, #"{"stored":true,"preferences":{},"updatedAt":2}"#)
        let look = ComputerAppearance(preferences: stored, personRecord: source == .organization)
        try await client.saveComputerAppearance(change(look, look.retroUnlocked), to: source)
        let put = try XCTUnwrap(AppearanceStub.requests.last { $0.method == "PUT" })
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: put.body ?? Data()) as? [String: [String: String]])["preferences"] ?? [:]
    }

    /// A choice the phone cannot draw is the computer's all the same: changing something else here never erases it.
    func testAChoiceThePhoneCannotDrawSurvivesAnotherChange() async throws {
        let looks: [[String: String]] = [
            ["omb-skin": "sagax-dark", "omb-skin-tint": "red"],
            ["omb-skin": "sagax-light", "omb-skin-tint": "green", "omb-skin-mode": "auto"],
            ["omb-skin": "sagax-light", "omb-skin-tint": "custom:#336699"],
            ["omb-skin": "pulsatrix", "omb-skin-tint": "custom-duo:#112233,#445566,135", "omb-skin-texture": "mesh"],
            ["omb-skin": "duet-light"],
            ["omb-skin": "claude-dark"],
            ["omb-skin": "dots-light", "omb-skin-tint": "blue"],
            ["omb-skin": "dusk"],
            ["omb-skin": "midnight", "omb-skin-tint": "red", "omb-skin-depth": "full", "omb-skin-texture": "grid"],
        ]
        for look in looks {
            for source in [ComputerAppearanceSource.personal, .organization] {
                let kept = try await afterAFontChange(look, source: source).filter { $0.key != "omb-skin-variants" }
                XCTAssertEqual(kept, look.merging(["omb-font": "serif"]) { $1 }, "\(look) on \(source)")
            }
        }
    }

    func testASkinPickedOnThePhoneReplacesTheComputersLook() async throws {
        let picked = try await writtenBack(["omb-skin": "sagax-dark", "omb-skin-tint": "red", "omb-skin-mode": "auto"]) { _, unlocked in
            ComputerAppearance.preferences(skin: .atelier, font: .skin, retroUnlocked: unlocked)
        }
        XCTAssertEqual(picked, ["omb-skin": "atelier", "omb-font": "skin"], "another family: its own look")
        let light = try await writtenBack(["omb-skin": "sagax-dark", "omb-skin-tint": "red"]) { _, unlocked in
            ComputerAppearance.preferences(skin: .sagaxLight, font: .skin, retroUnlocked: unlocked)
        }
        XCTAssertEqual(light, ["omb-skin": "sagax-light", "omb-skin-tint": "red", "omb-font": "skin"], "the same family by day keeps the colour the phone could not show")
        let plain = try await writtenBack(["omb-skin": "foundry", "omb-skin-tint": "red"]) { _, unlocked in
            ComputerAppearance.preferences(skin: .foundry, font: .skin, retroUnlocked: unlocked)
        }
        XCTAssertEqual(plain, ["omb-skin": "foundry", "omb-font": "skin"], "a colour the phone shows is removed when it is taken off there")
    }

    func testALookThatCannotBeReadFirstIsNotOverwritten() async throws {
        AppearanceStub.routes["GET /api/me/appearance"] = (500, "{}")
        AppearanceStub.routes["PUT /api/me/appearance"] = (200, #"{"stored":true,"preferences":{},"updatedAt":2}"#)
        do {
            try await client.saveComputerAppearance(ComputerAppearance.preferences(skin: .midnight, font: .skin, retroUnlocked: false), to: .personal)
            XCTFail("the failed read is reported")
        } catch {}
        XCTAssertFalse(AppearanceStub.requests.contains { $0.method == "PUT" })
    }

    func testAPersonalComputerKeepsTheHdMascotsSwitchWithItsLook() async throws {
        AppearanceStub.routes["GET /api/me/appearance"] = (200, #"{"stored":true,"preferences":{"omb-skin":"atelier","sagax.hdMascots.v1":"off"},"updatedAt":1}"#)
        AppearanceStub.routes["PUT /api/me/appearance"] = (200, #"{"stored":true,"preferences":{},"updatedAt":2}"#)
        let read = await client.hdMascotsPreference()
        XCTAssertEqual(read, "off")
        await client.saveHdMascotsPreference(true)
        let put = try XCTUnwrap(AppearanceStub.requests.last { $0.method == "PUT" })
        XCTAssertEqual(put.path, "/api/me/appearance")
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: put.body ?? Data()) as? [String: [String: String]])
        // only the switch changes: the computer's look stays
        XCTAssertEqual(json["preferences"], ["omb-skin": "atelier", "sagax.hdMascots.v1": "on"])
    }

    func testWritingTheLookBackKeepsAPersonalComputersHdMascotsSwitch() async throws {
        AppearanceStub.routes["GET /api/me/appearance"] = (200, #"{"stored":true,"preferences":{"omb-skin":"atelier","sagax.hdMascots.v1":"off"},"updatedAt":1}"#)
        AppearanceStub.routes["PUT /api/me/appearance"] = (200, #"{"stored":true,"preferences":{},"updatedAt":2}"#)
        try await client.saveComputerAppearance(ComputerAppearance.preferences(skin: .midnight, font: .skin, retroUnlocked: false), to: .personal)
        let put = try XCTUnwrap(AppearanceStub.requests.last { $0.method == "PUT" })
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: put.body ?? Data()) as? [String: [String: String]])
        XCTAssertEqual(json["preferences"], ["omb-skin": "midnight", "omb-font": "skin", "sagax.hdMascots.v1": "off"])
    }

    func testAnOrganizationServerKeepsTheHdMascotsSwitchInThePersonsRecord() async throws {
        AppearanceStub.routes["GET /api/me/preferences"] = (200, #"{"stored":true,"preferences":{"omb-language":"fr"},"updatedAt":1}"#)
        AppearanceStub.routes["PUT /api/me/preferences"] = (200, #"{"stored":true,"preferences":{},"updatedAt":2}"#)
        let read = await client.hdMascotsPreference()
        XCTAssertNil(read)
        await client.saveHdMascotsPreference(false)
        let put = try XCTUnwrap(AppearanceStub.requests.last { $0.method == "PUT" })
        XCTAssertEqual(put.path, "/api/me/preferences")
        XCTAssertFalse(AppearanceStub.requests.contains { $0.path == "/api/me/appearance" })
    }
}
