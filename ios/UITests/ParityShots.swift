import XCTest

/// Screenshots a run keeps outside the result bundle: when the runner gets
/// SAGAX_SHOTS (TEST_RUNNER_SAGAX_SHOTS), each one is also written there as
/// a PNG, so a review reads them without opening the .xcresult.
/// With SAGAX_SHOTS_HOST=1 the host takes the PNG instead (`simctl io
/// screenshot`): the test leaves `<name>.want` there and waits until the
/// host removes it. A landscape iPad's XCUITest screenshot is drawn turned
/// and cut, simctl's is not.
enum ParityShots {
    static func save(_ name: String, _ app: XCUIApplication, ready: XCUIElement) {
        let environment = ProcessInfo.processInfo.environment
        guard let dir = environment["SAGAX_SHOTS"], !dir.isEmpty else { return }
        let folder = URL(fileURLWithPath: dir, isDirectory: true)
        let file = name.lowercased().map { $0.isLetter || $0.isNumber ? $0 : "-" }
        let output = folder.appendingPathComponent(String(file) + ".png")
        let deadline = ProcessInfo.processInfo.systemUptime + 40
        let manager = FileManager.default
        do {
            try manager.createDirectory(at: folder, withIntermediateDirectories: true)
            if manager.fileExists(atPath: output.path) { try manager.removeItem(at: output) }
            var previous: Data?
            // A mascot that breathes never gives two equal pictures: once the screen asked for has stood for a while, it is kept.
            var readySince: TimeInterval?
            while ProcessInfo.processInfo.systemUptime < deadline {
                if ready.exists {
                    let data = app.screenshot().pngRepresentation
                    let since = readySince ?? ProcessInfo.processInfo.systemUptime
                    readySince = since
                    let settled = previous == data || ProcessInfo.processInfo.systemUptime - since > 4
                    if settled, !data.isEmpty, ProcessInfo.processInfo.systemUptime < deadline {
                        if environment["SAGAX_SHOTS_HOST"] != "1" {
                            try data.write(to: output, options: .atomic)
                            return
                        }
                        let want = folder.appendingPathComponent(String(file) + ".want")
                        try Data().write(to: want, options: .atomic)
                        defer { try? manager.removeItem(at: want) }
                        while ProcessInfo.processInfo.systemUptime < deadline {
                            if !manager.fileExists(atPath: want.path), manager.fileExists(atPath: output.path) { return }
                            Thread.sleep(forTimeInterval: 0.2)
                        }
                        break
                    }
                    previous = data
                } else {
                    previous = nil
                    readySince = nil
                }
                Thread.sleep(forTimeInterval: 0.25)
            }
            XCTFail("Missing screen after 40s: \(name)")
        } catch {
            XCTFail("Could not save \(name): \(error)")
        }
    }
}
