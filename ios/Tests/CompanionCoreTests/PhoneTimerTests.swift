import XCTest
@testable import CompanionCore

@MainActor
private final class Clock: PhoneTimerSystem {
    var now = Date(timeIntervalSince1970: 86_370)
    var deadlines: [UUID: Date] = [:]
    let alarm = UUID()
    var authorized = true
    var ignoreCancel = false
    var ignoreStart = false
    var assigned: UUID?
    var starts = 0

    func authorize() async throws {
        if !authorized { throw CocoaError(.fileReadNoPermission) }
    }

    func start(id: UUID, seconds: Double) async throws -> UUID {
        starts += 1
        let id = assigned ?? id
        if !ignoreStart { deadlines[id] = now.addingTimeInterval(seconds) }
        return id
    }

    func status(id: UUID) throws -> String? {
        guard let end = deadlines[id] else { return nil }
        return now < end ? "countdown" : "alerting"
    }

    func cancel(id: UUID) throws {
        XCTAssertNotEqual(id, alarm)
        if !ignoreCancel { deadlines.removeValue(forKey: id) }
    }
}

@MainActor
final class PhoneTimerTests: XCTestCase {
    private let suite = UUID().uuidString
    private let clock = Clock()
    private var timers: PhoneTimers { PhoneTimers(system: clock, defaults: UserDefaults(suiteName: suite)!) }

    private func request(_ id: String = "first", seconds: Double = 90, cancel: UUID? = nil) throws -> PhoneToolRequest {
        var row = try JSONDecoder().decode(PhoneToolRequest.self, from: Data(#"{"id":"r","tool":"alarms","botId":"wren","access":"write"}"#.utf8))
        row.id = id
        row.args = cancel.map { ["action": .string("cancel_timer"), "timerId": .string($0.uuidString)] }
            ?? ["action": .string("start_timer"), "durationSeconds": .number(seconds)]
        return row
    }

    func testMidnightReplayRelaunchCancelAndRestart() async throws {
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        let first = try await timers.run(request(), connection: "demo")
        let id = try XCTUnwrap(first.object?["timerId"]?.string.flatMap(UUID.init))
        XCTAssertEqual(clock.deadlines[id]?.timeIntervalSince1970, 86_460)
        clock.now.addTimeInterval(45)
        let replay = try await timers.run(request(), connection: "demo")
        XCTAssertEqual(first, replay)
        XCTAssertEqual(clock.deadlines.count, 1)
        XCTAssertEqual(clock.deadlines[id]?.timeIntervalSince1970, 86_460)
        clock.now.addTimeInterval(45)
        let ringing = try await timers.run(request(), connection: "demo")
        XCTAssertEqual(ringing.object?["status"], .string("alerting"))
        let cancelled = try await timers.run(request("stop", cancel: id), connection: "demo")
        XCTAssertEqual(cancelled.object?["status"], .string("cancelled"))
        XCTAssertTrue(clock.deadlines.isEmpty)
        let stale = try await timers.run(request(), connection: "demo")
        XCTAssertEqual(stale.object?["status"], .string("inactive"))
        let next = try await timers.run(request("second"), connection: "demo")
        XCTAssertNotEqual(next.object?["timerId"], first.object?["timerId"])
        XCTAssertEqual(clock.deadlines.count, 1)
    }

    private func reject(_ row: PhoneToolRequest, connection: String = "demo") async {
        do {
            _ = try await timers.run(row, connection: connection)
            XCTFail("Unexpected success")
        } catch {}
    }

    func testReturnedIdentityAndConcurrentReplay() async throws {
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        let id = UUID()
        clock.assigned = id
        let runner = timers
        let row = try request()
        async let one = runner.run(row, connection: "demo")
        async let two = runner.run(row, connection: "demo")
        let (first, replay) = try await (one, two)
        XCTAssertEqual(first, replay)
        XCTAssertEqual(first.object?["timerId"], .string(id.uuidString))
        XCTAssertEqual(clock.starts, 1)
        clock.authorized = false
        await reject(try request("stop", cancel: id))
        XCTAssertEqual(clock.deadlines.count, 1)
        clock.authorized = true
        _ = try await timers.run(request("stop", cancel: id), connection: "demo")
        XCTAssertTrue(clock.deadlines.isEmpty)
    }

    func testUnconfirmedStart() async throws {
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        clock.ignoreStart = true
        await reject(try request())
        XCTAssertEqual(clock.starts, 1)
    }

    func testInvalidAndDenied() async throws {
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        for value in [0, -1, 0.5, Double.infinity, Double.nan] {
            await reject(try request(seconds: value))
        }
        clock.authorized = false
        await reject(try request())
        XCTAssertTrue(clock.deadlines.isEmpty)
    }

    func testIsolationAndUnconfirmedCancellation() async throws {
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        await reject(try request(cancel: clock.alarm))
        let result = try await timers.run(request(), connection: "demo")
        let id = try XCTUnwrap(result.object?["timerId"]?.string.flatMap(UUID.init))
        var cancel = try request("stop", cancel: id)
        await reject(cancel, connection: "other")
        cancel.botId = "other"
        await reject(cancel)
        clock.ignoreCancel = true
        await reject(try request("stop", cancel: id))
        XCTAssertEqual(clock.deadlines.count, 1)
    }
}
