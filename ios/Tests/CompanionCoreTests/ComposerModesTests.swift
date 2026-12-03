import XCTest
@testable import CompanionCore

/// #5091: the composer's modes on the phone and the iPad (the desktop's #5088),
/// and the Heavy run's row (#5089, #5090).
final class ComposerModesTests: XCTestCase {
    func testTheModeOfASelection() {
        XCTAssertNil(ComposerModes.mode(of: ModelSelection(instanceId: "claude", model: "opus")))
        XCTAssertEqual(ComposerModes.mode(of: ModelSelection(instanceId: "claude", model: "opus", auto: true)), .auto)
        XCTAssertEqual(ComposerModes.mode(of: ModelSelection(instanceId: "claude", model: "opus", auto: true, mode: "heavy")), .heavy)
        // D-20261126-005: Build is no mode; a selection still set on it reads as Auto.
        // A mode without Auto is a pinned model.
        XCTAssertEqual(ComposerModes.mode(of: ModelSelection(instanceId: "claude", model: "opus", auto: true, mode: "build")), .auto)
        XCTAssertNil(ComposerMode(rawValue: "build"))
        XCTAssertEqual(ComposerMode.forced, [.fast, .expert, .heavy])
        XCTAssertNil(ComposerModes.mode(of: ModelSelection(instanceId: "claude", model: "opus", mode: "fast")))
    }

    /// #5609: the chat bar chip label (mode + effort), nil for a pinned Custom model.
    func testComposerChipLabelNamesTheModeAndEffort() {
        XCTAssertNil(ComposerModes.chipLabel(of: ModelSelection(instanceId: "claude", model: "opus")))
        XCTAssertEqual(ComposerModes.chipLabel(of: ModelSelection(instanceId: "claude", model: "opus", auto: true)), "Auto")
        XCTAssertEqual(
            ComposerModes.chipLabel(of: ModelSelection(instanceId: "claude", model: "opus", effort: "high", auto: true)),
            "Auto · High"
        )
        XCTAssertEqual(
            ComposerModes.chipLabel(of: ModelSelection(instanceId: "claude", model: "opus", effort: "high", auto: true, mode: "expert")),
            "Expert · High"
        )
        XCTAssertEqual(
            ComposerModes.chipLabel(of: ModelSelection(instanceId: "claude", model: "opus", auto: true, mode: "fast")),
            "Fast"
        )
        XCTAssertEqual(
            ComposerModes.chipLabel(of: ModelSelection(instanceId: "claude", model: "opus", auto: true, mode: "heavy")),
            "Heavy"
        )
        // Build is gone: a stored Build reads as Auto on the chip too.
        XCTAssertEqual(
            ComposerModes.chipLabel(of: ModelSelection(instanceId: "claude", model: "opus", auto: true, mode: "build")),
            "Auto"
        )
        XCTAssertFalse(ComposerMode.allCases.contains(where: { $0.rawValue == "build" }))
    }

    /// One rule names the model choice on the iPad chip, the iPhone + sheet's
    /// Model row and the Custom row: a model picked by hand reads as the
    /// Custom row reads it, its engine's default included.
    func testTheChipAndTheModelRowNameAModelPickedByHandAsTheCustomRowDoes() {
        let instance = engine("cloud", family: "claudeAgent", email: nil, models: [("sonnet", "Sonnet Five"), ("preview", "Preview model"), ("bare", " ")])
        let pinned = ModelSelection(instanceId: "cloud", model: "preview")
        XCTAssertEqual(ComposerModes.composerLabel(of: pinned, instances: [instance]), "Preview model")
        XCTAssertEqual(ComposerModes.composerLabel(of: pinned, instances: []), "preview", "the id until the catalog answers")
        XCTAssertEqual(ComposerModes.composerLabel(of: ModelSelection(instanceId: "cloud", model: "bare"), instances: [instance]), "bare", "a blank name falls back to the id")
        // a blank id is the engine's default model: the chip and the row stay, named after it
        let engineDefault = ModelSelection(instanceId: "cloud", model: "  ")
        XCTAssertEqual(ComposerModes.composerLabel(of: engineDefault, instances: [instance]), "Sonnet Five")
        XCTAssertEqual(
            ComposerModes.composerLabel(of: engineDefault, instances: [instance]),
            ComposerModes.customLabel(of: engineDefault, rows: [], instances: [instance]),
            "the same words as the Custom row"
        )
        // nil only when nothing can be named: no id, and no engine to ask
        XCTAssertNil(ComposerModes.composerLabel(of: engineDefault, instances: []))
        XCTAssertNil(ComposerModes.customLabel(of: engineDefault, rows: [], instances: []), "never an empty label")
        // under a mode, the mode's own words; the catalog is not read
        XCTAssertEqual(ComposerModes.composerLabel(of: ModelSelection(instanceId: "cloud", model: "sonnet", auto: true), instances: []), "Auto")
        XCTAssertEqual(
            ComposerModes.composerLabel(of: ModelSelection(instanceId: "cloud", model: "sonnet", effort: "high", auto: true, mode: "expert"), instances: [instance]),
            "Expert · High"
        )
    }

