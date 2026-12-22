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
