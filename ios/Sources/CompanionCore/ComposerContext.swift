extension Bot {
    /// As in contextHalf, the last reading expires when the thread is compacted.
    public var composerContextPercent: Int? {
        let latest = messages?.last { $0.kind == .compaction || ($0.role == .bot && $0.kind == .text) }
        guard latest?.kind != .compaction else { return nil }
        return DevContextShare(tasks?.first { $0.threadId == threadId }?.usage)?.percent
    }
}
