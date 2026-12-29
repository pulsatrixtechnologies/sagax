// The computer viewer's state and wire traffic (parity 13 and 11).
//
// Control is a lease: taking it (POST .../computer/control take) stops the
// bot's own hands until it is released, here or when the view goes away.
// While held, input is queued, merged and sent at most one batch at a time
// on a ~60 Hz tick (CompanionCore `ComputerInputBatcher`), and the picture
// is refreshed with direct captures on top of the event stream's frames.
import CompanionCore
import SwiftUI
import UIKit

@MainActor
final class ComputerController: ObservableObject {
    enum ControlPhase: Equatable { case idle, taking, held, releasing }

    enum Prompt: Identifiable, Equatable {
        /// Input was refused: offer to take control.
        case takeControl
        case heldElsewhere
        case message(String)
        var id: String {
            switch self {
            case .takeControl: "take"
            case .heldElsewhere: "elsewhere"
            case let .message(text): "message:\(text)"
            }
        }
    }

    let botId: String
    /// One lease per bot on this phone, kept across launches: if the app is
    /// killed while in control, the next launch takes the same hold back
    /// instead of finding it held by "someone else".
    let leaseId: String

    @Published private(set) var phase: ControlPhase = .idle
    @Published private(set) var image: UIImage?
    @Published private(set) var pointer = RemotePointerEstimate()
    /// True once the person has moved the trackpad: the drawn arrow stays
    /// hidden at the default centre until then (the desktop shows none).
    @Published private(set) var pointerMoved = false
    @Published private(set) var showsToast = false
    @Published private(set) var noComputer = false
    @Published var prompt: Prompt?
    /// A short status line under the frame (an error, a copy done).
    @Published var notice: String?
    @Published private(set) var modifiers: Set<ComputerModifier> = []
    @Published private(set) var refreshing = false

    /// The DEBUG parity harness keeps the toast up for its screenshot.
    var pinsToast = false
    /// The frame's on-screen width, for the pointer gain.
    var frameWidth: CGFloat = 402 {
        didSet { updateGain() }
    }

    private var clientProvider: @MainActor () -> CompanionClient?
    private var translator = TrackpadTranslator()
    private var keyboard = RemoteKeyboardTranslator()
    private var batcher = ComputerInputBatcher()
    private var inFlight = false
    private var flushTask: Task<Void, Never>?
    private var pollTask: Task<Void, Never>?
    private var toastTask: Task<Void, Never>?
    private var visible = false

    private(set) var remoteSession: RemoteSessionView?
    private var socket: URLSessionWebSocketTask?
    private var stream: Task<Void, Never>?
    struct Monitor: Identifiable, Equatable {
        let id: String
        let name: String
    }
    @Published private(set) var monitors = [Monitor]()
    @Published private(set) var selectedMonitor = "all"

    func selectMonitor(_ id: String) {
        guard let socket, monitors.contains(where: { $0.id == id }),
              let data = try? JSONEncoder().encode(["t": "screen", "id": id]) else { return }
        Task {
            do { try await socket.send(.string(String(decoding: data, as: UTF8.self))) }
            catch { socket.cancel() }
        }
    }

    private func updateMonitors(_ json: [String: Any]) {
        guard let screens = json["screens"] as? [[String: Any]] else { return }
        var seen: Set<String> = ["all"]
        let list = screens.compactMap { item -> Monitor? in
            guard let id = item["id"] as? String, seen.insert(id).inserted,
                  let name = item["name"] as? String else { return nil }
            return Monitor(id: id, name: name)
        }
        monitors = list.count > 1 ? [Monitor(id: "all", name: String(localized: "All"))] + list : []
        selectedMonitor = json["screen"] as? String ?? "all"
    }

    private var wire = RemoteWire()
    private var lifecycle = RemoteViewerLifecycle()
    @Published private(set) var ready = false
    var canDrive: Bool { remoteSession == nil || (ready && remoteSession?.screenReadOnly != true) }

