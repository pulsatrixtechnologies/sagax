// The person's voice preference (`omb.voiceMode.v1`: who speaks, who listens,
// voice, speed, language) kept the same here and on their computer. The phone
// used to read it once, when it held none: a provider chosen on the computer
// afterwards never reached a call here (#10208).
//
// It lives in the person's record on an organization server
// (`/api/me/preferences`), beside the desktop's look on a personal computer
// (`/api/me/appearance`, shared/desktop-appearance.ts), as HdMascots does.
import Foundation

public enum VoicePreferenceSync {
    /// The value this phone and the computer last agreed on.
    public static let syncedKey = "sagax.voiceMode.synced.v1"

    public enum Step: Equatable, Sendable {
        case keep
        /// The computer's value becomes this phone's.
        case adopt(String)
        /// This phone's value goes to the computer.
        case save(String)
    }

    /// What to do with this phone's value, the last agreed one and the
    /// computer's. The computer wins, except over a change made here since;
    /// a phone that never agreed on anything keeps its value only when it
    /// names a provider and the computer's does not.
    public static func step(local: String?, synced: String?, remote: String?) -> Step {
        let same = { (a: String?, b: String?) in a.map(canonical) == b.map(canonical) }
        guard let remote else {
            // nothing kept there: a value that came from another computer stays here
            guard let local, !same(local, synced) else { return .keep }
            return .save(local)
        }
        guard let local, !same(local, remote) else { return same(local, remote) ? .keep : .adopt(remote) }
        guard let synced else { return namesProvider(local) && !namesProvider(remote) ? .save(local) : .adopt(remote) }
        return same(local, synced) ? .adopt(remote) : .save(local)
    }

    /// Reads the computer's value and applies `step`. Best effort: a computer
    /// that keeps none, or that cannot be reached, changes nothing.
    @MainActor
    public static func reconcile(_ client: CompanionClient, defaults: UserDefaults = .standard) async {
        guard let record = await client.voicePreference() else { return }
        // read after the wait: a change made meanwhile counts
        let local = defaults.string(forKey: VoiceModeSettings.storageKey).flatMap { $0.isEmpty ? nil : $0 }
        switch step(local: local, synced: defaults.string(forKey: syncedKey), remote: record) {
        case .keep:
            if let local { defaults.set(local, forKey: syncedKey) }
        case let .adopt(raw):
            defaults.set(raw, forKey: VoiceModeSettings.storageKey)
            defaults.set(raw, forKey: syncedKey)
        case let .save(raw):
            if await client.saveVoicePreference(raw) { defaults.set(raw, forKey: syncedKey) }
        }
    }

    private static func canonical(_ raw: String) -> String { VoiceModeSettings.decode(raw).encoded }

    private static func namesProvider(_ raw: String) -> Bool {
        let settings = VoiceModeSettings.decode(raw)
        guard settings.personTts == "auto", settings.personStt == "auto" else { return true }
        return settings.botIds.contains { settings.ttsChoice(botId: $0) != nil || settings.sttChoice(botId: $0) != nil }
    }
}

extension CompanionClient {
    /// The preference as the computer keeps it: `.some(nil)` when it keeps
    /// none yet, nil when it could not say (offline, an older computer).
    func voicePreference() async -> String?? {
        do {
            return .some(try await preferences().preferences[VoiceModeSettings.storageKey])
        } catch let APIError.status(code, _) where code == 404 || code == 403 {
            // a personal computer: beside the desktop's look
        } catch {
            return nil
        }
        guard let record = try? await personalAppearance() else { return nil }
        return .some(record[VoiceModeSettings.storageKey])
    }

    /// Writes it where the computer keeps it. Both records are replaced
    /// whole, so each is read first and only this key changes.
    func saveVoicePreference(_ raw: String) async -> Bool {
        do {
            var record = try await preferences().preferences
            record[VoiceModeSettings.storageKey] = raw
            _ = try await putPreferences(record)
            return true
        } catch let APIError.status(code, _) where code == 404 || code == 403 {
            // a personal computer: below
        } catch {
            return false
        }
        guard var record = try? await personalAppearance() else { return false }
        record[VoiceModeSettings.storageKey] = raw
        return (try? await send(makeRequest("PUT", "/api/me/appearance", encodedBody: DesktopAppearanceBody(preferences: record)))) != nil
    }
}