    /// The Custom row names the model picked by hand as the chip does, on
    /// the iPhone sheet and the iPad menu alike (M-20261130-015).
    func testTheCustomRowNamesTheModelLikeTheChip() {
        let instance = engine("cloud", family: "claudeAgent", email: nil, models: [("sonnet", "Sonnet Five")])
        let pinned = ModelSelection(instanceId: "cloud", model: "sonnet")
        XCTAssertEqual(ComposerModes.customLabel(of: pinned, rows: [], instances: [instance]), "Sonnet Five", "the catalog's name, not the id")
        let row = ModelMenuRow(key: "cloud.sonnet", kind: .model, instanceId: "cloud", modelId: "sonnet", label: "Sonnet (menu)", current: true)
        XCTAssertEqual(ComposerModes.customLabel(of: pinned, rows: [row], instances: [instance]), "Sonnet (menu)", "the menu's current row first")
        XCTAssertEqual(ComposerModes.customLabel(of: pinned, rows: [], instances: []), "sonnet", "the id until the catalog answers")
        let engineDefault = ModelSelection(instanceId: "cloud", model: "")
        XCTAssertEqual(ComposerModes.customLabel(of: engineDefault, rows: [], instances: [instance]), "Sonnet Five", "a blank model is the engine's default")
        XCTAssertNil(ComposerModes.customLabel(of: ModelSelection(instanceId: "cloud", model: "sonnet", auto: true), rows: [], instances: [instance]))
    }

    func testAModeKeepsTheBotsEngineAndAutoKeepsItsOptimize() {
        let pinned = ModelSelection(instanceId: "claude", model: "opus", effort: "high", variant: "thinking")
        let expert = ComposerModes.selection(pinned, for: .expert)
        XCTAssertEqual(expert.instanceId, "claude")
        XCTAssertEqual(expert.model, "opus")
        XCTAssertEqual(expert.auto, true)
        XCTAssertEqual(expert.mode, "expert")
        XCTAssertNil(expert.variant)
        let auto = ComposerModes.selection(expert, for: .auto)
        XCTAssertNil(auto.mode)
        XCTAssertEqual(auto.autoOptimize, .balance)
    }

