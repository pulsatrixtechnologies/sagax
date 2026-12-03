import Foundation

/// Wake the open watch transcript when its server-side contents change.
/// Reads can overlap a burst of frames. Keep every changed segment and let
/// one follow-up read cover the whole burst.
@MainActor
public final class WatchChatUpdates {
    private let threads: Set<String>
    private let retryAfter: Duration
    private let reads = AsyncStream<Void>.makeStream(bufferingPolicy: .bufferingNewest(1))
    private var dirty: Set<String>
    private var connected = false
    private var readable = false
    private var polling: Task<Void, Never>?

    public init(threads: Set<String>, retryAfter: Duration = .seconds(4)) {
        self.threads = threads
        self.retryAfter = retryAfter
        dirty = threads
    }

    public func follow(
        events: @escaping @MainActor () throws -> AsyncThrowingStream<StreamFrame, Error>,
        recover: @escaping @MainActor (Error) async -> Void,
        reload: @MainActor (Set<String>) async -> Bool
    ) async {
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await self.listen(events: events, recover: recover) }
            for await _ in reads.stream {
                guard !Task.isCancelled else { break }
                let changed = dirty
                dirty.removeAll()
                readable = await reload(changed)
                updatePolling()
            }
            group.cancelAll()
        }
        polling?.cancel()
    }

    private func listen(
        events: @MainActor () throws -> AsyncThrowingStream<StreamFrame, Error>,
        recover: @MainActor (Error) async -> Void
    ) async {
        updatePolling()
        while !Task.isCancelled {
            do {
                for try await envelope in try events() {
                    guard !Task.isCancelled else { return }
                    switch envelope.frame {
                    case .hello:
                        // A new subscription has no replay cursor. Read after
                        // hello to include changes between the two connections.
                        connected = true
                        dirty = threads
                        updatePolling()
                    case let .message(id, _), let .messagePatch(id, _),
                         let .messageRemoved(id, _), let .thread(id, _):
                        guard threads.contains(id) else { continue }
                        dirty.insert(id)
                    default:
                        continue
                    }
                    reads.continuation.yield(())
                }
            } catch {
                guard !Task.isCancelled else { return }
                connected = false
                updatePolling()
                await recover(error)
            }
            guard !Task.isCancelled else { return }
            connected = false
            updatePolling()
            do { try await Task.sleep(for: retryAfter) } catch { return }
        }
    }

    /// The original HTTP refresh still works when a route delays or refuses
    /// the event stream, or a transcript read fails on an otherwise live stream.
    private func updatePolling() {
        if connected && readable || Task.isCancelled {
            polling?.cancel()
            polling = nil
        } else if polling == nil {
            polling = Task {
                while !Task.isCancelled {
                    if !connected { dirty = threads }
                    reads.continuation.yield(())
                    do { try await Task.sleep(for: retryAfter) } catch { return }
                }
            }
        }
    }
}
