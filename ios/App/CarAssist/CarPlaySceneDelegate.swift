// Sagax on the car's screen (docs/ios-carplay.md): a CarPlay voice-based
// conversational app. The entitlements
// (`com.apple.developer.carplay-voice-based-conversation`, iOS 26.4, and
// `com.apple.developer.carplay-driving-task`) and the CarPlay scene in
// Info.plist are in `project.yml`.
//
// The root is a tab bar. Three tabs when the entitlement allows them, fewer
// when `maximumTabCount` is lower (CarPlay throws past that). The voice
// screen is presented over the stack, so the stack itself stays at two:
//   1. Bots: every bot by name and face, never a message (a list);
//   2. Recent: the bots used last, with when (a list);
//   3. To answer: the asks waiting for the person, by bot and title, each
//      opening an information screen (Approve, Deny, Talk by voice), read
//      aloud when one arrives;
//   and, over any of them, the call: CarPlay's voice screen while the bot
//   listens, thinks or speaks, with mute and hang up (iOS 26.4 buttons).
// Choosing a bot calls it: the conversation is the voice, as the category
// requires. An approval during the call is asked aloud or waits for the
// phone (DrivingSafety); nothing on this screen asks to pick up the iPhone.
//
// The voice screen is presented, never pushed (#5989). CarPlay raises
// NSInvalidArgumentException, and the app quits, for a voice control template
// passed to pushTemplate ("Unsupported object"). Presenting it also keeps the
// stack at the list or the ask (depth two), inside the limit of a driving
// task app on iOS 26.3 and earlier as well as the limit of three.
//
// Every template operation reads the car's own stack first and passes a
// completion block (CarScreen): CarPlay raises an NSGenericException, and the
// app quits, for an operation it refuses without one (a pop with only the
// root on screen, a present over a presented template), and the car's Cancel
// closes the voice screen without asking the app. Operations run one at a
// time (`run`, CarScreen.Line): the car applies one after the app asked for
// it, so a step decided before the last one landed reads a stack that lacks
// it, and a fourth template ends the app whatever the completion block. A
// push or a pop while a template is presented is the same class of refusal,
// so a modal is dismissed before either.
import CarPlay
import Combine
import CompanionCore
import os
import UIKit

private let log = Logger(subsystem: "ca.pulsatrix.sagax", category: "carplay")

@MainActor
final class CarPlaySceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate {
    typealias CallSnapshot = (id: String?, state: CallState)
    private let currentCall: @MainActor () -> CallSnapshot
    private var interface: (any CarTemplateInterface)?
    private var tabs: CPTabBarTemplate?
    private var botsList: CPListTemplate?
    private var recentList: CPListTemplate?
    private var answerList: CPListTemplate?
    private var announced: Set<String> = []
    private var announcedLoaded = false
    private var voice: CPVoiceControlTemplate?
    /// the call (its bot or channel id) the voice screen was shown for
    private var voiceFor: String?
    private var shownState: CarVoiceState?
    private var faces: [String: UIImage] = [:]
    /// bots whose face was already tried (drawn or not), never redrawn
    private var facesTried: Set<String> = []
    private var subscriptions = Set<AnyCancellable>()
    /// One template operation: it calls `finish` once, when the car answered
    /// (or at once when it asks the car for nothing).
    private typealias Operation = @MainActor (any CarTemplateInterface, @escaping @MainActor @Sendable () -> Void) -> Void
    private var line = CarScreen.Line<Operation>()
    /// a call step already waits in the line: it reads the call when it starts
    private var followWaits = false
    private var reopenFor: String?
    private var checkPendingChange: (() -> Void)?
    private var watchdog: Task<Void, Never>?

    override convenience init() {
        self.init(currentCall: { (CallController.shared.target?.id, CallController.shared.state) })
    }

    init(currentCall: @escaping @MainActor () -> CallSnapshot) {
        self.currentCall = currentCall
        super.init()
    }

    func templateApplicationScene(_ scene: CPTemplateApplicationScene, didConnect interfaceController: CPInterfaceController) {
        connect(to: interfaceController)
    }

    func connect(to car: any CarTemplateInterface) {
        // A replacement can connect before the previous head unit disconnects.
        subscriptions.removeAll()
        CarRoute.carPlayConnected = true
        installRoot(on: car)
        let session = SessionHub.session
        session.connect()
        reload(session.state)

        // a notification tapped on the phone while in the car opens the tab
        NotificationCenter.default.publisher(for: .sagaxCarOpenToAnswer)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.showToAnswer() }
            .store(in: &subscriptions)

