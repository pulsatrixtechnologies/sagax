// The composer: held sends, the strips above the field, the field itself,
// and sending. Split out of ChatView.swift unchanged.
import SwiftUI
import CompanionCore
import UIKit

extension ChatView {
    /// Send the draft (or a quick reply's words). While a one-to-one
    /// conversation works, the send goes as `.auto`: the bot decides whether
    /// it joins the work, runs in parallel or waits (never asked since
    /// 2026-10-18). A failed send is kept above the field with Retry (WP3).
    func submit(_ explicitText: String? = nil) {
        // This also cancels an in-flight permission prompt before it can
        // open the microphone after the message has already been sent.
        let tap: ContinuousClock.Instant? = Session.measuresChat ? .now : nil
        dictation.stop()
        let draftAtSend = draft
        let text = (explicitText ?? draftAtSend).trimmingCharacters(in: .whitespacesAndNewlines)
        let outgoingAttachments = attachments
        let chatAtSend = current
        let pastesAtSend = explicitText == nil ? power.pastes(chatAtSend.threadId) : []
        // Quoted selections (CO8) go with the typed words, not a quick reply.
        let citationsAtSend = explicitText == nil ? citations.citations(chatAtSend.threadId) : []
        let replyAtSend = session.surfaceGate.allows(.replyQuote) ? replyTo : nil
        guard !text.isEmpty || !outgoingAttachments.isEmpty || !pastesAtSend.isEmpty || !citationsAtSend.isEmpty,
              !preparingAttachments,
              !sendingMessage,
              session.attachmentUploadsReady(outgoingAttachments)
        else { return }
        // The bot cannot answer now (SendState.swift): nothing goes out, the
        // draft stays, and the state is asked again.
        // An advisory line (#2013) informs and lets the message go.
        if activeSendBlock?.blocksSend == true {
            Haptics.selection()
            sendBlockTick += 1
            return
        }
        // The advisory was about the turn before: this message is a new
        // try, so the line goes; the turn's end asks again.
        if activeSendBlock?.isAdvisory == true {
            withAnimation(.snappy(duration: 0.2)) { sendBlockState.record(nil, for: sendBlockScope) }
        }
        // The hidden composer line toggles Hibou 98 and is never sent, as on
        // the desktop (src/lib/retro98.ts).
        if outgoingAttachments.isEmpty, pastesAtSend.isEmpty, citationsAtSend.isEmpty, text.lowercased() == "/hibou98" {
            draft = ""
            Haptics.selection()
            ThemeStore.shared.toggleRetro(client: session.settingsClient)
            return
        }
        // A typed "/loop …" writes a routine for this chat, never a message
        // (useComposerSend.ts parseLoopCommand). A quick reply is never one.
        if explicitText == nil, outgoingAttachments.isEmpty, let loop = LoopCommand.parse(text) {
            runLoopCommand(loop)
            return
        }
        // A typed "/clear" in a bot's own chat is the app's New topic, never
        // a message the engine refuses (useComposerSend.ts, #4450).
        if explicitText == nil, outgoingAttachments.isEmpty, case let .bot(bot) = chatAtSend,
           let action = HarnessCommand.typedAppAction(text, commands: power.commands(botId: bot.id, threadId: bot.threadId)?.commands ?? []),
           runAppCommand(action) {
            return
        }
        // A room's typed "/goal …" runs as a bounded team goal.
        var words = text
        var goal = false
        if case let .room(room) = chatAtSend, room.dm != true, let goalText = goalTextFromComposer(text) {
            guard !goalText.isEmpty || !outgoingAttachments.isEmpty || !pastesAtSend.isEmpty || !citationsAtSend.isEmpty else { return }
            words = goalText
            goal = true
        }
        // Resolvable "#Title" runs leave as canonical links, then the
        // pastes, then the citations (their blocks are never trimmed).
        let requestText = Citations.compose(PastedText.compose(
            ThreadRefs.serialize(words, threads: session.threadRefCandidates, currentBotId: chatAtSend.id),
            pastes: pastesAtSend
        ), citations: citationsAtSend)
        let busyMode: BusySendMode? = BusySendChoice.routesAuto(for: chatAtSend) && session.surfaceGate.allows(.busySendChoice) ? .auto : nil
        let latency = session.beginChatLatency(tap, chat: chatAtSend)
        sendingMessage = true
        attachmentError = nil
        power.commandMenuForced = false
        // A page open over this bot's conversation: the message is about it
        // (`dataContext.page`, shared/data-context.ts withPageContext).
        let pageAtSend = PageViewRules.pageContext(
            text: words, page: openPage, title: openPage?.title ?? "", version: openPage?.version,
            botId: chatAtSend.isBot ? chatAtSend.id : nil
        )
        let options = SendOptions(replyToId: replyAtSend?.id, busyMode: busyMode, goal: goal, page: pageAtSend, typed: explicitText == nil)
        Task {
            let sent = await session.send(
                text: requestText,
                attachments: outgoingAttachments,
                to: chatAtSend,
                options: options, latency: latency
            )
            sendingMessage = false
            guard sent else {
                latency?.cancel()
                let failure = session.actionError ?? String(localized: "Couldn't send this message. Try again.")
                session.actionError = nil
                // Kept with Retry; the words also stay in the field, so
                // either sends them (the same send id: never twice).
                power.remember(FailedSend(
                    text: text, requestText: requestText, attachments: outgoingAttachments,
                    replyToId: replyAtSend?.id, busyMode: busyMode, goal: goal, typed: explicitText == nil,
                    threadId: chatAtSend.threadId, error: failure
                ))
                return
            }
            // A send that went through settles an earlier failure of the
            // same words.
            for failed in power.failedSends(chatAtSend.threadId) where failed.requestText == requestText {
                power.forget(failed)
            }
            power.clearPastes(pastesAtSend.map(\.id), threadId: chatAtSend.threadId)
            citations.clear(citationsAtSend.map(\.id), threadId: chatAtSend.threadId)
            // The quote was sent: it leaves with the words, unless another
            // one was picked while the send was in flight.
            if threadId != chatAtSend.threadId {
                if let replyAtSend, threadDrafts[chatAtSend.threadId]?.replyTo?.id == replyAtSend.id {
                    threadDrafts[chatAtSend.threadId]?.replyTo = nil
                }
                if threadDrafts[chatAtSend.threadId]?.text == draftAtSend { threadDrafts[chatAtSend.threadId]?.text = "" }
                if threadDrafts[chatAtSend.threadId]?.attachments.map(\.id) == outgoingAttachments.map(\.id) {
                    threadDrafts[chatAtSend.threadId]?.attachments = []
                }
                return
            }
            // Compare with what was actually in the field at tap time, not
            // the sent text, so the send clears without erasing a newer edit.
            if draft == draftAtSend {
                draft = ""
            }
            if let replyAtSend, replyTo?.id == replyAtSend.id {
                replyTo = nil
            }
            if attachments.map(\.id) == outgoingAttachments.map(\.id) {
                attachments = []
            }
            SoundEffects.playSent()
            Haptics.impact(.medium)
        }
    }