    init(botId: String, remoteSession: RemoteSessionView? = nil, client: @escaping @MainActor () -> CompanionClient?) {
        self.botId = botId
        self.remoteSession = remoteSession
        self.clientProvider = client
        let key = "companion.computer.lease.\(botId)"
        if let saved = UserDefaults.standard.string(forKey: key), saved.count >= 16 {
            leaseId = saved
        } else {
            leaseId = ComputerControlLease.make()
            UserDefaults.standard.set(leaseId, forKey: key)
        }
        updateGain()
    }

    /// The view hands over the session's client once it has it.
    func attach(_ client: @escaping @MainActor () -> CompanionClient?) {
        clientProvider = client
    }

    var isHeld: Bool { phase == .held }

    /// The remote screen in pixels, from the latest picture (1280x800 until one arrives).
    var remoteSize: CGSize {
        guard let image, image.size.width > 0 else { return CGSize(width: 1280, height: 800) }
        return CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
    }

    private func updateGain() {
        translator.accelerator.baseGain = Double(remoteSize.width / max(frameWidth, 1))
    }

    // MARK: Lifecycle

    func appear() {
        visible = true
        if remoteSession != nil { connectRemote(); return }
        if image == nil { Task { await refreshPicture(silently: true) } }
    }

    func disappear() {
        visible = false
        if remoteSession != nil { disconnectRemote(); return }
        stopLoops()
        pointerMoved = false
        pointer = RemotePointerEstimate()
        if phase == .held || phase == .taking {
            phase = .idle
            let client = clientProvider()
            let botId = botId, leaseId = leaseId
            Task { _ = try? await client?.releaseComputerControl(botId: botId, controlLeaseId: leaseId) }
        }
    }

    /// The remote viewer's scene changed (`RemoteViewerLifecycle`).
    func sceneChanged(_ scene: RemoteViewerLifecycle.Scene) {
        guard remoteSession != nil else { return }
        switch lifecycle.scene(scene) {
        case .none: break
        case .liftInputs: if isHeld { enqueue(translator.events(for: .dragEnded)) }
        case .releaseControl: releaseForBackground()
        case .reconnect: if visible { connectRemote(resuming: true) }
        }
    }

    /// Asks for the moment it takes to tell the server before iOS suspends
    /// the app: nothing may stay pressed on the other computer.
    private func releaseForBackground() {
        guard phase != .idle else { return }
        let app = UIApplication.shared
        var assertion = UIBackgroundTaskIdentifier.invalid
        let finish = {
            guard assertion != .invalid else { return }
            app.endBackgroundTask(assertion)
            assertion = .invalid
        }
        assertion = app.beginBackgroundTask(withName: "remote-control-release") { finish() }
        Task {
            await releaseControl()
            finish()
        }
    }

    /// A frame from the event stream.
    func streamFrame(_ data: Data?) {
        guard remoteSession == nil, let data else { return }
        // Decoded off the main thread; a frame that finishes after a newer
        // one has been asked for is dropped, so frames never go backwards.
        streamFrameSequence += 1
        let sequence = streamFrameSequence
        Task {
            guard let decoded = await ImageDecoding.prepared(data), sequence == streamFrameSequence else { return }
            setImage(decoded)
        }
    }
    private var streamFrameSequence = 0

    private func setImage(_ new: UIImage) {
        image = new
        updateGain()
    }

    // MARK: Control

