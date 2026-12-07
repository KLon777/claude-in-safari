// The popup's "Share" button: the macOS share sheet for one recording. A Safari popup cannot show it, and the server has no
// AppKit run loop, so the server starts a copy of itself with --share <file>: a small window at the mouse with the system
// picker (AirDrop, Messages, Mail…), which quits when the picker closes. The MP4 carries its subtitles and steps, so it is
// the only thing shared.
import AppKit

func recShare(_ file: String?) {
    guard let f = file, !f.contains("/"), !f.hasPrefix("."), f.hasSuffix(".mp4"),
          FileManager.default.fileExists(atPath: recordingsDir.appendingPathComponent(f).path) else { return }
    let p = Process(); p.executableURL = URL(fileURLWithPath: CommandLine.arguments[0]).standardizedFileURL
    p.arguments = ["--share", recordingsDir.appendingPathComponent(f).path]
    try? p.run()
}

private final class ShareDelegate: NSObject, NSSharingServicePickerDelegate, NSSharingServiceDelegate {
    func sharingServicePicker(_ p: NSSharingServicePicker, delegateFor s: NSSharingService) -> NSSharingServiceDelegate? { self }
    func sharingServicePicker(_ p: NSSharingServicePicker, didChoose s: NSSharingService?) { if s == nil { NSApp.terminate(nil) } }
    func sharingService(_ s: NSSharingService, didShareItems items: [Any]) { NSApp.terminate(nil) }
    func sharingService(_ s: NSSharingService, didFailToShareItems items: [Any], error: Error) { NSApp.terminate(nil) }
}

func shareCLI() -> Never {
    let a = CommandLine.arguments
    guard let i = a.firstIndex(of: "--share"), i + 1 < a.count else { exit(2) }
    let url = URL(fileURLWithPath: a[i + 1])
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let m = NSEvent.mouseLocation
    let win = NSPanel(contentRect: NSRect(x: m.x - 1, y: m.y - 1, width: 2, height: 2), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    win.isOpaque = false; win.backgroundColor = .clear; win.level = .popUpMenu
    win.orderFrontRegardless()
    let d = ShareDelegate(), picker = NSSharingServicePicker(items: [url])
    picker.delegate = d
    DispatchQueue.main.async {
        app.activate(ignoringOtherApps: true)
        picker.show(relativeTo: win.contentView!.bounds, of: win.contentView!, preferredEdge: .minY)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 600) { exit(0) } // never left behind
    withExtendedLifetime(d) { app.run() }
    exit(0)
}
