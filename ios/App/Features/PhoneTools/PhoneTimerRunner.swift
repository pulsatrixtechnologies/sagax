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

    func start(id: UUID, seconds: Double, label: String?) async throws -> UUID {
        let stop = AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.circle")
        // Two timers of one bot are told apart by the name it gave each.
        let title: LocalizedStringResource = label.map { LocalizedStringResource(stringLiteral: $0) } ?? "Timer"
        let alert = AlarmPresentation.Alert(title: title, stopButton: stop)
        let presentation = AlarmPresentation(alert: alert, countdown: .init(title: title))
        let attributes = AlarmAttributes<PhoneTimerMetadata>(presentation: presentation, metadata: PhoneTimerMetadata(label: label), tintColor: .orange)
        let configuration = AlarmManager.AlarmConfiguration<PhoneTimerMetadata>.timer(duration: seconds, attributes: attributes)
        return try await manager.schedule(id: id, configuration: configuration).id
    }

    func create(id: UUID, alarm: PhoneAlarm) async throws -> UUID {
        let stop = AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.circle")
        let alert = AlarmPresentation.Alert(title: LocalizedStringResource(stringLiteral: alarm.label), stopButton: stop)
        let attributes = AlarmAttributes<PhoneAlarmMetadata>(presentation: AlarmPresentation(alert: alert), tintColor: .orange)
        let time = Alarm.Schedule.Relative.Time(hour: alarm.hour, minute: alarm.minute)
        let schedule = Alarm.Schedule.relative(.init(time: time, repeats: .never))
        let configuration = AlarmManager.AlarmConfiguration<PhoneAlarmMetadata>.alarm(schedule: schedule, attributes: attributes)
        return try await manager.schedule(id: id, configuration: configuration).id
    }

    func status(id: UUID) throws -> String? {
        guard let alarm = try manager.alarms.first(where: { $0.id == id }) else { return nil }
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
