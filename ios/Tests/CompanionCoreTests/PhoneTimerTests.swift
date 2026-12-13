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
    var labels: [String?] = []

    func authorize() async throws {
        if !authorized { throw CocoaError(.fileReadNoPermission) }
    }

    func start(id: UUID, seconds: Double, label: String?) async throws -> UUID {
        starts += 1
        labels.append(label)
        let id = assigned ?? id
        if !ignoreStart { deadlines[id] = now.addingTimeInterval(seconds) }
        return id
    }

    func create(id: UUID, alarm: PhoneAlarm) async throws -> UUID {
        try await start(id: id, seconds: 3600, label: alarm.label)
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

    // A reserved ID with no scheduled item must be retried, unlike a completed timer.
    func testInterruptedReservationIsRetried() async throws {
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        clock.ignoreStart = true
        await reject(try request())
        clock.ignoreStart = false
        let result = try await timers.run(request(), connection: "demo")
        XCTAssertEqual(result.object?["status"], .string("countdown"))
        XCTAssertEqual(clock.starts, 2)
        XCTAssertEqual(clock.deadlines.count, 1)
    }

    func testOneDayLimit() async throws {
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        await reject(try request(seconds: 86401))
        _ = try await timers.run(request(seconds: 86400), connection: "demo")
        XCTAssertEqual(clock.deadlines.values.first, clock.now.addingTimeInterval(86400))
    }

    func testAlarmReturnsAssignedIDAndCanOnlyBeCancelledByOwner() async throws {
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        let id = UUID()
        clock.assigned = id
        var create = try request()
        create.args = ["action": .string("create"), "label": .string("Wake"), "hour": .number(7), "minute": .number(0)]
        let result = try await timers.run(create, connection: "demo")
        XCTAssertEqual(result.object?["created"]?.object?["timerId"], .string(id.uuidString))
        var cancel = try request("stop", cancel: id)
        await reject(cancel, connection: "other")
        cancel.botId = "other"
        await reject(cancel)
        XCTAssertEqual(clock.deadlines.count, 1)
        cancel.botId = create.botId
        let card = timers.card(cancel, connection: "demo")
        XCTAssertEqual(card.string("label"), "Wake")
        XCTAssertEqual(card.flag("isAlarm"), true)
        let stopped = try await timers.run(cancel, connection: "demo")
        XCTAssertEqual(stopped.object?["status"], .string("cancelled"))
        let repeated = try await timers.run(cancel, connection: "demo")
        XCTAssertEqual(repeated.object?["status"], .string("inactive"))
    }

    func testPairingReplacementAndDemoKeepDistinctOwners() async throws {
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        func owner(_ id: String, _ person: String) throws -> String {
            let connection = Connection(id: id, name: "Desk", host: "example.invalid", port: 443)
            return try XCTUnwrap(PhoneTimers.owner(connection, principal: person, demo: false))
        }
        let first = try owner("a", "one")
        let next = try owner("b", "one")
        let demo = try XCTUnwrap(PhoneTimers.owner(nil, principal: nil, demo: true))
        XCTAssertNotEqual(first, demo)
        var row = try request()
        row.args["label"] = .string("Tea")
        let result = try await timers.run(row, connection: first)
        let replay = try await timers.run(row, connection: next)
        XCTAssertEqual(result, replay)
        XCTAssertEqual(clock.starts, 1)
        let id = try XCTUnwrap(result.object?["timerId"]?.string.flatMap(UUID.init))
        let cancel = try request("stop", cancel: id)
        let card = timers.card(cancel, connection: next)
        XCTAssertEqual(PhoneToolDetails.fields(card).first?.value, "Tea")
        XCTAssertNil(timers.card(cancel, connection: demo).string("label"))
        await reject(cancel, connection: try owner("b", "two"))
        _ = try await timers.run(cancel, connection: next)
        XCTAssertTrue(clock.deadlines.isEmpty)
        _ = try await timers.run(row, connection: demo)
        XCTAssertEqual(clock.starts, 2)
    }

    // Two timers of one bot are told apart on the phone by the name it gave each.
    func testNamedTimerReachesThePhoneWithItsLabel() async throws {
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        var pasta = try request("pasta")
        pasta.args["label"] = .string("Pasta")
        _ = try await timers.run(pasta, connection: "demo")
        _ = try await timers.run(request("plain"), connection: "demo")
        XCTAssertEqual(clock.labels, ["Pasta", nil])
    }

    // Just after launch the account is not loaded yet: a timer filed then would sit under
    // nobody and the same person could not cancel it later, so the phone asks first.
    func testTimerChangesWaitForTheSignedInAccount() async throws {
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        let connection = Connection(id: "a", name: "Desk", host: "example.invalid", port: 443)
        let early = try XCTUnwrap(PhoneTimers.owner(connection, principal: nil, demo: false))
        let loaded = try XCTUnwrap(PhoneTimers.owner(connection, principal: "one", demo: false))
        let started = try await timers.run(request(), connection: early)
        let id = try XCTUnwrap(started.object?["timerId"]?.string.flatMap(UUID.init))
        await reject(try request("stop", cancel: id), connection: loaded)
        XCTAssertEqual(clock.deadlines.count, 1)

        let start = try request()
        var list = start
        list.access = "read"
        list.args = ["action": .string("list")]
        XCTAssertTrue(PhoneTimers.needsAccount([list, start], accountLoaded: false, demo: false))
        XCTAssertTrue(PhoneTimers.needsAccount([try request("stop", cancel: id)], accountLoaded: false, demo: false))
        XCTAssertFalse(PhoneTimers.needsAccount([start], accountLoaded: true, demo: false))
        XCTAssertFalse(PhoneTimers.needsAccount([start], accountLoaded: false, demo: true))
        XCTAssertFalse(PhoneTimers.needsAccount([list], accountLoaded: false, demo: false))
    }

    // The account read after launch can last a minute on a slow connection, and a request
    // lives five. The look for requests once waited for that read before it listed them, so
    // a live timer card could be lost unseen and the bot got nothing. The list never waits
    // for the account; filing the timer does, so it is still filed under the signed-in person.
    func testSlowAccountLoadNeverHoldsBackALiveRequest() async throws {
        let inbox = PhoneToolInbox()
        var live = try request("live")
        live.expiresAt = 1_300_000
        var late = try request("late")
        late.expiresAt = 1_000_000
        var loads = 0
        var account: String?
        var release: CheckedContinuation<Void, Never>?
        let slow: PhoneToolInbox.AccountLoad = {
            loads += 1
            await withCheckedContinuation { release = $0 }
            account = "person"
        }

        let now = Date(timeIntervalSince1970: 1_000)
        let open = inbox.open([live, late, try request("done")], answered: ["done"], accountLoaded: false, demo: false,
                              now: now, loadAccount: slow)
        XCTAssertEqual(open.map(\.id), ["live"])
        XCTAssertNil(account, "The card is up while the account is still loading")

        let filed = Task { () -> String? in
            await inbox.accountKnown(before: live, accountLoaded: account != nil, demo: false, loadAccount: slow)
            return account
        }
        while release == nil { await Task.yield() }
        XCTAssertEqual(loads, 1, "Filing joins the load the look started")
        release?.resume()
        let owner = await filed.value
        XCTAssertEqual(owner, "person")

        // the account is known, the request only reads, or this is the demo
        await inbox.accountKnown(before: live, accountLoaded: true, demo: false, loadAccount: slow)
        var list = live
        list.access = "read"
        list.args = ["action": .string("list")]
        XCTAssertEqual(inbox.open([list], answered: [], accountLoaded: false, demo: false, now: now, loadAccount: slow), [list])
        XCTAssertEqual(inbox.open([live], answered: [], accountLoaded: false, demo: true, now: now, loadAccount: slow), [live])
        await Task.yield()
        XCTAssertEqual(loads, 1, "Nothing to learn: no account read")
    }
}
