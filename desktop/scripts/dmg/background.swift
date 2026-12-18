import AppKit

// Finder draws the actual application and folder icons over this background.
let width = 660, height = 380
for scale in [1, 2] {
    guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width * scale,
            pixelsHigh: height * scale, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
            isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
          let graphics = NSGraphicsContext(bitmapImageRep: bitmap) else { exit(1) }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = graphics
    let ctx = graphics.cgContext
    ctx.scaleBy(x: CGFloat(scale), y: CGFloat(scale))
    let bounds = NSRect(x: 0, y: 0, width: width, height: height)
    let top = NSColor(srgbRed: 0.965, green: 0.980, blue: 1, alpha: 1)
    let bottom = NSColor(srgbRed: 0.89, green: 0.928, blue: 0.98, alpha: 1)
    NSGradient(starting: top, ending: bottom)?.draw(in: bounds, angle: -90)
    let ink = NSColor(srgbRed: 0.09, green: 0.155, blue: 0.255, alpha: 1)
    let blue = NSColor(srgbRed: 47/255, green: 128/255, blue: 237/255, alpha: 1)

    func label(_ text: String, _ y: CGFloat, _ font: NSFont, _ color: NSColor) {
        let line = NSAttributedString(string: text, attributes: [.font: font, .foregroundColor: color])
        line.draw(at: NSPoint(x: (bounds.width - line.size().width) / 2, y: bounds.height - y - line.size().height / 2))
    }
    label("Instalar Facturamas", 46, .systemFont(ofSize: 26, weight: .semibold), ink)
    label("Arrastra Facturamas a la carpeta Aplicaciones.", 83, .systemFont(ofSize: 16), ink)
    let arrow = NSBezierPath()
    arrow.lineCapStyle = .round
    arrow.lineJoinStyle = .round
    arrow.lineWidth = 5
    arrow.move(to: NSPoint(x: 279, y: 200))
    arrow.line(to: NSPoint(x: 381, y: 200))
    arrow.move(to: NSPoint(x: 361, y: 220))
    arrow.line(to: NSPoint(x: 381, y: 200))
    arrow.line(to: NSPoint(x: 361, y: 180))
    blue.setStroke()
    arrow.stroke()
    ink.withAlphaComponent(0.13).setFill()
    NSRect(x: 50, y: 65, width: 560, height: 1).fill()
    label("Facturamas " + CommandLine.arguments[2] + "    ·    Apple Silicon    ·    macOS 14 o posterior",
          345, .systemFont(ofSize: 13, weight: .medium), ink.withAlphaComponent(0.78))
    NSGraphicsContext.restoreGraphicsState()

    bitmap.size = bounds.size
    let suffix = scale == 1 ? ".png" : "@2x.png"
    guard let data = bitmap.representation(using: .png, properties: [:]) else { exit(1) }
    try data.write(to: URL(fileURLWithPath: CommandLine.arguments[1] + suffix))
}