    func testTheSelectionKeepsTheModeOnTheWayBack() throws {
        let decoded = try JSONDecoder().decode(ModelSelection.self, from: Data(#"{"instanceId":"claude","model":"opus","auto":true,"mode":"heavy"}"#.utf8))
        XCTAssertEqual(decoded.mode, "heavy")
        let again = try JSONDecoder().decode(ModelSelection.self, from: JSONEncoder().encode(decoded))
        XCTAssertEqual(again.mode, "heavy")
    }

    /// D-20261126-005: a bot or a conversation an older server still keeps on
    /// Build decodes without an error, reads as Auto, and the next choice the
    /// person makes writes a mode the server knows.
    func testASelectionStillOnBuildFallsBackOnAuto() throws {
        let stored = try JSONDecoder().decode(ModelSelection.self, from: Data(#"{"instanceId":"claude","model":"opus","auto":true,"mode":"build"}"#.utf8))
        XCTAssertEqual(ComposerModes.mode(of: stored), .auto)
        let auto = ComposerModes.selection(stored, for: .auto)
        XCTAssertNil(auto.mode)
        XCTAssertEqual(auto.auto, true)
        XCTAssertEqual(ComposerModes.selection(stored, for: .expert).mode, "expert")
    }

    func testAvailableModesAndImposedReasoning() throws {
        let preview = try JSONDecoder().decode(ComposerModes.Preview.self, from: Data(#"{"modes":{"expert":{"effort":"high","pick":{"instanceId":"one","model":"m"}},"build":{"pick":null}}}"#.utf8))
        XCTAssertEqual(ComposerModes.offered(nil), [.auto, .fast, .expert, .heavy])
        XCTAssertEqual(ComposerModes.offered(preview), [.auto, .expert])
        // D-20261126-005: Build is never offered, even by a server that still answers it
        let older = try JSONDecoder().decode(ComposerModes.Preview.self, from: Data(#"{"modes":{"fast":{"pick":{"instanceId":"one","model":"m"}},"build":{"pick":{"instanceId":"one","model":"code"}}}}"#.utf8))
        XCTAssertEqual(ComposerModes.offered(older), [.auto, .fast])
        var selection = ModelSelection(instanceId: "one", model: "m", auto: true, mode: "expert")
        let imposed = ComposerModes.reasoning(selection: selection, instances: [], preview: preview)
        XCTAssertTrue(imposed.shown)
        XCTAssertTrue(imposed.disabled)
        XCTAssertEqual(imposed.value, "high")
        XCTAssertTrue(imposed.choices.isEmpty)
        selection.mode = "fast"
        XCTAssertFalse(ComposerModes.reasoning(selection: selection, instances: [], preview: preview).shown)
    }

    func testAutoUsesTheLevelsOfItsResolvedModelAndSoDoesASelectionStillOnBuild() {
        var instance = engine("coder", family: "coding", email: nil, models: [("code", "Code")])
        instance.capabilities = InstanceCapabilities(effortLevels: ["low", "high"])
        instance.models.options[0].defaultEffort = "high"
        let pick = ComposerModes.Preview.Pick(instanceId: "coder", model: "code")
        let preview = ComposerModes.Preview(modes: ["build": .init(pick: pick)], pick: pick)
        var selection = ModelSelection(instanceId: "fallback", model: "old", effort: "invalid", auto: true)
        let automatic = ComposerModes.reasoning(selection: selection, instances: [instance], preview: preview)
        XCTAssertTrue(automatic.shown)
        XCTAssertFalse(automatic.disabled)
        XCTAssertNil(automatic.value)
        XCTAssertEqual(automatic.choices, [nil, "low", "high", UltracodeEffort.id])
        // D-20261126-005: still on Build is Auto: Auto's pick, Auto's row
        selection.mode = "build"
        let build = ComposerModes.reasoning(selection: selection, instances: [instance], preview: preview)
        XCTAssertEqual(build, automatic)
        selection.effort = "low"
        XCTAssertEqual(ComposerModes.reasoning(selection: selection, instances: [instance], preview: preview).value, "low")
    }

    /// D-20261126-017, one rule for the iPhone sheet and the iPad menu
    /// (M-20261130-015): under Auto the Effort row shows no value until a
    /// level is picked; any pick holds, the checked one picked again hands
    /// the choice back to Auto.
    func testTheEffortRowsValueAndPickFollowTheOneRuleOnEveryMenu() {
        var instance = engine("coder", family: "coding", email: nil, models: [("code", "Code")])
        instance.capabilities = InstanceCapabilities(effortLevels: ["low", "high"])
        instance.models.options[0].defaultEffort = "high"
        let pick = ComposerModes.Preview.Pick(instanceId: "coder", model: "code")
        let preview = ComposerModes.Preview(modes: [:], pick: pick)
        let auto = ModelSelection(instanceId: "coder", model: "code", auto: true)
        let untouched = ComposerModes.reasoning(selection: auto, instances: [instance], preview: preview)
        XCTAssertNil(untouched.trailing(automatic: true), "Auto, nothing picked: no value")
        // the recommended level, picked under Auto, is sent and holds
        XCTAssertEqual(untouched.picking("high", in: auto).effort, "high")
        XCTAssertEqual(untouched.picking("low", in: auto).effort, "low")

        var chosen = auto
        chosen.effort = "low"
        let held = ComposerModes.reasoning(selection: chosen, instances: [instance], preview: preview)
        XCTAssertEqual(held.trailing(automatic: true), "Low")
        // the checked level again: back to Auto
        XCTAssertNil(held.picking("low", in: chosen).effort)
        XCTAssertEqual(held.picking("high", in: chosen).effort, "high")

        // a model picked by hand: its default shows, picking it again keeps it
        let pinned = ModelSelection(instanceId: "coder", model: "code")
        let manual = ComposerModes.reasoning(selection: pinned, instances: [instance], preview: nil)
        XCTAssertEqual(manual.trailing(automatic: false), "High")
        XCTAssertEqual(manual.picking("high", in: pinned).effort, "high")
    }

    func testLocalServersAndFollowRespectModelAvailability() {
        var local = engine("local", family: "local", email: nil, models: [("one", "One"), ("two", "Two")])
        local.models.options[0].local = true
        local.models.options[0].server = "Studio"
        local.models.options[1].local = true
        let work = engine("claude-work", family: "claudeAgent", email: nil, models: [("opus", "Opus")])
        let all = manual([work, local], selection: ModelSelection(instanceId: "claude-work", model: "opus"), favorites: ["claude-work/opus"])
        let list = ComposerModes.usable(all, thisComputer: "This computer", excluded: [.init(instanceId: "claude-work", model: "opus", reason: "refused")])
        XCTAssertTrue(list.top.isEmpty)
        XCTAssertTrue(list.favorites.isEmpty)
        XCTAssertEqual(list.providers.map(\.label), ["Local"])
        let accounts = list.providers[0].accounts
        XCTAssertEqual(accounts.map(\.label), ["Studio", "This computer"])
        XCTAssertNil(accounts[0].rows[0].detail)
    }

    func testVariantsChangeTheVariantAndPreserveTheAccount() {
        var instance = engine("code", family: "code", email: nil, models: [("m", "Code")])
        instance.capabilities = InstanceCapabilities(modelVariants: true)
        instance.models.options[0].variants = [.init(id: "deep", label: "Deep")]
        var selection = ModelSelection(instanceId: "code", model: "m")
        selection.accountPinned = true
        let row = ComposerModes.reasoning(selection: selection, instances: [instance], preview: nil)
        XCTAssertTrue(row.shown)
        XCTAssertEqual(row.choices, [nil, "deep"])
        let pick = row.choosing("deep", in: selection)
        XCTAssertEqual(pick.variant, "deep")
        XCTAssertEqual(pick.accountPinned, true)
        XCTAssertNil(pick.effort)
    }

    func testTheSameOrganizationCatalogUsesEachPersonsCredentials() {
        let instances = [engine("work", family: "grokAgent", email: nil, authenticated: false, models: [("one", "One"), ("two", "Two")])]
        func access(_ turns: String) -> [MyEngine] {
            [.init(instanceId: "work", driver: "grokAgent", displayName: "Grok", installed: true, subscription: .init(supported: true, signedIn: turns == "subscription"), myKey: false, orgKey: false, myTurns: turns)]
        }
        let signedIn = ComposerModes.organizationInstances(instances, mine: access("subscription"), models: ["work": ["two"]], allowed: [], ownOutside: true)
        XCTAssertEqual(signedIn.first?.models.options.map(\.id), ["two"])
        XCTAssertTrue(ComposerModes.organizationInstances(instances, mine: access("none"), models: [:], allowed: nil, ownOutside: true).isEmpty)
        XCTAssertTrue(ComposerModes.organizationInstances(instances, mine: access("subscription"), models: [:], allowed: [], ownOutside: false).isEmpty)
    }

    func testRunnableCascadeAndBackNavigation() {
        let instances = [
            engine("work", family: "claudeAgent", email: "work@example.test", models: [("opus", "Opus")]),
            engine("home", family: "claudeAgent", email: "home@example.test", models: [("opus", "Opus")]),
            engine("old", family: "claudeAgent", email: nil, authenticated: false, models: [("opus", "Opus")]),
            engine("grok", family: "grok", email: nil, models: [("g", "G")]),
            engine("gone", family: "offline", email: nil, state: "missing", models: [("g", "G")])
        ]
        let all = manual(instances, selection: ModelSelection(instanceId: "work", model: "opus"))
        let list = ComposerModes.usable(all, thisComputer: "This computer")
        let limited = ComposerModes.usable(all, thisComputer: "This computer", excluded: [.init(instanceId: "work", model: nil, reason: "limit")])
        XCTAssertEqual(limited.providers[0].accounts.map(\.id), ["home"])
        XCTAssertEqual(list.providers.map(\.id), ["Claude", "Grok"])
        XCTAssertEqual(list.providers[0].accounts.map(\.id), ["work", "home"])
        XCTAssertTrue(list.providers[0].current)
        XCTAssertFalse(list.providers[0].accounts[0].rows[0].pinAccount)
        XCTAssertTrue(list.providers[0].accounts[1].rows[0].pinAccount)
        let alternative = ModelPickerRules.selectionForPick(ModelSelection(instanceId: "work", model: "opus"), instance: instances[1], model: "opus", pinAccount: true)
        XCTAssertEqual(alternative.accountPinned, true)
        XCTAssertEqual(alternative.instanceId, "home")
        XCTAssertEqual(ComposerModes.open(list.providers[0]), .accounts("Claude"))
        XCTAssertEqual(ComposerModes.open(list.providers[1]), .models("Grok", "grok"))
        XCTAssertEqual(ComposerModes.back(.models("Grok", "grok"), providers: list.providers), .providers)
        XCTAssertEqual(ComposerModes.back(.models("Claude", "home"), providers: list.providers), .accounts("Claude"))
        XCTAssertEqual(ComposerModes.back(.accounts("Claude"), providers: list.providers), .providers)
        XCTAssertEqual(ComposerModes.settle(.accounts("Grok"), providers: list.providers), .models("Grok", "grok"))
        XCTAssertEqual(ComposerModes.settle(.models("Claude", "old"), providers: list.providers), .accounts("Claude"))
        XCTAssertEqual(ComposerModes.settle(.accounts("gone"), providers: list.providers), .providers)
        XCTAssertEqual(ComposerModes.back(.reasoning, providers: list.providers), .root)
    }

    private func engine(_ id: String, family: String, email: String?, state: String = "available", authenticated: Bool = true, models: [(String, String)]) -> Instance {
        Instance(
            instanceId: id, driverKind: family, displayName: family == "claudeAgent" ? "Claude Code" : family.capitalized,
            snapshot: ProviderSnapshot(state: state, authenticated: authenticated, account: email.map { ProviderSnapshotAccount(email: $0) }),
            models: ModelCatalog(default: models.first?.0 ?? "", options: models.map { ModelOption(id: $0.0, label: $0.1) })
        )
    }

    private let labels = ModelMenuLabels(
        auto: "Auto", autoHint: "best model per task", useBotModel: { "Use \($0)'s model" },
        local: "Local", defaultTag: "Default", loadedTag: "Loaded"
    )

    private func manual(_ instances: [Instance], selection: ModelSelection, favorites: [String] = [], organization: Bool = false) -> ComposerModes.ManualList {
        let family = { (instance: Instance) in instance.driverKind == "claudeAgent" ? "Claude" : (instance.displayName ?? instance.instanceId) }
        let sections = ModelMenu.sections(
            instances: instances, selection: selection, botModel: ModelSelection(instanceId: "claude-work", model: "opus"),
            botName: "Ara", follows: false, organization: organization, allowedEngines: nil, labels: labels, engineLabel: family
        )
        return ComposerModes.manual(
            sections, favorites: favorites, instances: instances, allowedEngines: nil, organization: organization,
            selectedId: selection.instanceId, labels: labels, engineLabel: family
        )
    }

    // D-20261119-083: every model by provider, then by account with its state, the favorites first
    func testManualListsEachProvidersAccountsWithTheirState() {
        let instances = [
            engine("claude-work", family: "claudeAgent", email: "ada.admin@acme.test", models: [("mythos", "Mythos"), ("opus", "Opus")]),
            engine("grok", family: "grok", email: nil, models: [("grok-4", "Grok 4")]),
            engine("claude-home", family: "claudeAgent", email: "ada@example.com", models: [("opus", "Opus"), ("fable", "Fable")]),
            engine("claude-old", family: "claudeAgent", email: "old@example.com", authenticated: false, models: [("opus", "Opus")]),
            engine("qwen", family: "qwen", email: nil, state: "missing", models: [("coder", "Coder")]),
        ]
        let list = manual(instances, selection: ModelSelection(instanceId: "claude-work", model: "opus"), favorites: ["grok/grok-4", "claude-work/mythos"])
        // Auto is a mode: the list opens on the bot's model, then the favorites as they were starred
        XCTAssertEqual(list.top.map(\.kind), [.follow])
        XCTAssertEqual(list.favorites.map(\.key), ["grok/grok-4", "claude-work/mythos"])
        XCTAssertEqual(list.favorites.last?.account, "ada.admin@acme.test", "a favorite keeps its account")
        XCTAssertEqual(list.providers.map(\.label), ["Claude", "Grok", "Qwen"])
        let claude = list.providers[0]
        XCTAssertTrue(claude.current)
        XCTAssertEqual(claude.accounts.map(\.label), ["ada.admin@acme.test", "ada@example.com", "old@example.com"])
        XCTAssertEqual(claude.accounts.map(\.state), [nil, nil, .signedOut])
        XCTAssertEqual(claude.accounts[0].rows.map(\.modelId), ["mythos", "opus"])
        // the heading names the account: the rows do not say it again, nor the badge
        XCTAssertNil(claude.accounts[0].rows[0].account)
        XCTAssertNil(claude.accounts[0].rows[0].badge)
        XCTAssertTrue(claude.accounts[2].rows.isEmpty, "a signed-out account keeps its heading and its state")
        // a provider's only account that runs needs no heading; one that does not run says so
        XCTAssertNil(list.providers[1].accounts[0].label)
        XCTAssertEqual(list.providers[2].accounts.map(\.state), [.notResponding])
        XCTAssertEqual(list.providers[2].accounts[0].label, "Qwen")
    }

    func testAnOrganizationSignsItsEnginesInItself() {
        let instances = [engine("claude-work", family: "claudeAgent", email: nil, authenticated: false, models: [("opus", "Opus")])]
        let list = manual(instances, selection: ModelSelection(instanceId: "claude-work", model: "opus"), organization: true)
        XCTAssertEqual(list.providers.first?.accounts.map(\.state), [nil])
    }

    func testASearchKeepsTheRowsOfAProviderOrAnAccountItNames() {
        let instances = [
            engine("claude-work", family: "claudeAgent", email: "ada.admin@acme.test", models: [("mythos", "Mythos"), ("opus", "Opus")]),
            engine("claude-home", family: "claudeAgent", email: "ada@example.com", models: [("opus", "Opus")]),
            engine("grok", family: "grok", email: nil, models: [("grok-4", "Grok 4")]),
        ]
        let list = manual(instances, selection: ModelSelection(instanceId: "grok", model: "grok-4"))
        let byAccount = ComposerModes.filter(list, query: "acme")
        XCTAssertEqual(byAccount.providers.map(\.label), ["Claude"])
        XCTAssertEqual(byAccount.providers[0].accounts.map(\.label), ["ada.admin@acme.test"])
        XCTAssertEqual(byAccount.providers[0].accounts[0].rows.map(\.modelId), ["mythos", "opus"])
        let byModel = ComposerModes.filter(list, query: "grok")
        XCTAssertEqual(byModel.providers.map(\.label), ["Grok"])
        XCTAssertEqual(ComposerModes.filter(list, query: "").providers.count, 2)
    }

    func testTheHeavyRowDecodesFromTheToolAndKeepsItsRounds() throws {
        let json = #"""
        {"name":"Team of Experts","ok":true,"team":{"phase":"agents","startedAt":1000,"updatedAt":7000,"maxRounds":5,
         "rounds":[{"n":1,"kind":"propose","startedAt":1000,"endedAt":3000},{"n":2,"kind":"critique","startedAt":3000}],
         "agents":[{"n":1,"persona":"Skeptic","engineLabel":"a","modelLabel":"Opus","status":"working","messages":["p"],"speaking":true},
                   {"n":2,"persona":"Cost","engineLabel":"b","modelLabel":"GPT","status":"working","messages":["q"]},
                   {"n":3,"engineLabel":"c","modelLabel":"Grok","status":"failed","messages":[]}],
         "leader":{"engineLabel":"OpenAI","modelLabel":"GPT","steps":[{"kind":"planned","at":1000}]}}}
        """#
        let tool = try JSONDecoder().decode(ToolActivity.self, from: Data(json.utf8))
        let line = try XCTUnwrap(tool.team)
        XCTAssertEqual(line.agents.map(\.persona), ["Skeptic", "Cost", nil])
        XCTAssertEqual(line.currentRound?.n, 2)
        XCTAssertTrue(line.isRunning(busy: true))
        XCTAssertFalse(line.isRunning(busy: false))
        XCTAssertEqual(line.thoughtMs(now: 7000, running: true), 6000)
        XCTAssertEqual(ParallelCardState.elapsed(ms: line.thoughtMs(now: 7000, running: true)), "6s")
        XCTAssertEqual(ParallelCardState.elapsed(ms: 25_600), "25s", "rounds down, as the desktop's formatElapsed")
        XCTAssertEqual(ParallelCardState.elapsed(ms: 95_000), "1m 35s")
        // the leader's steps ride the row: the live line reads the last one
        XCTAssertEqual(line.leader.steps, [.init(kind: "planned", at: 1000)])
        XCTAssertEqual(line.leaderNow.kind, "planned")
        // the row goes back out as it came
        XCTAssertEqual(try JSONDecoder().decode(ToolActivity.self, from: JSONEncoder().encode(tool)).team, line)
    }

    func testTheHeavyRowKeepsItsRefusalsAndReadsWithoutThem() throws {
        // M-20261123-040: a seat refused (HTTP 403), its expert went on with the next seat
        let json = #"""
        {"phase":"done","startedAt":0,"updatedAt":9,"agents":[],"leader":{"engineLabel":"a","modelLabel":"b"},
         "refusals":[{"n":2,"persona":"Security","engineLabel":"OpenRouter","modelLabel":"Qwen3-Coder","cause":"access","status":403,
                      "detail":"not on your plan","replacedBy":{"engineLabel":"OpenRouter","modelLabel":"Nemotron 3 Ultra"}},
                     {"n":3,"engineLabel":"Grok","modelLabel":"Grok 4.7","cause":"timeout"}]}
        """#
        let line = try JSONDecoder().decode(HeavyTeamLine.self, from: Data(json.utf8))
        let refusals = try XCTUnwrap(line.refusals)
        XCTAssertEqual(refusals.map(\.n), [2, 3])
        XCTAssertEqual(refusals[0].status, 403)
        XCTAssertEqual(refusals[0].replacedBy?.modelLabel, "Nemotron 3 Ultra")
        XCTAssertNil(refusals[1].replacedBy, "no other seat was free: the expert left the team")
        XCTAssertEqual(try JSONDecoder().decode(HeavyTeamLine.self, from: JSONEncoder().encode(line)), line, "the row goes back out as it came")
        // a row from before them, or one whose refusals do not read, still reads
        let broken = #"{"phase":"done","startedAt":0,"agents":[],"leader":{"engineLabel":"a","modelLabel":"b"},"refusals":[{"n":"x"}]}"#
        XCTAssertNil(try JSONDecoder().decode(HeavyTeamLine.self, from: Data(broken.utf8)).refusals)
    }

    func testARowFromBeforeTheLeaderStepsReadsAsProcessing() {
        let line = HeavyTeamLine(phase: "leader", startedAt: 0, updatedAt: 0, agents: [], outcome: "agreed", leader: .init(engineLabel: "", modelLabel: ""))
        // a row from before the steps: the leader reads as processing
        XCTAssertEqual(line.leaderNow.kind, "processing")
    }

    func testTheHeaderSaysProposingOrCritiquingByTheRoundsKindAsTheDesktopDoes() {
        // the desktop's heavyHeader (src/lib/heavy-team.ts), review 2 of PR #5767
        let leader = HeavyTeamLine.Leader(engineLabel: "", modelLabel: "")
        let expert = HeavyTeamLine.Expert(n: 1, engineLabel: "a", modelLabel: "b", status: "working")
        var line = HeavyTeamLine(phase: "planning", startedAt: 0, updatedAt: 0, agents: [], leader: leader)
        XCTAssertEqual(line.header(busy: true), .planning)
        line.phase = "agents"
        line.agents = [expert]
        XCTAssertEqual(line.header(busy: true), .running, "no round yet")
        line.rounds = [.init(n: 1, kind: "propose", startedAt: 0)]
        XCTAssertEqual(line.header(busy: true), .proposing(round: 1))
        line.rounds = [.init(n: 1, kind: "propose", startedAt: 0, endedAt: 4), .init(n: 2, kind: "critique", startedAt: 4)]
        XCTAssertEqual(line.header(busy: true), .critiquing(round: 2))
        line.rounds[1].endedAt = 9
        XCTAssertEqual(line.header(busy: true), .betweenRounds(round: 2), "between two rounds: the one that just ended")
        XCTAssertEqual(line.header(busy: false), .stopped, "a run nobody patches any more never reads as thinking")
        line.phase = "leader"
        XCTAssertEqual(line.header(busy: true), .thought)
        line.phase = "stopped"
        XCTAssertEqual(line.header(busy: true), .stopped)
    }

    func testThePreviewWaitsForAnExpertAndWordsAFailedOneAsTheDesktopDoes() {
        let leader = HeavyTeamLine.Leader(engineLabel: "", modelLabel: "")
        var line = HeavyTeamLine(phase: "planning", startedAt: 0, updatedAt: 0, agents: [], leader: leader)
        // the desktop's `working && line.agents.length > 0`: never while the leader still picks the team
        XCTAssertFalse(line.showsPreview(busy: true))
        line.agents = [.init(n: 1, engineLabel: "a", modelLabel: "b", status: "working")]
        XCTAssertTrue(line.showsPreview(busy: true))
        XCTAssertFalse(line.showsPreview(busy: false), "a run nobody patches any more")
        line.phase = "leader"
        XCTAssertFalse(line.showsPreview(busy: true), "the experts are done")

        func expert(_ status: String, messages: [String] = [], live: String? = nil, error: String? = nil, cause: String? = nil) -> HeavyTeamLine.Expert {
            .init(n: 1, engineLabel: "a", modelLabel: "b", status: status, messages: messages, live: live, error: error, cause: cause)
        }
        // still thinking with nothing written: "Thinking…", dimmed (the desktop's text-ink-tertiary)
        XCTAssertEqual(expert("working").preview, .thinking)
        XCTAssertTrue(expert("working").previewDimmed)
        XCTAssertTrue(expert("working", live: "").previewDimmed, "an empty live line is nothing written")
        // what it writes, on one line, in the ink of the text
        XCTAssertEqual(expert("working", messages: ["first"], live: "Export  the\nrule base ").preview, .said("Export the rule base"))
        XCTAssertFalse(expert("working", live: "Export").previewDimmed)
        XCTAssertEqual(expert("done", messages: ["Two waves."]).preview, .said("Two waves."))
        XCTAssertFalse(expert("done", messages: ["Two waves."]).previewDimmed)
        XCTAssertEqual(expert("done").preview, .nothing)
        XCTAssertEqual(expert("stopped").preview, .stopped)
        // one that failed says so first, then the last it wrote, else why, dimmed
        XCTAssertEqual(expert("failed", messages: ["Reuse the licence."]).preview, .failed(timeout: false, said: "Reuse the licence."))
        XCTAssertEqual(expert("failed", error: "HTTP 500").preview, .failed(timeout: false, said: "HTTP 500"))
        XCTAssertEqual(expert("failed", cause: "timeout").preview, .failed(timeout: true, said: nil))
        XCTAssertTrue(expert("failed", messages: ["Reuse the licence."]).previewDimmed)
        // the server's cause rides the row
        let json = #"{"n":3,"engineLabel":"c","modelLabel":"Grok","status":"failed","messages":[],"cause":"timeout"}"#
        XCTAssertEqual(try JSONDecoder().decode(HeavyTeamLine.Expert.self, from: Data(json.utf8)).cause, "timeout")
    }
}