        // the list follows the fleet, calmly (no faster than every 2 s)
        session.statePublisher
            .debounce(for: .seconds(2), scheduler: DispatchQueue.main)
            .sink { [weak self] state in self?.reload(state) }
            .store(in: &subscriptions)

        // a call, wherever it started (the car, Siri, the phone): its voice
        // screen is shown while it runs, as the category requires
        let call = CallController.shared
        call.$target.combineLatest(call.$state)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _, _ in self?.follow() }
            .store(in: &subscriptions)
        call.$unavailable.compactMap { $0?.title }
            .merge(with: call.carCallEnded)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] title in self?.alert(title) }
            .store(in: &subscriptions)
    }

    func installRoot(on car: any CarTemplateInterface) {
        resetTemplates()
        interface = car
        let bots = Self.makeList(title: String(localized: "Bots"), symbol: "person.2.fill",
                                 empty: String(localized: "No bots yet"),
                                 subtitle: String(localized: "Your bots appear here once Sagax is connected."))
        let recent = Self.makeList(title: String(localized: "Recent"), symbol: "clock.fill",
                                   empty: String(localized: "Nothing recent"),
                                   subtitle: String(localized: "The bots you talk to appear here."))
        let answer = Self.makeList(title: String(localized: "To answer"), symbol: "checkmark.bubble.fill",
                                   empty: String(localized: "Nothing to answer"),
                                   subtitle: String(localized: "A bot that needs you appears here."))
        botsList = bots
        recentList = recent
        answerList = answer
        let templates = CarScreen.tabs(maximum: CPTabBarTemplate.maximumTabCount).map { tab in
            switch tab {
            case .bots: bots
            case .recent: recent
            case .toAnswer: answer
            }
        }
        let tabs = CPTabBarTemplate(templates: templates)
        self.tabs = tabs
        run { [weak self] car, finish in
            self?.apply(.root(tabs), on: car) { _ in finish() }
        }
    }

    /// `didDisconnectInterfaceController`, not `didDisconnect`: CarPlay never
    /// called the shorter name, so a car left behind its subscriptions and a
    /// voice screen the next car's stack does not hold.
    func templateApplicationScene(_ scene: CPTemplateApplicationScene, didDisconnectInterfaceController interfaceController: CPInterfaceController) {
        disconnect(from: interfaceController)
    }

    func disconnect(from car: any CarTemplateInterface) {
        guard interface === car else { return }
        CarRoute.carPlayConnected = false
        subscriptions.removeAll()
        resetTemplates()
        announced = []
        announcedLoaded = false
        CarSpeaker.shared.stop()
        faces = [:]
        facesTried = []
    }

    private func resetTemplates() {
        line.reset()
        watchdog?.cancel()
        watchdog = nil
        checkPendingChange = nil
        followWaits = false
        reopenFor = nil
        forgetVoice()
        interface = nil
        tabs = nil
        botsList = nil
        recentList = nil
        answerList = nil
    }

    // MARK: - The list

    private static func makeList(title: String, symbol: String, empty: String, subtitle: String) -> CPListTemplate {
        let list = CPListTemplate(title: title, sections: [])
        list.tabTitle = title
        list.tabImage = UIImage(systemName: symbol) ?? UIImage()
        list.emptyViewTitleVariants = [empty]
        list.emptyViewSubtitleVariants = [subtitle]
        return list
    }

    private func reload(_ state: CompanionState) {
        guard let botsList, let recentList, let answerList else { return }
        let contacts = CarDirectory.contacts(bots: state.bots)
        let limit = min(CPListTemplate.maximumItemCount, CarDirectory.carLimit)
        let all = CarDirectory.alphabeticalBots(contacts, limit: limit)
        let recent = CarDirectory.recentBots(contacts, limit: limit)
        botsList.updateSections([CPListSection(items: all.map { botItem($0, detail: nil) }, header: String(localized: "Call a bot"), sectionIndexTitle: nil)])
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .short
        recentList.updateSections([CPListSection(items: recent.map {
            botItem($0, detail: formatter.localizedString(for: Date(timeIntervalSince1970: $0.latestActivity / 1000), relativeTo: Date()))
        }, header: String(localized: "Call a bot"), sectionIndexTitle: nil)])
        var seen: Set<String> = []
        loadFaces((all + recent).filter { seen.insert($0.id).inserted }, state: state)

        let asks = CarApprovals.items(in: state)
        answerList.updateSections([CPListSection(items: asks.map(askItem), header: String(localized: "Waiting for you"), sectionIndexTitle: nil)])
        answerList.showsTabBadge = !asks.isEmpty
        announce(asks)
    }

    private func botItem(_ contact: CarContact, detail: String?) -> CPListItem {
        let item = CPListItem(text: contact.name, detailText: detail, image: faces[contact.id] ?? UIImage(systemName: "waveform.circle.fill"))
        item.handler = { [weak self] _, done in
            self?.call(contact)
            done()
        }
        return item
    }

    // MARK: - To answer

    private func askItem(_ ask: CarApproval) -> CPListItem {
        let item = CPListItem(text: ask.botName, detailText: ask.title, image: UIImage(systemName: "questionmark.bubble.fill"))
        item.handler = { [weak self] _, done in
            self?.showAsk(ask)
            done()
        }
        return item
    }

    /// An ask the person has not heard yet, while no call is running: the
    /// tab is shown and it is said once. What already waited when the car
    /// connected is on the tab, not said.
    private func announce(_ asks: [CarApproval]) {
        guard announcedLoaded else {
            announcedLoaded = true
            announced = Set(asks.map(\.requestId))
            return
        }
        let fresh = asks.filter { !announced.contains($0.requestId) }
        announced.formUnion(asks.map(\.requestId))
        guard let first = fresh.first else { return }
        showToAnswer()
        guard CallController.shared.target == nil else { return }
        CarSpeaker.shared.say(String(localized: "\(first.botName) needs an answer: \(first.title). Open To answer."))
    }

    private func showToAnswer() {
        guard let tabs, let answerList else { return }
        guard tabs.templates.contains(where: { $0 === answerList }) else { return }
        if #available(iOS 17.0, *) { tabs.select(answerList) }
    }

    func showAsk(_ ask: CarApproval) {
        guard interface != nil else { return }
        let spoken = DrivingSafety.spokenDetail(ask.detail, driving: true)
        let info = CPInformationTemplate(
            title: ask.botName, layout: .leading,
            items: [CPInformationItem(title: ask.title, detail: spoken.isEmpty ? nil : spoken)],
            actions: [
                CPTextButton(title: String(localized: "Approve"), textStyle: .confirm) { [weak self] _ in
                    self?.answer(ask, allow: true)
                },
                CPTextButton(title: String(localized: "Deny"), textStyle: .cancel) { [weak self] _ in
                    self?.answer(ask, allow: false)
                },
                CPTextButton(title: String(localized: "Talk by voice"), textStyle: .normal) { [weak self] _ in
                    self?.talk(to: ask)
                },
            ]
        )
        // right above the list, once: an ask tapped twice opens one screen.
        // A modal (the call's voice screen) is dismissed first: a push or a
        // pop while one is presented quits the app. The voice screen stays
        // down until the bot is opened again, so the ask can be read.
        run { [weak self] interface, finish in
            guard let self, self.carStack().presented else { return finish() }
            self.apply(.dismiss(animated: false), on: interface) { _ in finish() }
        }
        run { [weak self] interface, finish in
            guard let self else { return finish() }
            switch CarScreen.askStep(self.carStack()) {
            case .push: finish()
            case .popToRootThenPush:
                // A refused dismiss leaves the modal up. Popping under it quits the app.
                guard !self.carStack().presented else { return finish() }
                self.apply(.popToRoot(animated: false), on: interface) { _ in finish() }
            }
        }
        run { [weak self] interface, finish in
            guard let self, self.carStack().depth == 1, !self.carStack().presented else { return finish() }
            self.apply(.push(info), on: interface) { _ in finish() }
        }
        if currentCall().id == nil {
            CarSpeaker.shared.say(String(localized: "\(ask.botName) asks: \(ask.title). \(spoken)"))
        }
    }

    /// Approve or Deny, once (never "always"): the answer goes the way the
    /// phone's own button sends it, a security key class still waits for the phone.
    private func answer(_ ask: CarApproval, allow: Bool) {
        CarSpeaker.shared.stop()
        popToRoot()
        Task { @MainActor in
            let session = SessionHub.session
            guard let chat = session.state.chat(forThread: ask.threadId),
                  let message = session.state.visibleTranscript(forThread: ask.threadId).first(where: { $0.card?.requestId == ask.requestId }),
                  let card = message.card, let tool = card.tool
            else { return }
            let pending = PendingApproval(message: message, card: card, requestId: ask.requestId, tool: tool)
            await session.decide(allow ? .allowOnce : .deny, on: pending, in: chat)
            reload(session.state)
        }
    }

    /// Each bot's mascot, drawn once (the notification's face).
    private func loadFaces(_ bots: [CarContact], state: CompanionState) {
        let missing = bots.filter { !facesTried.contains($0.id) }.compactMap { state.bot($0.id) }
        guard !missing.isEmpty else { return }
        for bot in missing {
            facesTried.insert(bot.id)
            if let data = MascotAvatarRenderer.render(PushSenderLook(bot: bot)), let image = UIImage(data: data, scale: MascotAvatarRenderer.scale) {
                faces[bot.id] = image
            }
        }
        reload(state)
    }

    func call(_ contact: CarContact) {
        if currentCall().id == contact.id {
            // A follow may already be waiting. It consumes this tap when it
            // reads the stack, after the previous template change landed.
            reopenFor = contact.id
            follow()
            return
        }
        Task { await CarCalls.call(contactId: contact.id) }
    }

    /// Talk by voice from an ask. The ask leaves first. A call that is
    /// already this bot does not change state: starting it again returns at
    /// once and publishes nothing, so the voice screen is queued after the
    /// list is back, the same way a tap on that bot queues it.
    func talk(to ask: CarApproval) {
        reopenFor = ask.botId
        popToRoot()
        if currentCall().id == ask.botId {
            follow()
            return
        }
        Task { await CarCalls.call(contactId: ask.botId) }
    }

    // MARK: - The car's stack

    /// What the car's stack holds now: CarPlay's own, read each time.
    private func carStack() -> CarScreen.Stack {
        guard let interface else { return CarScreen.Stack(depth: 1) }
        let templates = interface.templates
        let presented = interface.presentedTemplate
        // Presented, never a member of the stack: a pushed voice screen is the
        // quit this scene no longer asks for.
        let shown = voice.map { presented === $0 } ?? false
        return CarScreen.Stack(depth: templates.count, voiceShown: shown, presented: presented != nil)
    }

    /// Back to the list, when something is above it (CarPlay refuses a pop
    /// with only the root on screen).
    private func popToRoot() {
        run { [weak self] interface, finish in
            guard let self, self.carStack().presented else { return finish() }
            self.apply(.dismiss(animated: false), on: interface) { _ in finish() }
        }
        run { [weak self] interface, finish in
            guard let self, CarScreen.canPopToRoot(self.carStack()), !self.carStack().presented else { return finish() }
            self.apply(.popToRoot(animated: true), on: interface) { _ in finish() }
        }
    }

    // MARK: - One operation at a time

    /// Adds a template operation: it starts when the one before it finished,
    /// so the stack it reads is the car's.
    private func run(_ operation: @escaping Operation) {
        guard interface != nil else { return }
        if let start = line.add(operation) { begin(start) }
    }

    private func begin(_ start: CarScreen.Line<Operation>.Started) {
        guard let interface else {
            line.reset()
            return
        }
        let id = start.id
        let finish: @MainActor @Sendable () -> Void = { [weak self] in self?.finished(id) }
        start.work(interface, finish)
    }

    /// CarPlay's completion is authoritative. If it is lost, poll for the
    /// specific requested change. Elapsed time alone never advances the line.
    private func apply(_ change: CarTemplateChange, on car: any CarTemplateInterface,
                       then complete: @escaping @MainActor @Sendable (Bool) -> Void) {
        guard let id = line.running else { return }
        var answered = false
        let resolve: @MainActor @Sendable (Bool) -> Void = { [weak self] success in
            guard let self, self.line.running == id, !answered else { return }
            answered = true
            self.watchdog?.cancel()
            self.watchdog = nil
            self.checkPendingChange = nil
            complete(success)
        }
        checkPendingChange = { [weak car] in
            if let car, change.isApplied(to: car) { resolve(true) }
        }
        watchdog = Task { [weak self] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(CarScreen.operationTimeout)) } catch { return }
                guard let self else { return }
                self.reconcilePendingChange()
            }
        }
        let operation = change.name
        car.apply(change) { success, error in
            if !success {
                log.error("CarPlay refused to \(operation, privacy: .public): \(error?.localizedDescription ?? "no reason", privacy: .public)")
            }
            Task { @MainActor in resolve(success) }
        }
    }

    func reconcilePendingChange() {
        checkPendingChange?()
    }

    private func finished(_ id: Int) {
        guard let next = line.finish(id) else { return }
        begin(next)
    }

    private func forgetVoice() {
        voice = nil
        voiceFor = nil
        shownState = nil
    }

    // MARK: - The call

    /// The call's screen follows the call. The step waits its turn in the
    /// line and reads the call and the car's stack when it starts: several
    /// changes of the call while it waits are one step.
    func follow() {
        guard interface != nil, !followWaits else { return }
        followWaits = true
        run { [weak self] interface, finish in
            guard let self else { return finish() }
            self.followWaits = false
            self.followNow(interface, finish)
        }
    }

    private func followNow(_ interface: any CarTemplateInterface, _ finish: @escaping @MainActor @Sendable () -> Void) {
        let call = currentCall()
        let carState = call.id == nil ? nil : CarVoiceState(call.state)
        let stack = carStack()
        // A tap on the bot, or Talk by voice, asks for the screen again. It is
        // consumed only once the previous screen is gone: a follow that runs
        // while that screen is still up must not drop the tap.
        if let reopen = reopenFor {
            if reopen == call.id, !stack.voiceShown {
                forgetVoice()
                reopenFor = nil
            } else if let id = call.id, reopen != id {
                reopenFor = nil
            }
        }
        let held = voice != nil && (carState == nil || voiceFor == call.id)
        switch CarScreen.callStep(calling: carState != nil, held: held, stack: stack) {
        case .none:
            finish()
        case .forget:
            forgetVoice()
            finish()
        case .close:
            apply(.dismiss(animated: true), on: interface) { [weak self] closed in
                if closed { self?.forgetVoice() }
                finish()
            }
        case let .show(dismissPresentedFirst):
            let presentVoice: @MainActor @Sendable (Bool) -> Void = { [weak self] ready in
                guard let self, ready, let id = call.id else { return finish() }
                let latest = self.currentCall()
                guard latest.id == id, CarVoiceState(latest.state) != nil, !self.carStack().presented else { return finish() }
                let template = CPVoiceControlTemplate(voiceControlStates: CarVoiceState.allCases.map(self.voiceState))
                self.voice = template
                self.voiceFor = id
                self.shownState = nil
                self.apply(.present(template), on: interface) { [weak self] shown in
                    if shown {
                        self?.follow()
                    } else if self?.voice === template {
                        self?.forgetVoice()
                    }
                    finish()
                }
            }
            if dismissPresentedFirst {
                apply(.dismiss(animated: false), on: interface, then: presentVoice)
            } else {
                presentVoice(true)
            }
        case .update:
            voiceFor = call.id
            if let carState, shownState != carState {
                shownState = carState
                voice?.activateVoiceControlState(withIdentifier: carState.rawValue)
            }
            finish()
        }
    }

    private func voiceState(_ state: CarVoiceState) -> CPVoiceControlState {
        let (title, symbol): (String, String) = switch state {
        case .connecting: (String(localized: "Calling…"), "phone.arrow.up.right")
        case .listening: (String(localized: "Listening"), "waveform")
        case .thinking: (String(localized: "Thinking…"), "ellipsis")
        case .speaking: (String(localized: "Speaking"), "speaker.wave.2.fill")
        case .paused: (String(localized: "Microphone off"), "mic.slash.fill")
        }
        let image = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 72, weight: .regular))
        let voiceState = CPVoiceControlState(identifier: state.rawValue, titleVariants: [title], image: image, repeats: state != .paused)
        if #available(iOS 26.4, *) {
            voiceState.actionButtons = [muteButton(paused: state == .paused), hangUpButton()]
        }
        return voiceState
    }

    private func muteButton(paused: Bool) -> CPButton {
        let symbol = paused ? "mic.fill" : "mic.slash.fill"
        return CPButton(image: UIImage(systemName: symbol) ?? UIImage()) { _ in
            let call = CallController.shared
            call.setMuted(!call.state.muted)
        }
    }

    private func hangUpButton() -> CPButton {
        CPButton(image: UIImage(systemName: "phone.down.fill") ?? UIImage()) { _ in
            CallController.shared.end()
        }
    }

    /// A call that could not start: its title only. The details are for
    /// the phone, later; nothing here asks to pick it up.
    func alert(_ title: String) {
        guard interface != nil else { return }
        let alert = CPAlertTemplate(titleVariants: [title], actions: [
            CPAlertAction(title: String(localized: "OK"), style: .cancel) { [weak self] _ in
                self?.dismissAlert()
            },
        ])
        run { [weak self] interface, finish in
            guard let self else { return finish() }
            switch CarScreen.alertStep(self.carStack()) {
            case .present: finish()
            case .replace: self.apply(.dismiss(animated: false), on: interface) { _ in finish() }
            }
        }
        run { [weak self] interface, finish in
            guard let self, !self.carStack().presented else { return finish() }
            self.apply(.present(alert), on: interface) { _ in finish() }
        }
    }

    private func dismissAlert() {
        run { [weak self] interface, finish in
            guard let self, self.carStack().presented else { return finish() }
            self.apply(.dismiss(animated: true), on: interface) { _ in finish() }
        }
    }
}
