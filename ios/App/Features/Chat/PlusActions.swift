// The composer's "+" menu and its action list: the one registry new chat
// actions are added to. WP3 adds Paste, the real "/" menu, Compact and a
// room's Interrupt. The menu is the system's (M-20261222-108).
import SwiftUI
import CompanionCore
import UIKit

extension ChatView {
    // MARK: - The + menu

    /// What the composer's + opens: the system's menu, growing from the
    /// button, with the things you can do here, grouped; each line's second
    /// sentence is its VoiceOver hint. Interrupt, the one destructive line,
    /// comes last.
    @ViewBuilder
    var plusActionList: some View {
        let actions = plusActions
        let kept = actions.filter { !$0.destructive }
        plusRows(kept.filter { PlusMenuGroups.isAttachment($0.id) })
        plusModelRow
        plusRows(kept.filter { !PlusMenuGroups.isAttachment($0.id) })
        // "Customize" was a long press on the +, a menu of one action
        Section { customizeComposerButton }
        plusRows(actions.filter(\.destructive))
    }

    /// The reference layout's + > More: every action the card's own rows do not
    /// hold, in the same groups. `close` puts the card away first.
    @ViewBuilder
    func plusMoreList(close: @escaping () -> Void) -> some View {
        // the iPad keeps the rows its own + has: the others are in its window
        let rest = plusActions.filter {
            desktopChat == nil ? !["photos", "camera", "files"].contains($0.id) : ["voiceNote", "paste", "find"].contains($0.id)
        }.map { action in
            PlusAction(id: action.id, systemImage: action.systemImage, title: action.title, subtitle: action.subtitle,
                       destructive: action.destructive, disabled: action.disabled) { close(); action.run() }
        }
        plusRows(rest.filter { !$0.destructive })
        if desktopChat != nil, current.isBot, power.teachTask {
            Section {
                Button("Teach a task", systemImage: "record.circle") { close(); draft = "/learn "; composerFocused = true }
                    .accessibilityIdentifier("desktop-composer-teach")
            }
        }
        if case .bot = current, let label = composerModelLabel {
            Section {
                Button("Model: \(label)", systemImage: "brain") { close(); openModelSheet() }
                    .accessibilityIdentifier("plus-model")
            }
        }
        Section { Button("Customize", systemImage: "slider.horizontal.3") { close(); customizingComposer = true } }
        plusRows(rest.filter(\.destructive))
    }

    /// The model in the bar (D-20261222-089): the glyph the mode sheet gives
    /// it; a tap opens that sheet. Customize's "Model choice" hides it, and
    /// the + menu keeps its row.
    @ViewBuilder
    var composerModelButton: some View {
        if case let .bot(bot) = current, let label = composerModelLabel, !voiceNote.isActive {
            let live = session.state.bot(bot.id)?.projected(forThread: threadId) ?? bot
            Button(action: openModelSheet) {
                Image(systemName: ComposerModes.mode(of: live.currentTaskModelSelection)?.symbolName ?? "slider.horizontal.3")
                    .font(.system(size: 17, weight: .medium))
                    .foregroundStyle(Theme.composerMic)
                    .frame(width: 32, height: Theme.Metric.glassLarge)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(preparingAttachments || sendingMessage)
            .contextMenu { customizeComposerButton }
            .accessibilityLabel(Text("Model: \(label)"))
            .accessibilityIdentifier("composer-model")
        }
    }

    /// The + menu's Model row (ComposerControls.tsx `ComposerModelRow`):
    /// the desktop folds its model chip into it at phone width, and the
    /// iPhone has no chip (D-20261202-012): the brain, "Model", and under it
    /// what the chip would say; it opens the mode menu. It follows the
    /// attachments: the system's menu scrolls on a phone, and its foot, where
    /// the desktop has the row, is out of sight there.
    @ViewBuilder
    var plusModelRow: some View {
        if case .bot = current, let label = composerModelLabel {
            Section {
                Button {
                    openModelSheet()
                } label: {
                    // a menu draws the second Text as the grey line
                    Image(systemName: "brain")
                    Text("Model")
                    Text(verbatim: label)
                }
                .accessibilityLabel(Text("Model: \(label)"))
                .accessibilityIdentifier("plus-model")
            }
        }
    }

    func openModelSheet() {
        dictation.stop()
        composerFocused = false
        if let desktopChat { desktopChat.openModelPicker(.zero) } else { showingModelMenu = true }
    }

    /// Attachments, what the conversation offers, what the bot or the group
    /// offers, then sharing: one section each.
    private func plusRows(_ actions: [PlusAction]) -> some View {
        let groups = PlusMenuGroups.split(actions)
        return ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
            Section {
                ForEach(group) { action in
                    Button(role: action.destructive ? .destructive : nil) {
                        action.run()
                    } label: {
                        Label(action.title, systemImage: action.systemImage)
                    }
                    .disabled(action.disabled)
                    .accessibilityHint(Text(action.subtitle))
                    .accessibilityIdentifier("plus-\(action.id)")
                }
            }
        }
    }