    // MARK: - Composer

    /// Pull a held send back into the composer to tweak or extend it. The
    /// computer drops it from the queue first; only a confirmed removal hands
    /// the words back, so a send that already joined the turn is never resent.
    func editQueued(_ send: QueuedSend) {
        let targetThread = threadId
        let chat = current
        Task {
            guard await session.cancelQueued(send, threadId: targetThread, in: chat) else { return }
            if threadId == targetThread {
                power.pasteCheckSuppressed = true
                draft = send.editDraft(keeping: draft)
                composerFocused = true
            } else {
                // The person switched tasks while the cancel was in flight.
                var snapshot = threadDrafts[targetThread] ?? ComposerSnapshot()
                snapshot.text = send.editDraft(keeping: snapshot.text)
                threadDrafts[targetThread] = snapshot
            }
        }
    }

    /// One glass capsule, as in the reference app (2026-11-01): the + at its leading
    /// end, the field, then dictation and the white voice / send capsule.
    var composer: some View {
        VStack(spacing: 6) {
            composerAccessories

            HStack(alignment: .bottom, spacing: 0) {
                // "+" inside the capsule. Attachments, threads, slash
                // commands and the rest live in the sheet it opens.
                composerButtons(beforeField: true)

                // The field: "Message {name}", the mic (dictation) and the white
                // capsule (voice mode, or send once there is something to send).
                HStack(alignment: .bottom, spacing: 0) {
                    if voiceNote.isActive {
                        VoiceNoteRecordingStrip(
                            recorder: voiceNote,
                            tint: Theme.danger,
                            cancel: { voiceNote.cancel() },
                            send: { sendVoiceNote() }
                        )
                    } else {
                    // A vertical TextField still truncates its prompt to one
                    // line. Let the empty field take the full prompt height
                    // at accessibility sizes, including the bot's role.
                    let wrapPrompt = Theme.isGrok && typeSize.isAccessibilitySize
                    let prompt = composerPrompt
                    ZStack(alignment: .topLeading) {
                        if wrapPrompt && draft.isEmpty {
                            Text(prompt)
                                .foregroundStyle(Theme.composerPlaceholder)
                                .fixedSize(horizontal: false, vertical: true)
                                .contentShape(Rectangle())
                                .onTapGesture { composerFocused = true }
                                .accessibilityHidden(true)
                        }
                        TextField(
                            wrapPrompt ? prompt : "",
                            text: draftBinding,
                            prompt: wrapPrompt ? Text("") : Text(prompt).foregroundColor(Theme.composerPlaceholder),
                            axis: .vertical
                        )
                        .lineLimit(1...5)
                        .focused($composerFocused)
                        .accessibilityIdentifier("message-input")
                    }
                        .font(Theme.isDuet ? Theme.font(16.5) : Theme.font(Theme.Font.bodySize * ChatTextScale.of(typeSize, most: 1.8)))
                        .foregroundStyle(Theme.textPrimary)
                        .padding(.leading, ComposerFieldInset.leading(
                            base: Theme.isDuet ? 0 : Theme.isGrok ? 8 : 4,
                            buttonsBeforeField: barItems(beforeField: true).count
                        ))
                        .padding(.trailing, Theme.isGrok ? 6 : 0)
                        .padding(.top, Theme.isDuet ? 14.5 : Theme.isGrok ? 15.5 : 12.35)
                        .padding(.bottom, Theme.isDuet ? 15 : Theme.isGrok ? 16.5 : 13.65)
                        // an engine at its limit or out of credit: nothing to type (SendState.swift)
                        .disabled(activeSendBlock?.locksComposer == true)
                        // Partial transcripts rebuild from a frozen base;
                        // prevent competing edits without dimming the text.
                        .allowsHitTesting(
                            !dictation.isListening && !dictation.isStarting && !dictation.isProcessing
                                && !preparingAttachments && !sendingMessage
                        )
                        // Not in an animated transaction: a keystroke must
                        // not animate every layout change it causes. The
                        // strips it shows or hides animate themselves.
                        .onValueChangePair(of: draft) { old, new in
                            draftChanged(from: old, to: new)
                            // the thread hears when its Stop comes and goes
                            let typed = !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                            if Theme.isDuet, duetTyped != typed { duetTyped = typed }
                        }
                        // The software keyboard's Return inserts a newline,
                        // like Messages; only the send button sends. A
                        // hardware Return still sends, Shift-Return breaks
                        // the line. onKeyPress never sees the software
                        // keyboard, so this cannot turn its Return into a send.
                        .onHardwareReturn { submit() }
                    }

                    composerButtons(beforeField: false)

                    // Duet draws its own round for a call and lets a person
                    // hide the microphone; the reference layout has it among
                    // the bar's movable buttons
                    if !Theme.isGrok, !showsDuetCall, !Theme.isDuet || sidebarPrefs.uiLayout.shows("dictation") { composerMic }

                    if !voiceNote.isActive && (canSend || (call.isOnCall(current) || trailingVoice || stopWithoutVoice) && !showsDuetCall) {
                        composerVoiceSendButton
                    }
                }
            }
            .frame(minHeight: composerRow)
            // 22 pt corners: a capsule at one line that keeps its
            // corners as the draft grows, the way Messages does.
            .modifier(ComposerGlass())
            .duetProbe("composer", kind: .float)
            .modifier(DuetFoldMove(reading: follow.reading, on: showsDuetPlaces) { jumpToEnd += 1 })
            .modifier(DuetCallBeside(call: call, on: showsDuetCall))
            .modifier(DuetTuck(away: duetTyping && !composerFocused))
        }
        // One margin on both sides, inside the safe area (the container
        // already keeps a landscape bar clear of the sensor housing, so
        // nothing is added for it here). The scrolling strips above bleed
        // back out to the edges (`composerStripBleed`).
        .padding(.horizontal, composerSide)
        .padding(.top, Self.composerTopPadding)
        .padding(.bottom, composerBottomSpace)
        .overlay(alignment: .bottom) { duetPlaces }
        .frame(maxWidth: CompanionLayout.composerMaxWidth)
        .frame(maxWidth: .infinity)
        // the "/" menu reads the engine's commands once it opens
        .task(id: commandLoadKey) { await loadCommands() }
        // Steer needs to know whether the running engine takes words live
        .task(id: heldSends.isEmpty) {
            if !heldSends.isEmpty { await power.load(botIds: [], threadId: nil, groupId: nil, session: session) }
        }
        .task(id: composerModelTaskKey) { await loadComposerModelLabel() }
        .background { composerEscape }
        .themedSheet(isPresented: $customizingComposer) { composerLayoutEditor }
    }

