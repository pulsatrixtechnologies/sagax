import Foundation
import UniformTypeIdentifiers

enum AttachmentModel {
    static func matches(_ name: String) -> Bool {
        let suffix = (name as NSString).pathExtension.lowercased()
        if UTType(filenameExtension: suffix)?.conforms(to: .threeDContent) == true { return true }
        // Some model formats have no system type on older versions of iOS.
        switch suffix {
        case "usd", "usda", "usdc", "usdz", "obj", "stl", "ply", "dae", "gltf", "glb", "fbx", "3mf", "3ds", "scn":
            return true
        default: return false
        }
    }

    static func symbol(_ name: String) -> String {
        matches(name) ? "cube" : "doc.fill"
    }
}

extension FilePreviewItem {
    func showsPreview(canPreview: (URL) -> Bool) -> Bool {
        !AttachmentModel.matches(filename) || canPreview(url)
    }
}
