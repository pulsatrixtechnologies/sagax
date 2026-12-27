import Foundation

/// Tells a quiet remote screen from a lost one.
///
/// The helper sends nothing while the picture does not change and the server
/// never pings, so silence alone proves nothing. This side pings: a pong, or
/// anything else that arrives, says the connection is alive.
public final class RemoteHeartbeat: @unchecked Sendable {
    public typealias Pong = @Sendable (Error?) -> Void

    let interval: Duration
    let silence: Duration
    private let lock = NSLock()
    private var last = ContinuousClock.now

    /// A loss is seen at most `silence` plus `interval` after the last sign
    /// of life: 27 seconds.
    public init(interval: Duration = .seconds(7), silence: Duration = .seconds(20)) {
        self.interval = interval
        self.silence = silence
    }

    /// Something arrived. A pong can wait behind a large picture on a slow link.
    public func heard() { lock.withLock { last = .now } }

    private var quietFor: Duration { lock.withLock { last.duration(to: .now) } }

    /// Pings until nothing has answered for `silence` (true) or until cancelled (false).
    public func watch(ping: (@escaping Pong) -> Void) async -> Bool {
        heard()
        var tick = ContinuousClock.now
        while !Task.isCancelled {
            ping { [weak self] error in if error == nil { self?.heard() } }
            try? await Task.sleep(for: interval)
            guard !Task.isCancelled else { return false }
            // The app was suspended: that time says nothing about the
            // connection, which gets a new chance to answer.
            if tick.duration(to: .now) > interval * 2 { heard() }
            tick = .now
            if quietFor >= silence { return true }
        }
        return false
    }

    /// Cancels the socket once it is lost: its pending `receive` then throws.
    public func watch(_ socket: URLSessionWebSocketTask) async {
        if await watch(ping: { socket.sendPing(pongReceiveHandler: $0) }) { socket.cancel() }
    }
}