    private func barItems(beforeField: Bool) -> [String] {
        sidebarPrefs.uiLayout.composerItems(beforeField: beforeField, in: UILayout.composerZone)
    }

    private var trailingVoice: Bool {
        barItems(beforeField: false).last == "voice"
    }

    private var composerVoiceSendButton: some View {
        ComposerVoiceSendButton(
            canSend: canSend,
            busy: preparingAttachments || sendingMessage,
            onCall: call.isOnCall(current),
            blocked: activeSendBlock?.blocksSend == true,
            stop: duetStop,
            botColor: Theme.isGrok && current.isBot ? current.color : nil,
            send: { submit() },
            voice: startVoiceMode
        )
        .padding(.leading, Theme.isDuet ? 3.5 : 0)
        .padding(.trailing, Theme.isDuet ? 3.5 : Theme.isGrok ? GrokLook.inset : 9.3)
        .padding(.bottom, Theme.isDuet ? 3.5 : Theme.isGrok ? GrokLook.inset : (Theme.Metric.glassLarge - Theme.Chat.voiceCapsule.height) / 2)
    }

    /// The message row's height at one line.
    private var composerRow: CGFloat { Theme.isDuet ? DuetBarMetrics.field : Theme.isGrok ? GrokLook.field : Theme.Metric.glassLarge }

