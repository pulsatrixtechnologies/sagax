// The call's microphone and speaker: one AVAudioEngine with Apple's voice
// processing on (the same echo canceller FaceTime and phone calls use), so
// the microphone stays open while the bot speaks and the bot does not hear
// itself. The desktop asks Chromium for the same thing (getUserMedia with
// echoCancellation, noiseSuppression, autoGainControl).
//
// Capture is converted to the call's 32 ms frames of 16 kHz mono and handed
// to the main actor; the bot's voice is scheduled on a player node through
// the same engine (the echo canceller's reference), and earcons on a second
// node so cutting the bot never cuts a tone. A tap on the output measures
// what is audible for the echo guard and the waveform. The voice's volume
// moves in short ramps (`rampVoice`), never in one jump that clicks.
import AVFoundation
import CompanionCore

final class CallAudioIO: @unchecked Sendable {
    enum Failure: Error { case noInput, converter }

    /// Replaced whole after a media services reset (`rebuild`): Apple's
    /// guidance is new engine and nodes, not the old ones restarted.
    private(set) var engine = AVAudioEngine()
    private(set) var voice = AVAudioPlayerNode()
    private(set) var tones = AVAudioPlayerNode()
    /// The format every voice buffer is converted to before it is scheduled.
    let playFormat = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1)!

    private let lock = NSLock()
    private var _outputLevel: Float = 0
    private var _micLevel: Float = 0
    private var _micOpen = true
    private var pending: [Float] = []
    private var captureConverter: AVAudioConverter?
    private let frameFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: CallAudio.sampleRate, channels: 1, interleaved: false)!
    private(set) var capturing = false
    private var offlineClock: Timer?
    private let rampQueue = DispatchQueue(label: "call.voice.ramp", qos: .userInteractive)
    private var rampTimer: DispatchSourceTimer?
    @MainActor private var pendingVoiceStop: DispatchWorkItem?
    /// Bumped by every ramp: a step of an older one never writes after it.
    private var rampGeneration = 0

    /// Manual rendering, in real time: 20 ms of output every 20 ms, measured
    /// like the hardware output's tap.
    private func renderOffline() {
        let frames = AVAudioFrameCount(playFormat.sampleRate * 0.02)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: frames) else { return }
        offlineClock = Timer.scheduledTimer(withTimeInterval: 0.02, repeats: true) { [weak self] _ in
            guard let self, self.running else { return }
            guard (try? self.engine.renderOffline(frames, to: buffer)) == .success,
                  let data = buffer.floatChannelData?[0] else { return }
            var sum: Float = 0
            let count = Int(buffer.frameLength)
            for i in 0..<count { sum += data[i] * data[i] }
            let level = count > 0 ? (sum / Float(count)).squareRoot() : 0
            self.updateLevels(bot: level)
        }
    }
    private(set) var running = false

    /// 32 ms frames of 16 kHz audio, on the main actor.
    var onFrame: (@MainActor ([Float]) -> Void)?

    /// Enqueue only transitions, in tap order. Never publish a stream of
    /// audio buffers to the chat, or call into SwiftUI under the audio lock.
    var onSound: (@MainActor (Bool) -> Void)?
    private var audible = false

    private func updateLevels(mic: Float? = nil, bot: Float? = nil, open: Bool? = nil) {
        lock.withLock {
            if let open { _micOpen = open }
            if let mic { _micLevel = mic }
            if !_micOpen { _micLevel = 0 }
            if let bot { _outputLevel = bot }
            let next = CallMotion.audible(mic: _micLevel, bot: _outputLevel)
            guard next != audible else { return }
            audible = next
            DispatchQueue.main.async { [weak self] in self?.onSound?(next) }
        }
    }

    var outputLevel: Float { lock.withLock { _outputLevel } }
    var micLevel: Float { lock.withLock { _micLevel } }
    var micOpen: Bool {
        get { lock.withLock { _micOpen } }
        set {
            updateLevels(open: newValue)
            if capturing { engine.inputNode.isVoiceProcessingInputMuted = !newValue }
        }
    }

    /// The call's audio session: play and record, voice chat (Apple's echo
    /// cancellation and gain), speaker unless a headset or AirPods are on,
    /// Bluetooth headsets with their microphone.
    static func configureSession() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetoothHFP, .defaultToSpeaker])
        try? session.setPreferredIOBufferDuration(0.02)
    }

    private static func usable(_ format: AVAudioFormat) -> Bool { format.channelCount > 0 && format.sampleRate > 0 }

    /// Start the engine. `capture` false (an injected recording in tests):
    /// the speaker only. `offline` (tests): the engine renders on its own
    /// clock (manual rendering) instead of through the audio hardware, so a
    /// test never waits on the audio server; the voice node, its schedule,
    /// its completions and its clock work exactly as on a call.
    @MainActor func start(capture: Bool, offline: Bool = false) throws {
        guard !running else { return }
        if offline {
            try engine.enableManualRenderingMode(.offline, format: playFormat, maximumFrameCount: 4_096)
        }
        engine.attach(voice)
        engine.attach(tones)
        engine.connect(voice, to: engine.mainMixerNode, format: playFormat)
        engine.connect(tones, to: engine.mainMixerNode, format: playFormat)
        if capture {
            let input = engine.inputNode
            // Voice processing joins the input to the output, and AVFAudio raises an Objective-C exception, which
            // `try` cannot catch, when either has no hardware format: no microphone, or one the system took.
            guard AVAudioSession.sharedInstance().isInputAvailable,
                  Self.usable(input.inputFormat(forBus: 0)),
                  Self.usable(engine.outputNode.outputFormat(forBus: 0)) else { throw Failure.noInput }
            try? input.setVoiceProcessingEnabled(true)
            let format = input.outputFormat(forBus: 0)
            guard Self.usable(format) else { throw Failure.noInput }
            guard let converter = AVAudioConverter(from: format, to: frameFormat) else { throw Failure.converter }
            captureConverter = converter
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
                self?.captured(buffer)
            }
            capturing = true
        }
        let mixer = engine.mainMixerNode
        if offline {
            engine.prepare()
            try engine.start()
            voice.play()
            tones.play()
            running = true
            renderOffline()
            return
        }
        mixer.installTap(onBus: 0, bufferSize: 1024, format: mixer.outputFormat(forBus: 0)) { [weak self] buffer, _ in
            guard let self, let data = buffer.floatChannelData?[0] else { return }
            var sum: Float = 0
            let count = Int(buffer.frameLength)
            for i in 0..<count { sum += data[i] * data[i] }
            let level = count > 0 ? (sum / Float(count)).squareRoot() : 0
            self.updateLevels(bot: level)
        }
        engine.prepare()
        try engine.start()
        voice.play()
        tones.play()
        running = true
    }

    @MainActor func stop() {
        guard running else { return }
        running = false
        defer { updateLevels(mic: 0, bot: 0) }
        offlineClock?.invalidate()
        offlineClock = nil
        stopVoice()
        tones.stop()
        if engine.isInManualRenderingMode {
            engine.stop()
            return
        }
        engine.mainMixerNode.removeTap(onBus: 0)
        if capturing {
            engine.inputNode.removeTap(onBus: 0)
            capturing = false
        }
        engine.stop()
    }

    /// Restart after a route or configuration change (AirPods in or out).
    /// After the media services were reset: a new engine and new nodes (the
    /// old ones are invalid), started again like at the call's start.
    @MainActor func rebuild(capture: Bool) throws {
        guard !engine.isInManualRenderingMode else { return }
        stop()
        engine = AVAudioEngine()
        voice = AVAudioPlayerNode()
        tones = AVAudioPlayerNode()
        captureConverter = nil
        lock.withLock { pending = [] }
        try start(capture: capture)
    }

    @MainActor func restart() {
        guard running, !engine.isInManualRenderingMode else { return }
        let capture = capturing
        stop()
        engine.reset()
        try? start(capture: capture)
    }

    // MARK: - Capture

    private func captured(_ buffer: AVAudioPCMBuffer) {
        guard let converter = captureConverter else { return }
        let ratio = CallAudio.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio + 64)
        guard let out = AVAudioPCMBuffer(pcmFormat: frameFormat, frameCapacity: capacity) else { return }
        var fed = false
        var error: NSError?
        converter.convert(to: out, error: &error) { _, status in
            if fed {
                status.pointee = .noDataNow
                return nil
            }
            fed = true
            status.pointee = .haveData
            return buffer
        }
        guard error == nil, let data = out.floatChannelData?[0] else { return }
        feed(Array(UnsafeBufferPointer(start: data, count: Int(out.frameLength))))
    }

    /// Samples at 16 kHz in, 512-sample frames out (also the injection path).
    func feed(_ samples: [Float]) {
        var frames: [[Float]] = []
        lock.withLock {
            pending += samples
            while pending.count >= CallAudio.frameSamples {
                frames.append(Array(pending.prefix(CallAudio.frameSamples)))
                pending.removeFirst(CallAudio.frameSamples)
            }
        }
        guard !frames.isEmpty, micOpen else { return }
        let level = CallAudio.rms(frames[frames.count - 1])
        updateLevels(mic: level)
        let deliver = onFrame
        // FIFO: frames reach the turn detector in the order they were heard
        DispatchQueue.main.async {
            for frame in frames { deliver?(frame) }
        }
    }

    // MARK: - Playback helpers

    /// A barge-in fades the old buffers before flushing them. The graph owns
    /// the pending stop so a route restart or teardown cancels it synchronously.
    @MainActor func fadeOutVoice(ms: Double) {
        guard running else {
            rampVoice(to: 1, ms: 0)
            return
        }
        pendingVoiceStop?.cancel()
        rampVoice(to: 0, ms: ms)
        let stop = DispatchWorkItem { [weak self] in self?.stopVoice() }
        pendingVoiceStop = stop
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(Int(ms) + 3), execute: stop)
    }

    @MainActor private func stopVoice() {
        pendingVoiceStop?.cancel()
        pendingVoiceStop = nil
        if voice.engine === engine { voice.stop() }
        rampVoice(to: 1, ms: 0)
    }

    /// The engine can stop itself before its configuration notification arrives.
    /// Only new audio starts a stopped player, on its current connected graph.
    @MainActor func voiceForSpeechBuffer() -> AVAudioPlayerNode? {
        guard running, engine.isRunning, voice.engine === engine,
              !engine.outputConnectionPoints(for: voice, outputBus: 0).isEmpty else { return nil }
        if pendingVoiceStop != nil { stopVoice() }
        if !voice.isPlaying { voice.play() }
        return voice
    }

    /// A buffer in the player's format (any rate, mono or the first channel).
    func converted(_ buffer: AVAudioPCMBuffer, using converter: inout AVAudioConverter?) -> AVAudioPCMBuffer? {
        if buffer.format == playFormat { return buffer }
        if converter == nil || converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: playFormat)
        }
        guard let converter else { return nil }
        let ratio = playFormat.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio + 256)
        guard let out = AVAudioPCMBuffer(pcmFormat: playFormat, frameCapacity: capacity) else { return nil }
        var fed = false
        var error: NSError?
        converter.convert(to: out, error: &error) { _, status in
            if fed {
                status.pointee = .noDataNow
                return nil
            }
            fed = true
            status.pointee = .haveData
            return buffer
        }
        return error == nil && out.frameLength > 0 ? out : nil
    }

    /// What a sentence's converter still holds once its input has ended: a
    /// resampler keeps the last few samples until it is told the stream is
    /// over (`.endOfStream`), so without this every sentence lost its tail.
    func drain(_ converter: AVAudioConverter?) -> AVAudioPCMBuffer? {
        guard let converter,
              let out = AVAudioPCMBuffer(pcmFormat: playFormat, frameCapacity: 4_096) else { return nil }
        var error: NSError?
        converter.convert(to: out, error: &error) { _, status in
            status.pointee = .endOfStream
            return nil
        }
        return error == nil && out.frameLength > 0 ? out : nil
    }

    /// Move the voice's volume to `target` over `ms`, in 1 ms steps (0: at
    /// once). A new ramp replaces the one running.
    func rampVoice(to target: Float, ms: Double) {
        let node = voice
        let steps = Int(ms.rounded())
        let timer: DispatchSourceTimer? = steps > 0 ? DispatchSource.makeTimerSource(queue: rampQueue) : nil
        let (previous, generation) = lock.withLock { () -> (DispatchSourceTimer?, Int) in
            let old = rampTimer
            rampTimer = timer
            rampGeneration += 1
            return (old, rampGeneration)
        }
        previous?.cancel()
        let current: @Sendable () -> Bool = { [weak self] in
            guard let self else { return false }
            return self.lock.withLock { self.rampGeneration } == generation
        }
        guard let timer else {
            // on the ramp's queue, after any step of an older ramp already
            // running there, so none of them writes after this one
            rampQueue.async {
                guard current() else { return }
                node.volume = target
            }
            return
        }
        let from = node.volume
        let progress = RampProgress()
        timer.schedule(deadline: .now(), repeating: .milliseconds(1), leeway: .microseconds(250))
        timer.setEventHandler { [weak timer] in
            guard let timer else { return }
            guard current() else {
                timer.cancel()
                return
            }
            progress.step += 1
            let share = Float(min(progress.step, steps)) / Float(steps)
            node.volume = from + (target - from) * share
            if progress.step >= steps { timer.cancel() }
        }
        timer.resume()
    }

    /// A short sine tone or two (earcons), beside the bot's voice.
    func tone(_ earcon: CallEarcon, volume: Float? = nil) {
        guard running else { return }
        let volume = volume ?? earcon.volume
        let rate = playFormat.sampleRate
        var samples: [Float] = []
        for note in earcon.notes {
            let count = Int(rate * note.ms / 1000)
            for i in 0..<count {
                let t = Double(i) / rate
                let attack = min(1, Double(i) / (rate * 0.012))
                let decay = exp(-5 * Double(i) / Double(count))
                samples.append(Float(sin(2 * .pi * note.hz * t) * attack * decay) * volume)
            }
        }
        guard let buffer = AVAudioPCMBuffer(pcmFormat: playFormat, frameCapacity: AVAudioFrameCount(samples.count)),
              let data = buffer.floatChannelData?[0] else { return }
        for (i, sample) in samples.enumerated() { data[i] = sample }
        buffer.frameLength = AVAudioFrameCount(samples.count)
        if !tones.isPlaying { tones.play() }
        tones.scheduleBuffer(buffer, completionHandler: nil)
    }
}

