import Foundation

public struct RoutineScheduleDetail: Decodable, Sendable {
    public let routine: Routine
    public let summary: String
    /// Scheduler timestamps in milliseconds since the Unix epoch.
    public let dates: [Double]
    public let timeZone: String
}