    /// Tap: dictation. Hold: a voice note that a release sends (slide left to
    /// cancel). Kept in place while recording so the press that started it can
    /// end it.
    @ViewBuilder
    private var composerMic: some View {
        if !(voiceNote.isActive && voiceNote.mode == .toggle) {
            let recording = voiceNote.isActive
            Group {
                if Theme.isDuet {
                    Image(systemName: "mic").font(.system(size: 19)).foregroundStyle(dictation.isListening || recording ? Theme.danger : Theme.composerMic)
                } else {
                    MicGlyph()
                        .fill(dictation.isListening || recording ? Theme.danger : Theme.composerMic)
                        .frame(width: MicGlyph.size.width, height: MicGlyph.size.height)
                }
            }
                .scaleEffect(recording ? 1.25 : 1)
                .modifier(GrokRound(on: Theme.isGrok))
                .frame(width: Theme.isDuet ? 44 : Theme.isGrok ? GrokLook.round : 32, height: composerRow)
                .contentShape(Rectangle())
                .pulseCompat(isActive: dictation.isListening || recording)
                .gesture(micPress, including: micDisabled ? .subviews : .all)
                .opacity(micDisabled ? 0.45 : 1)
                .padding(.trailing, Theme.isDuet ? 0 : Theme.isGrok ? GrokLook.gap : 6.3)
                .accessibilityElement()
                .accessibilityAddTraits(.isButton)
                .accessibilityLabel(dictation.isListening ? "Stop dictation" : dictation.appleReason != nil ? "Start dictation (Apple on this iPhone, no xAI key)" : "Start dictation")
                .accessibilityHint(Text("Touch and hold to record a voice note."))
                .accessibilityAction { if !micDisabled { tapMic() } }
                .accessibilityAction(named: Text("Record a voice note")) {
                    if !micDisabled { startVoiceNote(mode: .toggle) }
                }
                .accessibilityIdentifier("composer-mic")
        }
    }