    /// Paste is offered only while the pasteboard holds something. Read on
    /// opening and when the app or the pasteboard changes, never on every
    /// redraw of the chat.
    func refreshPasteAvailability() {
        canPasteNow = UIPasteboard.general.hasImages || UIPasteboard.general.hasStrings || AttachmentSource.hasFiles(.general)
    }

    func loadPromptPins() async {
        guard let client = session.settingsClient else { return }
        promptPins = (try? await client.promptPins()) ?? []
    }

    enum PlusMenuGroups {
        private static let attachments: Set<String> = ["photos", "camera", "files", "voiceNote", "paste"]
        private static let share: Set<String> = ["share", "share-json"]
        private static let owner: Set<String> = ["task", "tasks", "settings", "compact", "computer", "voice", "room-info"]

        static func isAttachment(_ id: String) -> Bool { attachments.contains(id) }

        static func split(_ actions: [PlusAction]) -> [[PlusAction]] {
            func rank(_ id: String) -> Int {
                if attachments.contains(id) { return 0 }
                if owner.contains(id) { return 2 }
                if share.contains(id) { return 3 }
                return 1
            }
            return (0...3).map { wanted in actions.filter { rank($0.id) == wanted } }.filter { !$0.isEmpty }
        }
    }

    struct PlusAction: Identifiable {
        let id: String
        let systemImage: String
        let title: LocalizedStringKey
        let subtitle: LocalizedStringKey
        var destructive = false
        var disabled = false
        let run: () -> Void
    }

