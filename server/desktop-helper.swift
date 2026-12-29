// Mac helper for Giverny's computer-use tools: the counterpart of desktop-helper.cs. Reads one JSON command per
// line on stdin and writes one JSON reply per line. It only does what server/desktop.js asks; every approval and
// safety check lives there. All positions are points from the top left of the main display.
import AppKit
import ApplicationServices
import Carbon
import ScreenCaptureKit

struct Failure: Error { let text: String }
func fail(_ s: String) -> Failure { Failure(text: s) }
typealias Dict = [String: Any]

func num(_ c: Dict, _ k: String, _ d: Double = 0) -> Double { (c[k] as? NSNumber)?.doubleValue ?? d }
func str(_ c: Dict, _ k: String) -> String { c[k] as? String ?? "" }
func yes(_ c: Dict, _ k: String) -> Bool { (c[k] as? NSNumber)?.boolValue ?? false }
func short(_ s: String, _ n: Int) -> String {
	let one = s.replacingOccurrences(of: "\r", with: " ").replacingOccurrences(of: "\n", with: " ")
	return one.count > n ? String(one.prefix(n)) + "…" : one
}

// ---------- apps and windows ----------
/// An app's name for people, and the key that approvals and the blocked list go by: names can be translated or copied.
func appInfo(_ pid: pid_t) -> (name: String, key: String) {
	guard let a = NSRunningApplication(processIdentifier: pid) else { return ("", "") }
	let path = a.executableURL?.path ?? ""
	return (a.localizedName ?? (path as NSString).lastPathComponent, (a.bundleIdentifier ?? path).lowercased())
}
struct Win {
	let id: Int, pid: pid_t, owner: String, title: String, layer: Int, frame: CGRect, onScreen: Bool, alpha: Double
}
func windowList(all: Bool = false) -> [Win] {
	let raw = CGWindowListCopyWindowInfo(all ? [.optionAll, .excludeDesktopElements] : [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [Dict] ?? []
	return raw.compactMap { w in
		guard let b = w[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b) else { return nil }
		return Win(id: Int(num(w, kCGWindowNumber as String)), pid: pid_t(num(w, kCGWindowOwnerPID as String)), owner: str(w, kCGWindowOwnerName as String), title: str(w, kCGWindowName as String), layer: Int(num(w, kCGWindowLayer as String)), frame: r, onScreen: yes(w, kCGWindowIsOnscreen as String), alpha: num(w, kCGWindowAlpha as String, 1))
	}
}
func describe(_ w: Win, _ focused: Bool = false) -> Dict {
	let a = appInfo(w.pid)
	return ["hwnd": w.id, "title": w.title, "pid": Int(w.pid), "exe": a.name.isEmpty ? w.owner : a.name, "key": a.key, "x": Int(w.frame.minX), "y": Int(w.frame.minY), "w": Int(w.frame.width), "h": Int(w.frame.height), "minimized": !w.onScreen, "focused": focused]
}
func frontPid() -> pid_t { NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0 }
func isNormal(_ w: Win) -> Bool { w.layer == 0 && w.alpha > 0 && w.frame.width >= 50 && w.frame.height >= 30 }
func listWindows() -> [Dict] {
	let front = frontPid()
	let shown = windowList().filter(isNormal)
	let ids = Set(shown.map(\.id))
	let first = shown.first { $0.pid == front }?.id
	// Minimised windows and those on other spaces: only with a title, the rest are leftovers apps keep around.
	let away = windowList(all: true).filter { isNormal($0) && !$0.onScreen && !ids.contains($0.id) && !$0.title.isEmpty && NSRunningApplication(processIdentifier: $0.pid)?.activationPolicy == .regular }
	return shown.map { describe($0, $0.id == first) } + away.map { describe($0) }
}
func front() -> Any {
	let pid = frontPid()
	if pid == 0 { return NSNull() }
	if let w = windowList().first(where: { $0.pid == pid && isNormal($0) }) { return describe(w, true) }
	let a = appInfo(pid)
	return ["hwnd": 0, "title": "", "pid": Int(pid), "exe": a.name, "key": a.key, "x": 0, "y": 0, "w": 0, "h": 0, "minimized": false, "focused": true] as Dict
}
/// The app that would get a click at this point.
func rootAt(_ p: CGPoint) -> Any {
	let hit = windowList().first { $0.alpha > 0 && $0.frame.contains(p) && $0.owner != "Window Server" }
	if let w = hit, w.layer < 20 || w.layer == 101 { return describe(w) } // windows, panels and open menus
	// The menu bar, the Dock and things floating above: some let clicks through, so ask what is really there.
	var e: AXUIElement?
	var pid: pid_t = 0
	if AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(p.x), Float(p.y), &e) == .success, let e, AXUIElementGetPid(e, &pid) == .success {
		let a = appInfo(pid)
		return ["hwnd": 0, "title": "", "pid": Int(pid), "exe": a.name.isEmpty ? "system" : a.name, "key": a.key.isEmpty ? "system" : a.key] as Dict
	}
	return hit.map { describe($0) } ?? ["hwnd": 0, "title": "", "pid": 0, "exe": "the desktop", "key": "system"] as Dict
}
func appArea(_ pid: pid_t) -> CGRect? {
	let r = windowList().filter { $0.pid == pid && $0.alpha > 0 && $0.frame.width >= 20 && $0.frame.height >= 20 && $0.layer >= 0 && ($0.layer < 20 || $0.layer == 101) }.map(\.frame)
	return r.isEmpty ? nil : r.dropFirst().reduce(r[0]) { $0.union($1) }
}
func rectDict(_ r: CGRect) -> Dict { ["x": Int(r.minX), "y": Int(r.minY), "w": Int(r.width), "h": Int(r.height)] }

// ---------- Accessibility ----------
func attr(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
	var v: CFTypeRef?
	return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
}
func kids(_ e: AXUIElement, _ name: String = kAXChildrenAttribute) -> [AXUIElement] { attr(e, name) as? [AXUIElement] ?? [] }
func frame(_ e: AXUIElement) -> CGRect? {
	guard let p = attr(e, kAXPositionAttribute), let s = attr(e, kAXSizeAttribute), CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
	var o = CGPoint.zero, z = CGSize.zero
	guard AXValueGetValue(p as! AXValue, .cgPoint, &o), AXValueGetValue(s as! AXValue, .cgSize, &z) else { return nil }
	return CGRect(origin: o, size: z)
}
func axApp(_ pid: pid_t) -> AXUIElement {
	let a = AXUIElementCreateApplication(pid)
	AXUIElementSetMessagingTimeout(a, 1.5)
	return a
}
func pump(_ s: Double) { RunLoop.current.run(until: Date(timeIntervalSinceNow: s)) }
func focus(_ id: Int) throws -> Any {
	guard let w = windowList(all: true).first(where: { $0.id == id }), let app = NSRunningApplication(processIdentifier: w.pid) else { throw fail("That window is gone.") }
	let ax = axApp(w.pid)
	if app.isHidden { app.unhide() }
	let wins = kids(ax, kAXWindowsAttribute)
	let near = wins.first { e in frame(e).map { abs($0.minX - w.frame.minX) < 3 && abs($0.minY - w.frame.minY) < 3 && abs($0.width - w.frame.width) < 3 } ?? false }
	if let e = near ?? wins.first(where: { !w.title.isEmpty && attr($0, kAXTitleAttribute) as? String == w.title }) {
		if attr(e, kAXMinimizedAttribute) as? Bool == true { AXUIElementSetAttributeValue(e, kAXMinimizedAttribute as CFString, kCFBooleanFalse) }
		AXUIElementPerformAction(e, kAXRaiseAction as CFString)
	}
	app.activate(options: [])
	AXUIElementSetAttributeValue(ax, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
	for _ in 0..<20 where frontPid() != w.pid { pump(0.05) }
	pump(0.15)
	return front()
}

struct Known { let e: AXUIElement, clip: CGRect, name: String, type: String }
var known: [String: Known] = [:]
var nextElement = 1
let useful: Set<String> = ["Button", "CheckBox", "ComboBox", "TextField", "TextArea", "Link", "MenuItem", "MenuBarItem", "MenuButton", "PopUpButton", "RadioButton", "Slider", "Incrementor", "Cell", "Row", "StaticText", "Image", "DisclosureTriangle", "ColorWell", "DateField", "Tab"]
func listElements(_ pid: pid_t, _ max: Int) -> Dict {
	known.removeAll()
	var out: [Dict] = []
	var seen = Set<String>()
	let start = Date()
	let app = axApp(pid)
	AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue) // Electron apps list nothing without it
	let screens = CGDisplayBounds(CGMainDisplayID()).union(NSScreen.screens.compactMap { ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber).map { CGDisplayBounds($0.uint32Value) } }.reduce(.null) { $0.union($1) })
	var stack: [(AXUIElement, Int, CGRect)] = kids(app, kAXWindowsAttribute).reversed().map { ($0, 0, screens) }
	if let bar = attr(app, kAXMenuBarAttribute) { stack.insert((bar as! AXUIElement, 0, screens), at: 0) } // last: after the windows
	var late = false
	while let (e, depth, clip) = stack.popLast(), out.count < max {
		if Date().timeIntervalSince(start) > 6 { late = true; break }
		let role = (attr(e, kAXRoleAttribute) as? String ?? "").replacingOccurrences(of: "AX", with: "")
		let r = frame(e)
		let vis = r.map { $0.intersection(clip) } ?? .null
		let visible = !vis.isNull && vis.width > 1 && vis.height > 1
		if depth > 0, role == "Window" || (r != nil && !visible && role != "Menu") { continue }
		if depth > 0, visible, useful.contains(role) {
			let secret = attr(e, kAXSubroleAttribute) as? String == kAXSecureTextFieldSubrole
			var name = [kAXTitleAttribute, kAXDescriptionAttribute].lazy.compactMap { attr(e, $0) as? String }.first { !$0.isEmpty } ?? ""
			var value = ""
			if !secret, let v = attr(e, kAXValueAttribute) { value = v as? String ?? (v as? NSNumber)?.stringValue ?? "" }
			if role == "StaticText", name.isEmpty { (name, value) = (value, "") }
			if name.isEmpty { name = [kAXHelpAttribute, kAXPlaceholderValueAttribute, kAXIdentifierAttribute].lazy.compactMap { attr(e, $0) as? String }.first { !$0.isEmpty && !$0.hasPrefix("_NS") } ?? "" }
			let field = ["TextField", "TextArea", "ComboBox", "Button"].contains(role)
			if !name.isEmpty || !value.isEmpty || field, seen.insert("\(role)|\(name)|\(Int(vis.minX))|\(Int(vis.minY))").inserted {
				let id = "e\(nextElement)"
				nextElement += 1
				let type = secret ? "PasswordField" : role
				known[id] = Known(e: e, clip: clip, name: name, type: type)
				out.append(["id": id, "type": type, "name": short(name, 80), "value": short(value, 80), "enabled": attr(e, kAXEnabledAttribute) as? Bool ?? true, "x": Int(vis.midX), "y": Int(vis.midY)])
			}
		}
		// Menus that are closed list their items too, somewhere off the screen: only follow open ones.
		if role == "MenuBarItem" || role == "MenuItem", attr(e, kAXSelectedAttribute) as? Bool != true { continue }
		if depth < 40 {
			let inner = ["Window", "Sheet", "ScrollArea"].contains(role) && visible ? vis : clip
			for k in kids(e).prefix(400).reversed() { stack.append((k, depth + 1, inner)) }
		}
	}
	return ["elements": out, "truncated": late || out.count >= max]
}
func elementPoint(_ id: String) throws -> Dict {
	guard let k = known[id] else { throw fail("Unknown element \(id). List the controls again with desktop_elements.") }
	guard let r = frame(k.e)?.intersection(k.clip), !r.isNull, r.width > 0 else { throw fail("That control is not visible any more. List the controls again.") }
	return ["x": Int(r.midX), "y": Int(r.midY), "name": k.name, "type": k.type]
}