    /// Duet's round is the Stop while the bot works and nothing is typed;
    /// nil whenever that round is not on screen, and the working line has it.
    var duetStop: (() -> Void)? {
        guard Theme.isDuet, canStopComposerTurn,
              DuetRules.stopsInBar(typed: canSend, onCall: call.isOnCall(current), recording: voiceNote.isActive, tucked: duetTyping && !composerFocused)
        else { return nil }
        return { stopComposerTurn() }
    }

    /// The person hid the voice button (Customize): the Stop still takes its
    /// place for the length of a turn.
    private var stopWithoutVoice: Bool {
        duetStop != nil && !(barItems(beforeField: true) + barItems(beforeField: false)).contains("voice")
    }

    private func composerButtons(beforeField: Bool) -> some View {
        ForEach(barItems(beforeField: beforeField), id: \.self) { id in
            switch id {
            case "plus":
                composerPlusButton
                    .padding(.leading, Theme.isDuet ? 4 : Theme.isGrok ? GrokLook.inset : 6)
            case "model":
                // centred in Duet's taller row
                composerModelButton.frame(height: composerRow)
            case "dictation":
                // the reference layout alone: a button like the others
                composerMic.padding(.leading, beforeField ? GrokLook.inset : 0)
            case "voice":
                if !canSend, !call.isOnCall(current), !voiceNote.isActive, !trailingVoice {
                    composerVoiceSendButton
                }
            default: EmptyView()
            }
        }
    }

    var canStopComposerTurn: Bool {
        guard current.busy, session.account?.canWrite(in: threadId) != false else { return false }
        return current.isBot || session.surfaceGate.allows(.roomInterrupt)
    }

    func stopComposerTurn() {
        guard canStopComposerTurn else { return }
        let target = current
        let thread = threadId
        Task {
            switch target {
            case let .bot(bot): await session.interrupt(bot: bot)
            case let .room(room): await session.interrupt(room: room, threadId: thread)
            }
        }
    }

    @ViewBuilder
    var composerEscape: some View {
        if canStopComposerTurn, composerFocused, draft.isEmpty, desktopChat?.panelOpen != true,
           !dictation.isListening, !voiceNote.isActive {
            DesktopEscapeKey(action: stopComposerTurn)
        }
    }

    var customizeComposerButton: some View {
        Button("Customize", systemImage: "slider.horizontal.3") { customizingComposer = true }
    }

    var composerLayoutEditor: some View {
        NavigationStack {
            UILayoutEditor(zones: desktopChat == nil || Theme.isGrok ? UILayout.Zone.conversation : [.composerBar]) { customizingComposer = false }
        }
    }

    /// What the + sheet's Model row reads, refreshed when the selection
    /// changes (D-20261202-012: the phone has no chip, the row holds it).
    var composerModelTaskKey: String {
        guard case let .bot(bot) = current else { return "" }
        let live = session.state.bot(bot.id)?.projected(forThread: threadId) ?? bot
        let selection = live.currentTaskModelSelection
        return [live.id, selection.instanceId, selection.model, selection.mode ?? "", selection.effort ?? "", selection.auto == true ? "1" : "0"].joined(separator: "|")
    }