    func takeControl() async {
        guard phase == .idle else { return }
        if remoteSession != nil {
            guard canDrive, let socket else { notice = String(localized: "Control was not taken."); return }
            phase = .taking
            do {
                try await socket.send(.string(#"{"t":"grant","on":true}"#))
                guard self.socket === socket, phase == .taking else { return }
                phase = .held
                notice = nil
                translator = TrackpadTranslator()
                wire = RemoteWire()
                updateGain()
                enqueue([.moveTo(x: 0.5, y: 0.5)])
                showToast()
                startLoops()
            } catch { socket.cancel() }
            return
        }
        guard let client = clientProvider() else { notice = String(localized: "This computer is offline."); return }
        phase = .taking
        do {
            let state = try await client.takeComputerControl(botId: botId, controlLeaseId: leaseId)
            guard state.held else { phase = .idle; notice = String(localized: "Control was not taken."); return }
            phase = .held
            notice = nil
            translator = TrackpadTranslator()
            updateGain()
            batcher.clear()
            // Put the pointer where the indicator starts: the centre.
            enqueue([.moveTo(x: 0.5, y: 0.5)])
            showToast()
            startLoops()
        } catch {
            phase = .idle
            handle(error)
        }
    }

    func releaseControl() async {
        if remoteSession != nil, phase == .taking { socket?.cancel(); return }
        guard phase == .held else { return }
        phase = .releasing
        stopLoops()
        batcher.clear()
        if translator.dragging { _ = translator.events(for: .dragEnded) }
        modifiers = []
        keyboard = RemoteKeyboardTranslator()
        if remoteSession != nil {
            if let socket {
                do { try await socket.send(.string(#"{"t":"grant","on":false}"#)) }
                catch { socket.cancel() }
            }
            phase = .idle
            return
        }
        do {
            _ = try await clientProvider()?.releaseComputerControl(botId: botId, controlLeaseId: leaseId)
        } catch {
            handle(error)
        }
        phase = .idle
    }

    private func showToast() {
        toastTask?.cancel()
        withAnimation(.easeOut(duration: 0.25)) { showsToast = true }
        guard !pinsToast else { return }
        toastTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            guard !Task.isCancelled else { return }
            withAnimation(.easeIn(duration: 0.4)) { self?.showsToast = false }
        }
    }

    // MARK: Input

    func handle(_ gesture: TrackpadGesture) {
        guard phase == .held else {
            if gesture == .tap || gesture == .twoFingerTap { prompt = .takeControl }
            return
        }
        enqueue(translator.events(for: gesture))
    }

    func shortcut(_ key: String, modifiers: [ComputerModifier]) {
        guard isHeld else { return }
        enqueue([.key(key, modifiers: modifiers)])
    }

    func type(_ text: String) {
        guard phase == .held else { return }
        enqueue(keyboard.insert(text))
        modifiers = keyboard.modifiers
    }

    func deleteBackward() {
        guard phase == .held else { return }
        enqueue(keyboard.deleteBackward())
        modifiers = keyboard.modifiers
    }

    func special(_ key: RemoteSpecialKey) {
        guard phase == .held else { return }
        enqueue(keyboard.special(key))
        modifiers = keyboard.modifiers
    }

    func toggle(_ modifier: ComputerModifier) {
        keyboard.toggle(modifier)
        modifiers = keyboard.modifiers
    }

    private func enqueue(_ events: [ComputerInputEvent]) {
        guard !events.isEmpty else { return }
        batcher.append(contentsOf: events)
        let size = remoteSize
        pointer.apply(events, width: Double(size.width), height: Double(size.height))
        if !pointerMoved, events.contains(where: {
            if case .move = $0 { return true }
            if case .moveTo = $0 { return true }
            return false
        }) {
            pointerMoved = true
        }
    }

    private func startLoops() {
        flushTask?.cancel()
        flushTask = Task { [weak self] in
            while !Task.isCancelled {
                await self?.flushIfReady()
                try? await Task.sleep(nanoseconds: 16_666_667)
            }
        }
        guard remoteSession == nil else { return }
        pollTask?.cancel()
        pollTask = Task { [weak self] in
            var failures = 0
            while !Task.isCancelled {
                guard let self else { return }
                let ok = await self.refreshPicture(silently: true)
                failures = ok ? 0 : failures + 1
                // Faster while in control; back off from a computer that
                // cannot capture (the stream still brings frames).
                if failures >= 3 { return }
                try? await Task.sleep(nanoseconds: ok ? 500_000_000 : 4_000_000_000)
            }
        }
    }

    private func stopLoops() {
        flushTask?.cancel()
        flushTask = nil
        pollTask?.cancel()
        pollTask = nil
        toastTask?.cancel()
        showsToast = false
    }

    private func flushIfReady() async {
        guard phase == .held, !inFlight, !batcher.isEmpty, let client = clientProvider() else { return }
        let batch = batcher.drain()
        inFlight = true
        defer { inFlight = false }
        if remoteSession != nil {
            guard let socket else { return }
            do {
                for message in try wire.messages(batch, width: Double(remoteSize.width), height: Double(remoteSize.height)) {
                    guard phase == .held, self.socket === socket, !Task.isCancelled else { break }
                    try await socket.send(.string(message.text))
                    if message.pauseNanoseconds > 0 { try? await Task.sleep(nanoseconds: message.pauseNanoseconds) }
                }
            } catch { socket.cancel() }
            return
        }
        do {
            try await client.computerInput(botId: botId, events: batch, controlLeaseId: leaseId)
        } catch {
            batcher.clear()
            handle(error)
        }
    }

    // MARK: Clipboard

    /// The phone's clipboard to the computer's.
    func sendClipboard() async {
        if remoteSession != nil {
            guard isHeld else { return }
            guard let text = UIPasteboard.general.string, !text.isEmpty else {
                notice = String(localized: "The clipboard has no text.")
                return
            }
            var paste = RemoteKeyboardTranslator()
            enqueue(paste.insert(text))
            return
        }
        guard let client = clientProvider() else { notice = String(localized: "This computer is offline."); return }
        let text = UIPasteboard.general.string ?? ""
        guard !text.isEmpty else { notice = String(localized: "The clipboard has no text."); return }
        do {
            try await client.setComputerClipboard(botId: botId, text: text, controlLeaseId: leaseId)
            notice = String(localized: "Clipboard sent to the computer.")
        } catch {
            handle(error)
        }
    }

    /// The computer's clipboard to the phone's.
    func copyComputerClipboard() async {
        guard remoteSession == nil else { return }
        guard let client = clientProvider() else { notice = String(localized: "This computer is offline."); return }
        do {
            let text = try await client.computerClipboard(botId: botId, controlLeaseId: leaseId)
            UIPasteboard.general.string = text
            notice = text.isEmpty ? String(localized: "The computer's clipboard is empty.") : String(localized: "Copied the computer's clipboard.")
        } catch {
            handle(error)
        }
    }

    // MARK: Picture

    /// A direct capture. Silent failures leave the stream's frames in charge.
    @discardableResult
    func refreshPicture(silently: Bool) async -> Bool {
        if remoteSession != nil {
            if visible { disconnectRemote(); connectRemote() }
            return false
        }
        guard let client = clientProvider() else { return false }
        if !silently { refreshing = true }
        defer { if !silently { refreshing = false } }
        do {
            let shot = try await client.computerScreenshot(botId: botId)
            if let data = shot.data, let decoded = await ImageDecoding.prepared(data) { setImage(decoded) }
            return true
        } catch {
            if !silently { notice = String(localized: "Could not refresh the picture: \(error.localizedDescription)") }
            return false
        }
    }

    // MARK: Errors

    private func handle(_ error: Error) {
        switch error as? ComputerError {
        case .noControl?:
            if phase == .held { stopLoops() }
            phase = .idle
            prompt = .takeControl
        case .controlHeldElsewhere?:
            if phase == .held { stopLoops() }
            phase = .idle
            prompt = .heldElsewhere
        case .noComputer?:
            if phase == .held { stopLoops() }
            phase = .idle
            noComputer = true
            notice = ComputerError.noComputer.errorDescription.map(AppStrings.localized)
        case let .offline(detail)?:
            notice = detail
        case let other?:
            notice = other.errorDescription.map(AppStrings.localized)
        case nil:
            notice = error.localizedDescription
        }
    }

    deinit {
        flushTask?.cancel()
        pollTask?.cancel()
        toastTask?.cancel()
    }
}

private extension ComputerController {
    func resetRemote() {
        stopLoops()
        batcher.clear()
        keyboard = RemoteKeyboardTranslator()
        modifiers = []
        pointer = RemotePointerEstimate()
        pointerMoved = false
        phase = .idle
        ready = false
        monitors = []
        selectedMonitor = "all"
        image = nil
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
    }

    func disconnectRemote() {
        stream?.cancel()
        stream = nil
        lifecycle.stopped()
        resetRemote()
    }

    func giveUp(refused: Bool = false) {
        if refused { lifecycle.stopped() }
        else if lifecycle.gaveUp(), visible { connectRemote(resuming: true); return }
        notice = String(localized: "That is no longer there.")
    }

    /// Always as an observer: the grant is off until the person takes control.
    /// `resuming`: the server first says whether the session still exists or
    /// was replaced; a socket opened on an old one would only be refused.
    func connectRemote(resuming: Bool = false) {
        guard let client = clientProvider(), var row = remoteSession else {
            _ = lifecycle.gaveUp()
            notice = String(localized: "This computer is offline.")
            return
        }
        notice = nil
        lifecycle.started()
        stream = Task {
            var lost: Date?
            if resuming {
                notice = String(localized: "This computer is offline. Reconnecting…")
                let next = try? await client.recoverControl(botId: botId, sessionId: row.id)
                guard !Task.isCancelled else { return }
                guard let next else { giveUp(); return }
                row = next
                remoteSession = next
            }
            while !Task.isCancelled {
                do {
                    let connection = try client.controlSocket(botId: botId, sessionId: row.id)
                    socket = connection
                    connection.resume()
                    let timeout = Task {
                        try await Task.sleep(nanoseconds: 12_000_000_000)
                        if !ready { connection.cancel() }
                    }
                    let heartbeat = RemoteHeartbeat()
                    let watching = Task { await heartbeat.watch(connection) }
                    defer { timeout.cancel(); watching.cancel() }
                    try await connection.send(.string(#"{"t":"hello","caps":["typed","screens"]}"#))
                    try await connection.send(.string(#"{"t":"grant","on":false}"#))
                    while !Task.isCancelled {
                        let message = try await connection.receive()
                        heartbeat.heard()
                        guard socket === connection else { return }
                        switch message {
                        case let .data(bytes):
                            guard let frame = RemoteWire.picture(bytes),
                                  let decoded = await ImageDecoding.prepared(frame),
                                  socket === connection else { continue }
                            setImage(decoded)
                            if !ready {
                                timeout.cancel()
                                ready = true
                                lifecycle.pictured()
                                lost = nil
                                notice = nil
                            }
                        case let .string(text):
                            guard let json = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
                                  let kind = json["t"] as? String else { continue }
                            if kind == "meta" { updateMonitors(json) }
                            if kind == "closed", json["reason"] as? String == "helper_exit" { throw URLError(.networkConnectionLost) }
                            if ["closed", "revoked", "refused", "error"].contains(kind) {
                                resetRemote()
                                lifecycle.stopped()
                                notice = json["message"] as? String ?? String(localized: "That is no longer there.")
                                return
                            }
                        @unknown default: continue
                        }
                    }
                } catch {
                    guard !Task.isCancelled else { return }
                    let refused = socket?.closeCode == .policyViolation
                    resetRemote()
                    lifecycle.dropped()
                    if lost == nil { lost = Date() }
                    notice = String(localized: "This computer is offline. Reconnecting…")
                    guard !refused, let lost, Date().timeIntervalSince(lost) < 130,
                          let next = try? await client.recoverControl(botId: botId, sessionId: row.id) else {
                        guard !Task.isCancelled else { return }
                        giveUp(refused: refused)
                        return
                    }
                    guard !Task.isCancelled else { return }
                    row = next
                    remoteSession = next
                }
            }
        }
    }
}
