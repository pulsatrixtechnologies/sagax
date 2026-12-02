import Combine
import CompanionCore
import XCTest
@testable import Sagax

/// Intercepts every request from the fixture client, including a mistaken
/// call-start POST after a failed realtime connection.
private final class UnexpectedCallRequest: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        XCTFail("A failed realtime socket registered a call session")
        client?.urlProtocol(self, didFailWithError: URLError(.cancelled))
    }
    override func stopLoading() {}
}

@MainActor
final class CarCallStartTests: XCTestCase {
    func testFailedSocketEndsCarCallAndAnnouncesReasonOnlyToTheConnectedCar() async throws {
        try await checkFailedStart(inCar: true)
    }

    func testFailedSocketLeavesItsReasonOnThePhoneCallScreen() async throws {
        try await checkFailedStart(inCar: false)
    }

    private func checkFailedStart(inCar: Bool) async throws {
        let bot = try JSONDecoder().decode(Bot.self, from: Data(#"""
        {"id":"fixture","threadId":"thread","name":"Scout","title":"","description":"","notifications":true,
         "color":"green","unread":false,"modelSelection":{"instanceId":"engine","model":"basic"},"createdAt":1}
        """#.utf8))
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [UnexpectedCallRequest.self]
        let client = CompanionClient(connection: Connection(name: "Fixture", host: "localhost", port: 80), token: "fixture",
                                     session: URLSession(configuration: sessionConfig))
        _ = try client.voiceModeRealtimeRequest(botId: bot.id, voice: nil, language: "auto", threadId: bot.threadId)
        let controller = CallController.shared
        let wasConnected = CarRoute.carPlayConnected
        CarRoute.carPlayConnected = inCar
        defer {
            controller.end()
            CarRoute.carPlayConnected = wasConnected
        }
        var reasons: [String] = []
        let subscription = controller.carCallEnded.sink { reasons.append($0) }
        defer { subscription.cancel() }
        controller.prepareCall(.bot(bot), session: SessionHub.session, isRoom: false)
        let call = RealtimeVoiceCall(openSocket: { nil })
        await controller.startRealtime(call, bot: bot, chat: .bot(bot), client: client)
        let reason = try XCTUnwrap(controller.note)
        XCTAssertFalse(reason.isEmpty)
        XCTAssertEqual(controller.state.phase, .ended)
        XCTAssertEqual(controller.target?.id, inCar ? nil : bot.id)
        XCTAssertEqual(reasons, inCar ? [reason] : [])
        XCTAssertNil(controller.callAlive)
        XCTAssertNil(controller.unavailable, "The phone's chat would show a second alert")
        let nextCar = controller.carCallEnded.sink { _ in XCTFail("A reconnect replayed an old car alert") }
        nextCar.cancel()
    }
}
