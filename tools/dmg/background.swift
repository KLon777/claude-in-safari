// Single-image DMG window (one background for all languages, English only): swift background_single.swift OUT_DIR [a|b]
// Writes background.png (1x) and background@2x.png (2x), 660x470 pt.
import AppKit

let W: CGFloat = 660, H: CGFloat = 470
let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
let variant = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "a"
func y(_ top: CGFloat) -> CGFloat { H - top }

let ink = NSColor(calibratedWhite: 0.15, alpha: 1)
let grey = NSColor(calibratedWhite: 0.36, alpha: 1)      // body text on the cards (about 7:1)
let soft = NSColor(calibratedWhite: 0.42, alpha: 1)      // secondary lines (about 5.2:1)
let accent = NSColor(calibratedRed: 0.80, green: 0.40, blue: 0.20, alpha: 1)   // Claude-like terracotta
let blue = NSColor(calibratedRed: 0.0, green: 0.4, blue: 0.85, alpha: 1)

func text(_ s: String, _ rect: NSRect, size: CGFloat, weight: NSFont.Weight = .regular,
          color: NSColor = ink, align: NSTextAlignment = .left) {
    let p = NSMutableParagraphStyle(); p.alignment = align; p.lineBreakMode = .byWordWrapping; p.lineSpacing = 2
    NSAttributedString(string: s, attributes: [.font: NSFont.systemFont(ofSize: size, weight: weight),
                                               .foregroundColor: color, .paragraphStyle: p]).draw(in: rect)
}

// Draws a label centred in a filled circle using the font's own metrics (cap height or x-height), not a guessed offset.
func badge(_ n: String, cx: CGFloat, top: CGFloat, size: CGFloat = 14) {
    let r = NSRect(x: cx - 13, y: y(top) - 13, width: 26, height: 26)
    accent.setFill(); NSBezierPath(ovalIn: r).fill()
    let f = NSFont.systemFont(ofSize: size, weight: .bold)
    let a = NSAttributedString(string: n, attributes: [.font: f, .foregroundColor: NSColor.white])
    let h = n.last!.isNumber || n.first!.isNumber ? f.capHeight : f.xHeight
    a.draw(at: NSPoint(x: r.midX - a.size().width / 2, y: r.midY + f.descender - h / 2))
}

func card(top: CGFloat, height: CGFloat) {
    NSColor(calibratedWhite: 1, alpha: 0.62).setFill()
    NSBezierPath(roundedRect: NSRect(x: 28, y: y(top + height), width: W - 56, height: height), xRadius: 16, yRadius: 16).fill()
}

func render(scale: CGFloat, to path: String) {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(W * scale), pixelsHigh: Int(H * scale),
                               bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                               colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    rep.size = NSSize(width: W, height: H)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

    NSGradient(colors: [NSColor(calibratedRed: 0.99, green: 0.97, blue: 0.95, alpha: 1),
                        NSColor(calibratedRed: 0.975, green: 0.97, blue: 0.985, alpha: 1)])!
        .draw(in: NSRect(x: 0, y: 0, width: W, height: H), angle: -90)
    accent.setFill(); NSRect(x: 0, y: H - 6, width: W / 2, height: 6).fill()
    blue.setFill(); NSRect(x: W / 2, y: H - 6, width: W / 2, height: 6).fill()

    text("Claude in Safari", NSRect(x: 0, y: y(60), width: W, height: 36), size: 26, weight: .bold, align: .center)
    text("Claude drives your real Safari  ·  unofficial, not affiliated with Anthropic",
         NSRect(x: 0, y: y(86), width: W, height: 20), size: 12.5, color: grey, align: .center)

    // Icons are placed by dmgbuild (settings.py icon_locations): wizard (104,140), app (104,276), Applications (228,276), README (104,392)
    let tops: [CGFloat] = [96, 222, 348], hs: [CGFloat] = [120, 120, 106]
    for i in 0..<3 { card(top: tops[i], height: hs[i]) }
    badge("1a", cx: 48, top: tops[0] + 28, size: 11)

    func title(_ i: Int, _ s: String, x: CGFloat = 215) {
        text(s, NSRect(x: x, y: y(tops[i] + 38), width: W - x - 40, height: 20), size: 15.5, weight: .bold)
    }
    func body(_ i: Int, _ s: String, dy: CGFloat = 0, size: CGFloat = 11.5, color: NSColor = grey, x: CGFloat = 215, h: CGFloat = 52) {
        text(s, NSRect(x: x, y: y(tops[i] + 44 + dy + h), width: W - x - 40, height: h), size: size, color: color)
    }
    do { // arrow between the app and the Applications shortcut (unsigned route)
        accent.setStroke(); accent.setFill()
        let l = NSBezierPath(); l.move(to: NSPoint(x: 148, y: y(276))); l.line(to: NSPoint(x: 172, y: y(276)))
        l.lineWidth = 3; l.lineCapStyle = .round; l.stroke()
        let h = NSBezierPath(); h.move(to: NSPoint(x: 182, y: y(276))); h.line(to: NSPoint(x: 170, y: y(269))); h.line(to: NSPoint(x: 170, y: y(283))); h.close(); h.fill()
    }
    badge("1b", cx: 48, top: tops[1] + 28, size: 11)
    badge("2", cx: 48, top: tops[2] + 28)
    if variant == "a" {
        // A: short explanatory text. Three cards: wizard / drag the app / enable in Safari.
        title(0, "Install With The Wizard")
        body(0, "It copies the app to Applications, helps you get a free Apple Development certificate and signs everything.", h: 40)
        text("macOS refuses to open it?  Right-click → Open.", NSRect(x: 215, y: y(tops[0] + 104), width: W - 255, height: 18), size: 12, weight: .semibold, color: accent)
        title(1, "Install By Hand: Drag To Applications", x: 292)
        body(1, "No certificate needed. Launch it, then choose Develop → Allow Unsigned Extensions in Safari.", x: 292, h: 44)
        title(2, "Enable The Extension In Safari")
        body(2, "Safari → Settings → Extensions: turn it on and allow all websites. Restart Claude Desktop once (⌘Q).", h: 32)
        body(2, "README.txt has all languages · github.com/KLon777/claude-in-safari", dy: 34, size: 11, color: soft, h: 28)
    } else {
        // B: headline plus one short line per step.
        title(0, "Install With The Wizard")
        text("Blocked by macOS?  Right-click → Open.", NSRect(x: 215, y: y(tops[0] + 66), width: W - 255, height: 20), size: 13, weight: .semibold, color: accent)
        body(0, "Signs and installs everything for you.", dy: 28, h: 20)
        title(1, "Install By Hand: Drag To Applications", x: 292)
        body(1, "No certificate: see README.txt.", x: 292, h: 20)
        title(2, "Enable The Extension In Safari")
        body(2, "Settings → Extensions → turn on. Restart Claude Desktop (⌘Q).", h: 20)
        body(2, "README.txt · github.com/KLon777/claude-in-safari", dy: 28, size: 11, color: soft, h: 20)
    }

    NSGraphicsContext.restoreGraphicsState()
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}
render(scale: 1, to: out + "/background.png")
render(scale: 2, to: out + "/background@2x.png")
print("ok")
