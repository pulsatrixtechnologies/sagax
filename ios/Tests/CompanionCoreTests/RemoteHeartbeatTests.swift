import Network
import XCTest
@testable import CompanionCore

/// A WebSocket server on this computer that never says anything by itself.
private final class SilentSocketServer: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "silent-socket")
    private var connections = [NWConnection]()
    var port: Int { Int(listener.port!.rawValue) }

    init(answersPings: Bool, ready: XCTestExpectation) throws {
        let options = NWProtocolWebSocket.Options()
        options.autoReplyPing = answersPings
        let parameters = NWParameters.tcp
        parameters.defaultProtocolStack.applicationProtocols.insert(options, at: 0)
        listener = try NWListener(using: parameters, on: .any)
        listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { return }
            self.connections.append(connection)
            connection.start(queue: self.queue)
            self.read(connection)
        }
        listener.start(queue: queue)
    }

    private func read(_ connection: NWConnection) {
        connection.receiveMessage { [weak self] _, _, _, error in
            if error == nil { self?.read(connection) }
        }
    }

    func stop() { queue.sync { connections.forEach { $0.cancel() }; listener.cancel() } }
}

final class RemoteHeartbeatTests: XCTestCase {
    private final class Ending: @unchecked Sendable {
        private let lock = NSLock()
        private var value = false
        var happened: Bool { lock.withLock { value } }
        func mark() { lock.withLock { value = true } }
    }

    /// Opens the control socket (a one second request timeout) and says
    /// whether it ended within `seconds`.
    private func ends(answersPings: Bool, within seconds: Double, heartbeat: RemoteHeartbeat?) async throws -> Bool {
        let ready = expectation(description: "listening")
        let server = try SilentSocketServer(answersPings: answersPings, ready: ready)
        defer { server.stop() }
        await fulfillment(of: [ready], timeout: 5)
        let session = URLSession(configuration: .ephemeral)
        defer { session.invalidateAndCancel() }
        let client = CompanionClient(connection: Connection(name: "Demo", host: "127.0.0.1", port: server.port),
                                     token: nil, session: session, requestTimeout: 1)
        let socket = try client.controlSocket(botId: "demo", sessionId: "aaaaaaaaaaaa")
        socket.resume()
        try await socket.send(.string("{}"))
        let ending = Ending()
        let reading = Task { do { _ = try await socket.receive() } catch { ending.mark() } }
        let watching = Task { await heartbeat?.watch(socket) }
        defer { watching.cancel(); reading.cancel(); socket.cancel() }
        try await Task.sleep(for: .seconds(seconds))
        return ending.happened
    }

    func testAStillScreenKeepsItsConnection() async throws {
        let ended = try await ends(answersPings: true, within: 4, heartbeat: nil)
        XCTAssertFalse(ended, "a silent connection was cut by the request timeout")
    }

    func testPongsKeepASilentConnectionWatched() async throws {
        let beat = RemoteHeartbeat(interval: .milliseconds(200), silence: .milliseconds(900))
        let ended = try await ends(answersPings: true, within: 3, heartbeat: beat)
        XCTAssertFalse(ended)
    }

    func testAConnectionThatAnswersNothingIsCut() async throws {
        let beat = RemoteHeartbeat(interval: .milliseconds(200), silence: .milliseconds(900))
        let ended = try await ends(answersPings: false, within: 3, heartbeat: beat)
        XCTAssertTrue(ended)
    }

    func testALossIsSeenInUnderThirtySeconds() {
        let beat = RemoteHeartbeat()
        XCTAssertLessThan(beat.interval + beat.silence, .seconds(30))
    }

    func testTrafficCountsAsLife() async {
        let beat = RemoteHeartbeat(interval: .milliseconds(100), silence: .milliseconds(500))
        let traffic = Task { while !Task.isCancelled { beat.heard(); try? await Task.sleep(for: .milliseconds(50)) } }
        let watching = Task { await beat.watch(ping: { _ in }) }
        try? await Task.sleep(for: .milliseconds(1500))
        watching.cancel()
        let lost = await watching.value
        XCTAssertFalse(lost)
        traffic.cancel()
    }
}