    /// The + sheet's Model row says what the desktop's chip says
    /// (`foldedModelRowLabel`, #5422): the mode and its effort, or the model
    /// picked by hand. One rule with the iPad chip
    /// (`Session.composerModelLabel`). nil: the person cannot change the model.
    func loadComposerModelLabel() async {
        guard case let .bot(bot) = current else { composerModelLabel = nil; return }
        let live = session.state.bot(bot.id)?.projected(forThread: threadId) ?? bot
        let label = await session.composerModelLabel(for: live) { await session.refreshInstancesCache() ?? [] }
        guard !Task.isCancelled else { return }
        composerModelLabel = label
    }

    /// The + at the capsule's leading end: a plain glyph that opens the
    /// system's menu. Duet's opens the layout's own card (`duetPlusSheet`).
    var composerPlusButton: some View {
        Group {
            if Theme.isDuet {
                duetPlusButton
            } else if Theme.isGrok {
                grokPlusButton
            } else {
                Menu {
                    plusActionList
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 18, weight: .medium))
                        .foregroundStyle(Theme.textPrimary)
                        .frame(width: 32, height: 32)
                        .frame(width: 36, height: Theme.Metric.glassLarge)
                        .contentShape(Rectangle())
                }
                // top to bottom as listed: the attachments first, as before
                .menuOrder(.fixed)
            }
        }
        .buttonStyle(.plain)
        .disabled(preparingAttachments || sendingMessage)
        .simultaneousGesture(TapGesture().onEnded {
            dictation.stop()
            refreshPasteAvailability()
            Task { await loadPromptPins() }
        })
        .task(id: threadId) {
            refreshPasteAvailability()
            await loadPromptPins()
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
            refreshPasteAvailability()
        }
        .onReceive(NotificationCenter.default.publisher(for: UIPasteboard.changedNotification)) { _ in
            refreshPasteAvailability()
        }
        .accessibilityLabel(showingPlus ? "Close" : "More")
        .accessibilityIdentifier("composer-plus")
    }

    // MARK: - Voice note

    var micDisabled: Bool {
        (preparingAttachments || sendingMessage) && !voiceNote.isActive
    }

    func tapMic() {
        composerFocused = false
        // xAI's ears whenever a key serves (the session asks the server,
        // a minute's cache), else Apple on this iPhone with the reason shown
        let chat = current
        dictation.toggle(capturing: draft) { await session.dictationEars(for: chat) }
    }

    func startVoiceNote(mode: VoiceNoteRecorder.Mode) {
        guard !voiceNote.isActive, !preparingAttachments, !sendingMessage else { return }
        guard attachments.count < AttachmentPolicy.maximumItems else {
            attachmentError = String(localized: "Send up to \(AttachmentPolicy.maximumItems) items at a time.")
            return
        }
        dictation.stop()
        composerFocused = false
        voiceNote.start(mode: mode)
    }

    /// The mic's press, read by VoiceNoteHold: a short tap is dictation, a
    /// hold records, the release sends and a slide left cancels.
    var micPress: some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                if micPressStart == nil {
                    micPressStart = Date()
                    guard !voiceNote.isActive, !dictation.isListening, !dictation.isStarting else { return }
                    micHoldTask = Task { @MainActor in
                        try? await Task.sleep(nanoseconds: UInt64(VoiceNoteHold.holdThreshold * 1_000_000_000))
                        guard !Task.isCancelled, micPressStart != nil else { return }
                        startVoiceNote(mode: .hold)
                    }
                }
                if voiceNote.mode == .hold, voiceNote.phase == .recording {
                    let armed = VoiceNoteHold.cancels(translationX: value.translation.width)
                    if armed != voiceNote.cancelArmed {
                        voiceNote.cancelArmed = armed
                        Haptics.selection()
                    }
                }
            }
            .onEnded { value in
                let held = micPressStart.map { Date().timeIntervalSince($0) } ?? 0
                micPressStart = nil
                micHoldTask?.cancel()
                micHoldTask = nil
                let holding = voiceNote.mode == .hold && (voiceNote.phase == .recording || voiceNote.phase == .starting)
                switch VoiceNoteHold.outcome(heldFor: held, translationX: value.translation.width, recording: holding) {
                case .tap:
                    if !voiceNote.isActive { tapMic() }
                case .cancel:
                    voiceNote.cancel()
                case .send:
                    if holding { sendVoiceNote() }
                }
            }
    }

    /// Stop the recording and send it: the WAV as an attached file through
    /// the ordinary upload, its words (when this bot has speech to text) as
    /// the message's text, then the ordinary send, as on the desktop (#601).
    func sendVoiceNote() {
        guard voiceNote.phase == .recording else {
            voiceNote.cancel()
            return
        }
        guard let clip = voiceNote.finish() else { return }
        let chatAtSend = current
        let note = PendingMessageAttachment(
            id: UUID(), data: clip.wav, name: clip.name, mime: VoiceNoteRecording.mime, kind: .file
        )
        do {
            try AttachmentPolicy.validate(attachments + [note], sharedHost: session.surfaceGate.organization)
        } catch {
            attachmentError = error.localizedDescription
            return
        }
        voiceNote.markSending(true)
        preparingAttachments = true
        Task {
            var heard: String?
            if case let .bot(bot) = chatAtSend {
                heard = await session.transcribeVoiceNote(
                    pcm: clip.pcm, sampleRate: clip.sampleRate, botId: bot.id, threadId: chatAtSend.threadId
                )
            }
            preparingAttachments = false
            voiceNote.markSending(false)
            // The person moved to another conversation meanwhile: the note
            // waits in that conversation's draft instead of going anywhere.
            guard threadId == chatAtSend.threadId else {
                threadDrafts[chatAtSend.threadId, default: ComposerSnapshot()].attachments.append(note)
                return
            }
            attachments.append(note)
            if let heard, !heard.isEmpty { draft = Dictation.draft(base: draft, transcript: heard) }
            let notesToSend = attachments
            session.keepAttachmentDraft(notesToSend, threadId: chatAtSend.threadId)
            guard await session.finishAttachmentUploads(notesToSend), threadId == chatAtSend.threadId,
                  attachments.map(\.id) == notesToSend.map(\.id) else { return }
            submit()
        }
    }

    var composerPrompt: String {
        if sendingMessage { return String(localized: "Sending…") }
        if dictation.isListening { return String(localized: "Listening…") }
        if dictation.isProcessing { return String(localized: "Transcribing with xAI…") }
        if Theme.isDuet { return String(localized: "Message") }
        if typeSize.isAccessibilitySize { return String(localized: "Message") }
        // The header already shows the role. Leave the narrow field for the name.
        if Theme.isGrok { return String(localized: "Ask \(current.name)") }
        return String(localized: "Message \(current.name)")
    }
}

/// Duet's call: the microphone and the way out stand beside the message bar.
private struct DuetCallBeside: ViewModifier {
    let call: CallController
    let on: Bool

    func body(content: Content) -> some View {
        HStack(alignment: .bottom, spacing: on ? 8 : 0) {
            content
            if on { DuetCallControls(call: call).transition(.scale(scale: 0.3, anchor: .trailing).combined(with: .opacity)) }
        }
        .animation(.spring(response: 0.45, dampingFraction: 0.84), value: on)
    }
}

/// The message bar's own glass, in the look worn.
private struct ComposerGlass: ViewModifier {
    @Environment(\.themePalette) private var themePalette

    func body(content: Content) -> some View {
        if themePalette.id.isDuet {
            content.duetGlass(RoundedRectangle(cornerRadius: DuetBarMetrics.field / 2, style: .continuous))
        } else {
            content
                .themeGlass(RoundedRectangle(cornerRadius: 22, style: .continuous), interactive: false)
                .chatGlassRim(RoundedRectangle(cornerRadius: 22, style: .continuous))
        }
    }
}