/// A ramp's step count, owned by its timer's queue.
private final class RampProgress: @unchecked Sendable {
    var step = 0
}

extension AVAudioPCMBuffer {
    /// Mono float buffer of 16-bit little-endian PCM bytes.
    static func pcm16(_ data: Data, sampleRate: Double) -> AVAudioPCMBuffer? {
        let count = data.count / 2
        guard count > 0,
              let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count)),
              let out = buffer.floatChannelData?[0] else { return nil }
        data.withUnsafeBytes { raw in
            for i in 0..<count {
                let value = Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))
                out[i] = Float(value) / 32768
            }
        }
        buffer.frameLength = AVAudioFrameCount(count)
        return buffer
    }

    /// Mono float buffer of samples.
    static func mono(_ samples: [Float], sampleRate: Double) -> AVAudioPCMBuffer? {
        guard let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(max(1, samples.count))),
              let out = buffer.floatChannelData?[0] else { return nil }
        for (i, sample) in samples.enumerated() { out[i] = sample }
        buffer.frameLength = AVAudioFrameCount(samples.count)
        return buffer
    }

    /// Decode compressed audio (mp3, wav, m4a) bytes to one PCM buffer.
    static func decode(_ data: Data) -> AVAudioPCMBuffer? {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("call-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: url) }
        guard (try? data.write(to: url)) != nil, let file = try? AVAudioFile(forReading: url),
              let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)),
              (try? file.read(into: buffer)) != nil else { return nil }
        return buffer
    }
}