// ---------- screenshot ----------
func png(_ img: CGImage) throws -> String {
	let d = NSMutableData()
	guard let dst = CGImageDestinationCreateWithData(d, "public.png" as CFString, 1, nil) else { throw fail("No screenshot.") }
	CGImageDestinationAddImage(dst, img, nil)
	guard CGImageDestinationFinalize(dst) else { throw fail("No screenshot.") }
	return d.base64EncodedString()
}
func wait<T>(_ start: (@escaping (T?, Error?) -> Void) -> Void) throws -> T {
	let s = DispatchSemaphore(value: 0)
	var got: T?, err: Error?
	start { got = $0; err = $1; s.signal() }
	guard s.wait(timeout: .now() + 10) == .success else { throw fail("The screenshot took too long.") }
	guard let got else { throw fail("No screenshot: \(err?.localizedDescription ?? "unknown reason")") }
	return got
}
/// Only the windows of this app, whatever else lies over or beside them.
func shot(_ area: CGRect, _ pid: pid_t, _ maxW: Double) throws -> Dict {
	guard CGPreflightScreenCaptureAccess() else { throw fail("macOS does not let Giverny take screenshots yet.") }
	guard #available(macOS 14.0, *) else { throw fail("Computer use needs macOS 14 or newer.") }
	let content: SCShareableContent = try wait { SCShareableContent.getExcludingDesktopWindows(true, onScreenWindowsOnly: true, completionHandler: $0) }
	func part(_ d: SCDisplay) -> CGFloat { let i = d.frame.intersection(area); return i.isNull ? 0 : i.width * i.height }
	guard let display = content.displays.max(by: { part($0) < part($1) }), part(display) > 0 else { throw fail("The window is not on a screen.") }
	let mine = content.windows.filter { $0.owningApplication?.processID == pid && ($0.windowLayer < 20 || $0.windowLayer == 101) }
	guard !mine.isEmpty else { throw fail("The app shows no window.") }
	let r = area.intersection(display.frame).integral
	let k = min(1, maxW / Double(max(r.width, r.height)))
	let c = SCStreamConfiguration()
	c.sourceRect = r.offsetBy(dx: -display.frame.minX, dy: -display.frame.minY)
	c.width = Swift.max(1, Int((r.width * k).rounded()))
	c.height = Swift.max(1, Int((r.height * k).rounded()))
	c.showsCursor = false
	c.scalesToFit = true
	let img: CGImage = try wait { SCScreenshotManager.captureImage(contentFilter: SCContentFilter(display: display, including: mine), configuration: c, completionHandler: $0) }
	return rectDict(r).merging(["png": try png(img), "iw": img.width, "ih": img.height]) { $1 }
}

