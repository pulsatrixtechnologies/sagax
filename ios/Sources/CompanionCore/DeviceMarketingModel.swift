import Darwin
import Foundation

/// Maps `utsname.machine` identifiers to Apple's marketing names
/// (Manage devices, pairing label). Unknown identifiers fall back to a
/// family name or the caller's `UIDevice.current.model`.
public enum DeviceMarketingModel {
    /// Current `utsname.machine` (e.g. `iPhone17,1`). Simulator builds
    /// report `arm64` / `x86_64` / `i386`.
    public static func machineIdentifier() -> String {
        var systemInfo = utsname()
        uname(&systemInfo)
        return withUnsafePointer(to: &systemInfo.machine) {
            $0.withMemoryRebound(to: CChar.self, capacity: 1) {
                String(cString: $0)
            }
        }
    }

    /// Marketing name for a known identifier, else a safe family fallback.
    /// `uiModel` is `UIDevice.current.model` when the identifier is unknown
    /// and not an iPhone/iPad prefix (simulators).
    public static func name(forIdentifier identifier: String, uiModel: String = "") -> String {
        let key = identifier.trimmingCharacters(in: .whitespacesAndNewlines)
        if let known = names[key] { return known }
        if key.hasPrefix("iPhone") { return "iPhone" }
        if key.hasPrefix("iPad") { return "iPad" }
        let model = uiModel.trimmingCharacters(in: .whitespacesAndNewlines)
        return model.isEmpty ? "iPhone" : model
    }

    /// This device's marketing model. Pass `UIDevice.current.model` as
    /// `uiModel` from app code so a simulator still names itself.
    public static func current(uiModel: String = "") -> String {
        name(forIdentifier: machineIdentifier(), uiModel: uiModel)
    }

    /// Session label: marketing model as title, custom name kept beside it
    /// when they differ (#5611, #5619).
    public static func sessionLabel(model: String, name: String) -> String {
        let trimmedModel = model.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedModel.isEmpty,
           !trimmedName.isEmpty,
           trimmedModel.caseInsensitiveCompare(trimmedName) != .orderedSame {
            return String("\(trimmedModel) · \(trimmedName)".prefix(80))
        }
        if !trimmedModel.isEmpty { return String(trimmedModel.prefix(80)) }
        return String(trimmedName.prefix(80))
    }

    // Current shipping and recent identifiers (public Apple / community lists).
    // Wi-Fi and Cellular variants that share a marketing name are both listed.
    static let names: [String: String] = [
        // iPhone 15 family
        "iPhone15,4": "iPhone 15",
        "iPhone15,5": "iPhone 15 Plus",
        "iPhone16,1": "iPhone 15 Pro",
        "iPhone16,2": "iPhone 15 Pro Max",
        // iPhone 16 family
        "iPhone17,1": "iPhone 16 Pro",
        "iPhone17,2": "iPhone 16 Pro Max",
        "iPhone17,3": "iPhone 16",
        "iPhone17,4": "iPhone 16 Plus",
        "iPhone17,5": "iPhone 16e",
        // iPhone 17 family
        "iPhone18,1": "iPhone 17 Pro",
        "iPhone18,2": "iPhone 17 Pro Max",
        "iPhone18,3": "iPhone 17",
        "iPhone18,4": "iPhone Air",
        "iPhone18,5": "iPhone 17e",
        // iPad Pro (M4)
        "iPad16,3": "iPad Pro 11-inch (M4)",
        "iPad16,4": "iPad Pro 11-inch (M4)",
        "iPad16,5": "iPad Pro 13-inch (M4)",
        "iPad16,6": "iPad Pro 13-inch (M4)",
        // iPad Pro (M2)
        "iPad14,3": "iPad Pro 11-inch (M2)",
        "iPad14,4": "iPad Pro 11-inch (M2)",
        "iPad14,5": "iPad Pro 12.9-inch (M2)",
        "iPad14,6": "iPad Pro 12.9-inch (M2)",
        // iPad Air (M2 / M3)
        "iPad14,8": "iPad Air 11-inch (M2)",
        "iPad14,9": "iPad Air 11-inch (M2)",
        "iPad14,10": "iPad Air 13-inch (M2)",
        "iPad14,11": "iPad Air 13-inch (M2)",
        "iPad15,3": "iPad Air 11-inch (M3)",
        "iPad15,4": "iPad Air 11-inch (M3)",
        "iPad15,5": "iPad Air 13-inch (M3)",
        "iPad15,6": "iPad Air 13-inch (M3)",
        // iPad mini
        "iPad14,1": "iPad mini (6th generation)",
        "iPad14,2": "iPad mini (6th generation)",
        "iPad16,1": "iPad mini (A17 Pro)",
        "iPad16,2": "iPad mini (A17 Pro)",
        // iPad (11th generation)
        "iPad15,7": "iPad (11th generation)",
        "iPad15,8": "iPad (11th generation)",
    ]
}