    var plusActions: [PlusAction] {
        let canAddAttachment = attachments.count < AttachmentPolicy.maximumItems
            && !preparingAttachments && !sendingMessage
        var out: [PlusAction] = [
            PlusAction(
                id: "photos", systemImage: "photo.on.rectangle", title: "Photo Library",
                subtitle: "Add a photo or video to this message", disabled: !canAddAttachment
            ) { showingPhotoPicker = true },
        ]
        // Take Photo (the reference design's composer menu), where the phone has a camera
        if UIImagePickerController.isSourceTypeAvailable(.camera) {
            out.append(PlusAction(
                id: "camera", systemImage: "camera", title: "Take Photo",
                subtitle: "Take a photo with the camera", disabled: !canAddAttachment
            ) { showingCamera = true })
        }
        out += [
            PlusAction(
                id: "files", systemImage: "paperclip", title: "Choose File",
                subtitle: "Add a document, audio, or video from Files", disabled: !canAddAttachment
            ) { showingFileImporter = true },
        ]
        out.append(PlusAction(
            id: "voiceNote", systemImage: "waveform",
            title: LocalizedStringKey(String(localized: "Record a voice note")),
            subtitle: LocalizedStringKey(String(localized: "Or touch and hold the microphone")),
            disabled: !canAddAttachment || voiceNote.isActive
        ) { startVoiceNote(mode: .toggle) })
        if session.surfaceGate.allows(.pasteAttachment), canPasteNow {
            out.append(PlusAction(
                id: "paste", systemImage: "doc.on.clipboard", title: "Paste",
                subtitle: "Add the copied file, image or text", disabled: !canAddAttachment
            ) { pasteFromClipboard() })
        }
        out.append(PlusAction(
            id: "commands", systemImage: "command",
            title: LocalizedStringKey(String(localized: "Slash commands")),
            // /learn is named only while Teach a task is offered (#4209)
            subtitle: power.teachTask
                ? LocalizedStringKey(String(localized: "Engine commands, /learn, /setup and more"))
                : LocalizedStringKey(String(localized: "Engine commands, /setup and more")),
            disabled: preparingAttachments || sendingMessage
        ) {
            openCommandMenu()
        })
        let text = draft
        if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let pinned = promptPins.contains(text)
            out.append(PlusAction(id: "pin-prompt", systemImage: pinned ? "pin.slash" : "pin",
                                  title: pinned ? "Unpin" : "Pin", subtitle: "") {
                Task {
                    guard let client = session.settingsClient else { return }
                    do { promptPins = try await client.promptPins(text: text, pinned: !pinned) }
                    catch { attachmentError = String(localized: "The change could not be saved.") }
                }
            })
        }
        for (index, pin) in promptPins.enumerated() where pin != text {
            out.append(PlusAction(id: "prompt-\(index)", systemImage: "pin",
                                  title: "\(pin)", subtitle: "") {
                draft = draft.isEmpty ? pin : draft + "\n" + pin
            })
        }
        if session.surfaceGate.allows(.findInConversation) {
            out.append(PlusAction(
                id: "find", systemImage: "magnifyingglass",
                title: LocalizedStringKey(String(localized: "Find in conversation")),
                subtitle: LocalizedStringKey(String(localized: "Search this thread's messages"))
            ) { openFind() })
        }
        if case let .bot(bot) = current {
            // the phone's "+" door keeps the thread entries while threads are
            // on, wherever they are listed (the header's name menu follows
            // Threads location, #210)
            if threadPrefs.threads.allows(.newThread) {
                out.append(PlusAction(
                    id: "task", systemImage: "plus.square.on.square", title: "New thread",
                    subtitle: "Start a fresh thread with \(bot.name)"
                ) { Task {
                    if let created = await session.createTask(for: bot, title: nil) {
                        selectedThreadId = created.threadId
                    }
                } })
                out.append(PlusAction(
                    id: "tasks", systemImage: "square.stack", title: "Threads",
                    subtitle: "Switch, rename or remove one"
                ) { showingTasks = true })
            }
            out.append(PlusAction(
                id: "settings", systemImage: "gearshape", title: "Bot settings",
                subtitle: "Model, profile, voice and notifications"
            ) { openPanel(.plusSettings) })
            if session.surfaceGate.allows(.compactConversation) {
                out.append(PlusAction(
                    id: "compact", systemImage: "rectangle.compress.vertical", title: "Compact conversation",
                    subtitle: "Summarize the context to free room", disabled: current.busy || hasPendingApproval
                ) { Task {
                    if await session.compact(bot: bot) { Haptics.impact(.light) }
                } })
            }
            out.append(PlusAction(
                id: "computer", systemImage: "display", title: "Watch computer",
                subtitle: "Live view of what \(bot.name) is doing"
            ) { openPanel(.plusComputer) })
            out.append(PlusAction(
                id: "voice", systemImage: "waveform",
                title: LocalizedStringKey(String(localized: "Voice mode")),
                subtitle: LocalizedStringKey(String(localized: "Talk to \(bot.name) hands-free"))
            ) { startVoiceMode() })
        }
        if case let .room(room) = current, room.dm != true {
            // a group's thread entries follow Show threads too (TaskPicker.tsx)
            if threadPrefs.threads.allows(.roomThreads) {
                out.append(PlusAction(
                    id: "task", systemImage: "plus.square.on.square", title: "New thread",
                    subtitle: "Start a fresh conversation in \(room.name)",
                    disabled: current.busy || hasPendingApproval
                ) { Task { await session.createTask(for: room, title: nil) } })
                out.append(PlusAction(
                    id: "tasks", systemImage: "square.stack", title: "Threads",
                    subtitle: "Switch, rename or remove one"
                ) { showingTasks = true })
            }
            out.append(PlusAction(
                id: "room-info", systemImage: "info.circle",
                title: LocalizedStringKey(String(localized: "Group info")),
                subtitle: LocalizedStringKey(String(localized: "Members, instructions, memory"))
            ) { showingRoomInfo = true })
        }
        out.append(PlusAction(
            id: "share", systemImage: "doc.plaintext", title: "Share transcript",
            subtitle: "This thread as Markdown"
        ) {
            Task {
                if let url = await session.export(threadId: current.threadId, format: "markdown") {
                    shareFile = ShareFile(url: url)
                }
            }
        })
        out.append(PlusAction(
            id: "share-json", systemImage: "curlybraces", title: "Share as JSON",
            subtitle: "Structured transcript data"
        ) {
            Task {
                if let url = await session.export(threadId: current.threadId, format: "json") {
                    shareFile = ShareFile(url: url)
                }
            }
        })
        if current.busy, case let .bot(bot) = current {
            out.append(PlusAction(
                id: "stop", systemImage: "stop.fill", title: "Interrupt",
                subtitle: "Stop the current turn", destructive: true
            ) { Task { await session.interrupt(bot: bot) } })
        }
        if current.busy, case let .room(room) = current, session.surfaceGate.allows(.roomInterrupt) {
            let thread = threadId
            out.append(PlusAction(
                id: "stop", systemImage: "stop.fill", title: "Interrupt",
                subtitle: "Stop the current turn", destructive: true
            ) { Task { await session.interrupt(room: room, threadId: thread) } })
        }
        return out
    }
}