// ---------- mouse and keyboard ----------
let source = CGEventSource(stateID: .privateState) // your own held keys do not mix in
func mouse(_ t: CGEventType, _ p: CGPoint, _ b: CGMouseButton = .left, clicks: Int = 1) {
	let e = CGEvent(mouseEventSource: source, mouseType: t, mouseCursorPosition: p, mouseButton: b)
	if t != .mouseMoved { e?.setIntegerValueField(.mouseEventClickState, value: Int64(clicks)) }
	e?.flags = []
	e?.post(tap: .cghidEventTap)
}
func click(_ p: CGPoint, _ button: String, _ double: Bool) {
	mouse(.mouseMoved, p)
	usleep(60_000)
	let (down, up, b): (CGEventType, CGEventType, CGMouseButton) = button == "right" ? (.rightMouseDown, .rightMouseUp, .right) : button == "middle" ? (.otherMouseDown, .otherMouseUp, .center) : (.leftMouseDown, .leftMouseUp, .left)
	for n in 1...(double ? 2 : 1) {
		mouse(down, p, b, clicks: n)
		usleep(30_000)
		mouse(up, p, b, clicks: n)
		usleep(50_000)
	}
}
func drag(_ a: CGPoint, _ b: CGPoint) {
	mouse(.mouseMoved, a)
	usleep(60_000)
	mouse(.leftMouseDown, a)
	usleep(100_000)
	for i in 1...15 {
		let t = Double(i) / 15
		mouse(.leftMouseDragged, CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t))
		usleep(20_000)
	}
	usleep(80_000)
	mouse(.leftMouseUp, b)
}
func scroll(_ p: CGPoint, _ notches: Int) {
	mouse(.mouseMoved, p)
	usleep(50_000)
	for _ in 0..<abs(notches) {
		let e = CGEvent(scrollWheelEvent2Source: source, units: .line, wheelCount: 1, wheel1: notches > 0 ? -3 : 3, wheel2: 0, wheel3: 0)
		e?.location = p
		e?.flags = []
		e?.post(tap: .cghidEventTap)
		usleep(15_000)
	}
}
func key(_ code: CGKeyCode, _ flags: CGEventFlags = []) {
	for down in [true, false] {
		let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
		e?.flags = flags
		e?.post(tap: .cghidEventTap)
		usleep(15_000)
	}
}
/// While a password field is active, macOS hides keys from other programs. Passwords are the user's to type.
func noPassword() throws {
	if IsSecureEventInputEnabled() { throw fail("A password field is active on this Mac, so nothing was typed. Ask the user to type passwords themselves.") }
}
func type(_ text: String) throws {
	var run: [UniChar] = []
	func flush() {
		if run.isEmpty { return }
		for down in [true, false] {
			let e = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)
			e?.flags = []
			e?.keyboardSetUnicodeString(stringLength: run.count, unicodeString: run)
			e?.post(tap: .cghidEventTap)
		}
		run = []
		usleep(12_000)
	}
	for ch in text.replacingOccurrences(of: "\r\n", with: "\n") {
		if ch == "\n" || ch == "\t" {
			flush()
			key(ch == "\n" ? 36 : 48)
			try noPassword()
		} else {
			let u = Array(String(ch).utf16)
			if run.count + u.count > 16 { flush(); try noPassword() }
			run += u
		}
	}
	flush()
}
let named: [String: CGKeyCode] = ["enter": 36, "return": 36, "tab": 48, "space": 49, "esc": 53, "escape": 53, "backspace": 51, "delete": 51, "forwarddelete": 117, "del": 117, "home": 115, "end": 119, "pageup": 116, "pagedown": 121, "left": 123, "right": 124, "down": 125, "up": 126, "arrowleft": 123, "arrowright": 124, "arrowdown": 125, "arrowup": 126, "plus": 0, "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111]
let mods: [String: CGEventFlags] = ["cmd": .maskCommand, "shift": .maskShift, "alt": .maskAlternate, "ctrl": .maskControl]
/// The key that writes a character on the current keyboard layout (on a German one, z and y are swapped).
func keyFor(_ ch: String) -> (CGKeyCode, CGEventFlags)? {
	for src in [TISCopyCurrentKeyboardLayoutInputSource(), TISCopyCurrentASCIICapableKeyboardLayoutInputSource()] {
		guard let s = src?.takeRetainedValue(), let p = TISGetInputSourceProperty(s, kTISPropertyUnicodeKeyLayoutData) else { continue }
		let data = Unmanaged<CFData>.fromOpaque(p).takeUnretainedValue() as Data
		for (state, flags): (UInt32, CGEventFlags) in [(0, []), (UInt32(shiftKey >> 8), .maskShift), (UInt32(optionKey >> 8), .maskAlternate)] {
			for code in 0..<UInt16(127) {
				var dead: UInt32 = 0, n = 0
				var chars = [UniChar](repeating: 0, count: 4)
				let ok = data.withUnsafeBytes { UCKeyTranslate($0.bindMemory(to: UCKeyboardLayout.self).baseAddress!, code, UInt16(kUCKeyActionDown), state, UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, 4, &n, &chars) }
				if ok == noErr, n > 0, String(utf16CodeUnits: chars, count: n) == ch { return (code, flags) }
			}
		}
	}
	return nil
}
func keys(_ combo: String, dry: Bool) throws -> Any {
	var flags: CGEventFlags = [], code: CGKeyCode?
	for p in combo.lowercased().split(separator: "+").map(String.init) {
		if let m = mods[p] { flags.insert(m); continue }
		if code != nil { throw fail("Only one key at a time, with cmd, shift, alt or ctrl.") }
		if p != "plus", let c = named[p] { code = c; continue }
		guard let (c, extra) = keyFor(p == "plus" ? "+" : p) else { throw fail("Unknown key \(p)") }
		code = c
		flags.formUnion(extra)
	}
	guard let code else { throw fail("Say which key goes with the modifiers.") }
	if dry { return ["code": Int(code), "flags": flags.rawValue] as Dict }
	try noPassword()
	key(code, flags)
	return NSNull()
}

// ---------- starting apps ----------
func findApp(_ spec: String) throws -> Dict {
	let ws = NSWorkspace.shared, fm = FileManager.default
	let path = (spec as NSString).expandingTildeInPath
	var url: URL?
	if path.hasPrefix("/") {
		guard path.hasSuffix(".app"), fm.fileExists(atPath: path) else { throw fail("There is no app at \(spec). Give the .app itself; start other programs with your shell and pick their window with desktop_focus.") }
		url = URL(fileURLWithPath: path)
	} else {
		let want = (spec.hasSuffix(".app") ? String(spec.dropLast(4)) : spec).lowercased()
		url = spec.contains(".") ? ws.urlForApplication(withBundleIdentifier: spec) : nil
		if url == nil { url = ws.runningApplications.first { $0.activationPolicy == .regular && $0.localizedName?.lowercased() == want }?.bundleURL }
		let dirs = ["/Applications", "/System/Applications", "/System/Applications/Utilities", "/Applications/Utilities", NSHomeDirectory() + "/Applications"]
		for d in dirs where url == nil {
			for f in (try? fm.contentsOfDirectory(atPath: d)) ?? [] where f.hasSuffix(".app") {
				let full = d + "/" + f
				if f.dropLast(4).lowercased() == want || fm.displayName(atPath: full).lowercased().replacingOccurrences(of: ".app", with: "") == want { url = URL(fileURLWithPath: full); break }
			}
		}
	}
	guard let u = url?.resolvingSymlinksInPath(), let b = Bundle(url: u) else { throw fail("No app called \"\(spec)\" was found.") }
	return ["path": u.path, "name": fm.displayName(atPath: u.path).replacingOccurrences(of: ".app", with: ""), "key": (b.bundleIdentifier ?? b.executablePath ?? u.path).lowercased()]
}
func launch(_ path: String, _ args: String) throws -> Dict {
	let c = NSWorkspace.OpenConfiguration()
	c.promptsUserIfNeeded = false
	c.addsToRecentItems = false
	let u = URL(fileURLWithPath: path)
	let file = (args.trimmingCharacters(in: CharacterSet(charactersIn: " \"'")) as NSString).expandingTildeInPath
	let doc = file.hasPrefix("/") && FileManager.default.fileExists(atPath: file)
	if !doc { c.arguments = args.split(separator: " ").map(String.init) }
	var pid: pid_t = 0, err: String?, done = false
	let end = { (a: NSRunningApplication?, e: Error?) in DispatchQueue.main.async { pid = a?.processIdentifier ?? 0; err = e?.localizedDescription; done = true } }
	if doc { NSWorkspace.shared.open([URL(fileURLWithPath: file)], withApplicationAt: u, configuration: c, completionHandler: end) } else { NSWorkspace.shared.openApplication(at: u, configuration: c, completionHandler: end) }
	for _ in 0..<150 where !done { pump(0.1) }
	if let err { throw fail(err) }
	if !done { throw fail("The app did not start in time.") }
	return ["pid": Int(pid)]
}

// ---------- commands ----------
func status() -> Dict { ["ax": AXIsProcessTrusted(), "screen": CGPreflightScreenCaptureAccess()] }
func handle(_ c: Dict) throws -> Any {
	let p = CGPoint(x: num(c, "x"), y: num(c, "y"))
	let pid = pid_t(num(c, "pid"))
	switch str(c, "op") {
	case "status": return status()
	case "request": // macOS shows its own question, and lists the app in System Settings
		if str(c, "what") == "screen" { CGRequestScreenCaptureAccess() } else { AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary) }
		return status()
	case "windows": return listWindows()
	case "fg": return front()
	case "rootAt": return rootAt(p)
	case "focus": return try focus(Int(num(c, "hwnd")))
	case "pidRect": return appArea(pid).map(rectDict) ?? NSNull()
	case "elements": return listElements(pid, Int(num(c, "max", 250)))
	case "element": return try elementPoint(str(c, "eid"))
	case "click": click(p, str(c, "button"), yes(c, "double"))
	case "drag": drag(p, CGPoint(x: num(c, "x2"), y: num(c, "y2")))
	case "scroll": scroll(p, Int(num(c, "dy")))
	case "type":
		try noPassword()
		try type(str(c, "text"))
	case "keys": return try keys(str(c, "combo"), dry: yes(c, "dry"))
	case "resolve": return try findApp(str(c, "file"))
	case "launch": return try launch(str(c, "file"), str(c, "args"))
	default: throw fail("unknown op \(str(c, "op"))")
	}
	return NSNull()
}
/// Through the run loop and not the main queue, which would hold back its own work while a command waits for an app.
func onMain(_ work: @escaping () -> Void) {
	let s = DispatchSemaphore(value: 0)
	CFRunLoopPerformBlock(CFRunLoopGetMain(), CFRunLoopMode.commonModes.rawValue) { work(); s.signal() }
	CFRunLoopWakeUp(CFRunLoopGetMain())
	s.wait()
}
func write(_ d: Dict) {
	guard var data = try? JSONSerialization.data(withJSONObject: d) else { return }
	data.append(10)
	FileHandle.standardOutput.write(data)
}

@main struct Helper {
	static func main() {
		// Commands arrive on their own thread and run on the main one, whose run loop keeps "which app is in front" fresh.
		Thread.detachNewThread {
			write(["ready": true])
			while let line = readLine() {
				guard let c = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? Dict else { continue }
				let id = c["id"] ?? NSNull()
				do {
					var r: Result<Any, Error> = .success(NSNull())
					if str(c, "op") == "shot" { r = Result { try shot(CGRect(x: num(c, "x"), y: num(c, "y"), width: num(c, "w"), height: num(c, "h")), pid_t(num(c, "pid")), num(c, "maxW", 1280)) } } else { onMain { r = Result { try handle(c) } } }
					write(["id": id, "ok": true, "result": try r.get()])
				} catch {
					write(["id": id, "ok": false, "error": (error as? Failure)?.text ?? error.localizedDescription])
				}
			}
			exit(0)
		}
		while true { RunLoop.main.run(until: .distantFuture) }
	}
}
