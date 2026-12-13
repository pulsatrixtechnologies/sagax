import AlarmKit
import CompanionCore
import SwiftUI

@available(iOS 26.0, *)
@MainActor
struct PhoneTimerRunner: PhoneTimerSystem {
    static let timers = PhoneTimers(system: PhoneTimerRunner())
    private let manager = AlarmManager.shared

    func authorize() async throws {
        guard try await manager.requestAuthorization() == .authorized else {
            throw PhoneToolError.permission("Alarms")
        }
    }

    func start(id: UUID, seconds: Double) async throws -> UUID {
        let stop = AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.circle")
        let alert = AlarmPresentation.Alert(title: "Timer", stopButton: stop)
        let presentation = AlarmPresentation(alert: alert, countdown: .init(title: "Timer"))
        let attributes = AlarmAttributes<PhoneTimerMetadata>(presentation: presentation, tintColor: .orange)
        let configuration = AlarmManager.AlarmConfiguration<PhoneTimerMetadata>.timer(duration: seconds, attributes: attributes)
        return try await manager.schedule(id: id, configuration: configuration).id
    }

    func status(id: UUID) throws -> String? {
        guard let alarm = try manager.alarms.first(where: { $0.id == id }) else { return nil }
        guard alarm.schedule == nil, alarm.countdownDuration != nil else {
            throw PhoneToolError.invalid("The requested item is not a timer.")
        }
        switch alarm.state {
        case .scheduled: return "scheduled"
        case .countdown: return "countdown"
        case .paused: return "paused"
        case .alerting: return "alerting"
        @unknown default: throw PhoneToolError.unavailable("Unknown timer state.")
        }
    }

    func cancel(id: UUID) throws {
        try manager.cancel(id: id)
    }
}
