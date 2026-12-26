// Windows helper for Giverny's computer-use tools. PowerShell compiles it (Add-Type) and calls
// DesktopHelper.Run(), which reads one JSON command per line on stdin and writes one JSON reply per line.
// It only does what server/desktop.js asks; every approval and safety check lives there.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

public static class DesktopHelper
{
	// ---------- Win32 ----------
	[DllImport("user32.dll")] static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);
	[DllImport("user32.dll")] static extern bool SetProcessDPIAware();
	[DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
	[DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
	[DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
	[DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
	[DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
	[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
	[DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
	[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
	[DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
	[DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder sb, int max);
	[DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
	[DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
	[DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
	[DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
	[DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
	[DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
	[DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
	[DllImport("user32.dll")] static extern short VkKeyScan(char c);
	[DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
	delegate bool EnumProc(IntPtr h, IntPtr l);
	[DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
	[DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc f, IntPtr l);
	[DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
	[DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);

	[StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
	[StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
	[StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public int mouseData; public uint flags, time; public IntPtr extra; }
	[StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
	[StructLayout(LayoutKind.Sequential)] struct HARDWAREINPUT { public uint msg; public ushort lo, hi; }
	[StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public HARDWAREINPUT hi; }
	[StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }

	const uint MOUSE_LDOWN = 0x2, MOUSE_LUP = 0x4, MOUSE_RDOWN = 0x8, MOUSE_RUP = 0x10, MOUSE_MDOWN = 0x20, MOUSE_MUP = 0x40, MOUSE_WHEEL = 0x800;
	const uint KEY_EXT = 0x1, KEY_UP = 0x2, KEY_UNICODE = 0x4;

	static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
	static readonly Dictionary<string, AutomationElement> Elements = new Dictionary<string, AutomationElement>();
	static int nextElement = 1;

	public static void Run()
	{
		try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { try { SetProcessDPIAware(); } catch { } }
		var stdin = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
		var stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
		stdout.WriteLine("{\"ready\":true}");
		string line;
		while ((line = stdin.ReadLine()) != null)
		{
			if (line.Trim().Length == 0) continue;
			object id = null;
			string reply;
			try
			{
				var cmd = Json.Deserialize<Dictionary<string, object>>(line);
				cmd.TryGetValue("id", out id);
				var result = Handle(cmd);
				reply = Json.Serialize(new Dictionary<string, object> { { "id", id }, { "ok", true }, { "result", result } });
			}
			catch (Exception e)
			{
				reply = Json.Serialize(new Dictionary<string, object> { { "id", id }, { "ok", false }, { "error", e.Message } });
			}
			stdout.WriteLine(reply);
		}
	}

	static int I(Dictionary<string, object> c, string k, int d = 0) { object v; return c.TryGetValue(k, out v) && v != null ? Convert.ToInt32(Math.Round(Convert.ToDouble(v))) : d; }
	static string S(Dictionary<string, object> c, string k) { object v; return c.TryGetValue(k, out v) && v != null ? Convert.ToString(v) : ""; }
	static bool B(Dictionary<string, object> c, string k) { object v; return c.TryGetValue(k, out v) && v is bool && (bool)v; }

	static object Handle(Dictionary<string, object> c)
	{
		switch (S(c, "op"))
		{
			case "windows": return ListWindows();
			case "fg": return Info(GetForegroundWindow());
			case "rootAt": return Info(RootAt(I(c, "x"), I(c, "y")));
			case "focus": return Focus(new IntPtr(Convert.ToInt64(c["hwnd"])));
			case "pidRect": return PidRect(I(c, "pid"));
			case "shot": return Shot(I(c, "x"), I(c, "y"), I(c, "w"), I(c, "h"), I(c, "maxW", 1280));
			case "elements": return ListElements(I(c, "pid"), I(c, "max", 250));
			case "element": return ElementPoint(S(c, "eid"));
			case "click": Click(I(c, "x"), I(c, "y"), S(c, "button"), B(c, "double")); return null;
			case "move": SetCursorPos(I(c, "x"), I(c, "y")); return null;
			case "drag": Drag(I(c, "x"), I(c, "y"), I(c, "x2"), I(c, "y2")); return null;
			case "scroll": Scroll(I(c, "x"), I(c, "y"), I(c, "dy")); return null;
			case "type": TypeText(S(c, "text")); return null;
			case "keys": Keys(S(c, "combo")); return null;
			case "launch": return Launch(S(c, "file"), S(c, "args"));
			case "screen": return new Dictionary<string, object> { { "w", GetSystemMetrics(0) }, { "h", GetSystemMetrics(1) } };
		}
		throw new Exception("unknown op " + S(c, "op"));
	}

	// ---------- windows ----------
	static string Text(IntPtr h) { var sb = new StringBuilder(512); GetWindowText(h, sb, 512); return sb.ToString(); }
	static string Cls(IntPtr h) { var sb = new StringBuilder(256); GetClassName(h, sb, 256); return sb.ToString(); }
	static bool Cloaked(IntPtr h) { int v; return DwmGetWindowAttribute(h, 14, out v, 4) == 0 && v != 0; }
	static RECT Rect(IntPtr h)
	{
		RECT r;
		if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0) GetWindowRect(h, out r);
		return r;
	}
	// The process that really owns a window. UWP apps sit in an ApplicationFrameHost frame whose child
	// CoreWindow belongs to the app itself.
	static uint RealPid(IntPtr h)
	{
		uint pid;
		GetWindowThreadProcessId(h, out pid);
		if (Cls(h) != "ApplicationFrameWindow") return pid;
		uint found = 0;
		EnumChildWindows(h, (c, l) => { uint p; GetWindowThreadProcessId(c, out p); if (p != pid) { found = p; return false; } return true; }, IntPtr.Zero);
		return found != 0 ? found : pid;
	}
	static string ExeOf(uint pid)
	{
		try { return Process.GetProcessById((int)pid).ProcessName; } catch { return ""; }
	}
	static Dictionary<string, object> Info(IntPtr h)
	{
		if (h == IntPtr.Zero) return null;
		var root = GetAncestor(h, 3); // GA_ROOTOWNER
		if (root != IntPtr.Zero) h = root;
		var r = Rect(h);
		uint pid = RealPid(h);
		return new Dictionary<string, object> {
			{ "hwnd", h.ToInt64() }, { "title", Text(h) }, { "pid", pid }, { "exe", ExeOf(pid) }, { "cls", Cls(h) },
			{ "x", r.L }, { "y", r.T }, { "w", r.R - r.L }, { "h", r.B - r.T }, { "minimized", IsIconic(h) },
		};
	}
	static List<object> ListWindows()
	{
		var list = new List<object>();
		var fg = GetForegroundWindow();
		EnumWindows((h, l) =>
		{
			if (!IsWindowVisible(h) || Cloaked(h) || GetWindow(h, 4) != IntPtr.Zero) return true; // skip owned popups
			var t = Text(h);
			if (t.Length == 0) return true;
			var r = Rect(h);
			if (r.R - r.L < 50 || r.B - r.T < 30) return true;
			var i = Info(h);
			i["focused"] = h == fg;
			list.Add(i);
			return true;
		}, IntPtr.Zero);
		return list;
	}
	static IntPtr RootAt(int x, int y)
	{
		var h = WindowFromPoint(new POINT { X = x, Y = y });
		return h == IntPtr.Zero ? IntPtr.Zero : GetAncestor(h, 3);
	}
	static object Focus(IntPtr h)
	{
		if (!IsWindow(h)) throw new Exception("That window is gone.");
		if (IsIconic(h)) ShowWindow(h, 9); // SW_RESTORE
		var fg = GetForegroundWindow();
		uint dummy;
		uint fgThread = GetWindowThreadProcessId(fg, out dummy), me = GetCurrentThreadId();
		bool attached = fgThread != me && AttachThreadInput(me, fgThread, true);
		BringWindowToTop(h);
		SetForegroundWindow(h);
		if (attached) AttachThreadInput(me, fgThread, false);
		if (GetForegroundWindow() != h)
		{
			// Windows only lets a process take focus right after input; a lone Alt tap counts.
			KeyEvent(0x12, false); KeyEvent(0x12, true);
			SetForegroundWindow(h);
		}
		Thread.Sleep(150);
		return Info(GetForegroundWindow());
	}
	// The area covering every visible top-level window of a process (its main window and dialogs).
	static object PidRect(int pid)
	{
		int l = int.MaxValue, t = int.MaxValue, r = int.MinValue, b = int.MinValue;
		EnumWindows((h, x) =>
		{
			if (!IsWindowVisible(h) || Cloaked(h) || IsIconic(h) || RealPid(h) != pid) return true;
			var w = Rect(h);
			if (w.R - w.L < 20 || w.B - w.T < 20) return true;
			l = Math.Min(l, w.L); t = Math.Min(t, w.T); r = Math.Max(r, w.R); b = Math.Max(b, w.B);
			return true;
		}, IntPtr.Zero);
		if (l == int.MaxValue) return null;
		return new Dictionary<string, object> { { "x", l }, { "y", t }, { "w", r - l }, { "h", b - t } };
	}

	// ---------- screenshot ----------
	static object Shot(int x, int y, int w, int h, int maxW)
	{
		if (w <= 0 || h <= 0) { x = 0; y = 0; w = GetSystemMetrics(0); h = GetSystemMetrics(1); }
		using (var bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb))
		{
			using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
			double scale = Math.Min(1.0, Math.Min((double)maxW / w, (double)maxW / h));
			int ow = Math.Max(1, (int)Math.Round(w * scale)), oh = Math.Max(1, (int)Math.Round(h * scale));
			using (var outBmp = new Bitmap(ow, oh, PixelFormat.Format24bppRgb))
			{
				using (var g = Graphics.FromImage(outBmp))
				{
					g.InterpolationMode = InterpolationMode.HighQualityBicubic;
					g.PixelOffsetMode = PixelOffsetMode.HighQuality;
					g.DrawImage(bmp, 0, 0, ow, oh);
				}
				using (var ms = new MemoryStream())
				{
					outBmp.Save(ms, ImageFormat.Png);
					return new Dictionary<string, object> { { "png", Convert.ToBase64String(ms.ToArray()) }, { "x", x }, { "y", y }, { "w", w }, { "h", h }, { "iw", ow }, { "ih", oh } };
				}
			}
		}
	}

	// ---------- UI Automation: controls by name ----------
	static readonly HashSet<string> Useful = new HashSet<string> { "Button", "CheckBox", "ComboBox", "Edit", "Hyperlink", "ListItem", "MenuItem", "RadioButton", "Slider", "Spinner", "SplitButton", "TabItem", "TreeItem", "DataItem", "Document", "Text", "MenuBar", "Menu", "List", "Tree", "Tab", "Window", "ToolBar" };
	static object ListElements(int pid, int max)
	{
		Elements.Clear();
		var outList = new List<object>();
		var sw = Stopwatch.StartNew();
		var roots = new List<IntPtr>();
		EnumWindows((h, l) => { if (IsWindowVisible(h) && !Cloaked(h) && !IsIconic(h) && RealPid(h) == pid) roots.Add(h); return true; }, IntPtr.Zero);
		var walker = TreeWalker.ControlViewWalker;
		var seen = new HashSet<string>(); // a dialog shows up under its own window and its owner's
		foreach (var h in roots)
		{
			AutomationElement root;
			try { root = AutomationElement.FromHandle(h); } catch { continue; }
			var stack = new Stack<KeyValuePair<AutomationElement, int>>();
			stack.Push(new KeyValuePair<AutomationElement, int>(root, 0));
			while (stack.Count > 0 && outList.Count < max && sw.ElapsedMilliseconds < 6000)
			{
				var kv = stack.Pop();
				var e = kv.Key;
				try
				{
					var cur = e.Current;
					var type = cur.ControlType.ProgrammaticName.Replace("ControlType.", "");
					var b = cur.BoundingRectangle;
					bool visible = !cur.IsOffscreen && !b.IsEmpty && b.Width > 1 && b.Height > 1;
					string name = (cur.Name ?? "").Trim();
					string value = "";
					if (type == "Edit" || type == "ComboBox" || type == "Document")
					{
						object vp;
						if (e.TryGetCurrentPattern(ValuePattern.Pattern, out vp)) value = ((ValuePattern)vp).Current.Value ?? "";
					}
					if (visible && Useful.Contains(type) && (name.Length > 0 || value.Length > 0 || type == "Edit" || type == "Button") && kv.Value > 0
						&& seen.Add(type + "|" + name + "|" + (int)b.X + "|" + (int)b.Y))
					{
						string eid = "e" + (nextElement++);
						Elements[eid] = e;
						outList.Add(new Dictionary<string, object> {
							{ "id", eid }, { "type", type }, { "name", Trim(name, 80) }, { "value", Trim(value, 80) }, { "enabled", cur.IsEnabled },
							{ "x", (int)(b.X + b.Width / 2) }, { "y", (int)(b.Y + b.Height / 2) },
						});
					}
					if (kv.Value < 30 && (visible || kv.Value == 0))
					{
						var kids = new List<AutomationElement>();
						var ch = walker.GetFirstChild(e);
						while (ch != null && kids.Count < 400) { kids.Add(ch); ch = walker.GetNextSibling(ch); }
						for (int i = kids.Count - 1; i >= 0; i--) stack.Push(new KeyValuePair<AutomationElement, int>(kids[i], kv.Value + 1));
					}
				}
				catch { }
			}
		}
		return new Dictionary<string, object> { { "elements", outList }, { "truncated", outList.Count >= max || sw.ElapsedMilliseconds >= 6000 } };
	}
	static string Trim(string s, int n) { s = s.Replace("\r", " ").Replace("\n", " "); return s.Length > n ? s.Substring(0, n) + "…" : s; }
	static object ElementPoint(string eid)
	{
		AutomationElement e;
		if (!Elements.TryGetValue(eid, out e)) throw new Exception("Unknown element " + eid + ". List the controls again with desktop_elements.");
		var cur = e.Current;
		var b = cur.BoundingRectangle;
		if (cur.IsOffscreen || b.IsEmpty) throw new Exception("That control is not visible any more. List the controls again.");
		return new Dictionary<string, object> { { "x", (int)(b.X + b.Width / 2) }, { "y", (int)(b.Y + b.Height / 2) }, { "name", cur.Name ?? "" }, { "type", cur.ControlType.ProgrammaticName.Replace("ControlType.", "") } };
	}

	// ---------- input ----------
	static void Send(params INPUT[] inputs) { SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))); }
	static INPUT Mouse(uint flags, int data = 0) { return new INPUT { type = 0, u = new INPUTUNION { mi = new MOUSEINPUT { flags = flags, mouseData = data } } }; }
	static INPUT Key(ushort vk, bool up, bool ext = false) { return new INPUT { type = 1, u = new INPUTUNION { ki = new KEYBDINPUT { vk = vk, flags = (up ? KEY_UP : 0) | (ext ? KEY_EXT : 0) } } }; }
	static void KeyEvent(ushort vk, bool up) { Send(Key(vk, up)); }
	static void Click(int x, int y, string button, bool dbl)
	{
		SetCursorPos(x, y);
		Thread.Sleep(40);
		uint down = MOUSE_LDOWN, up = MOUSE_LUP;
		if (button == "right") { down = MOUSE_RDOWN; up = MOUSE_RUP; }
		else if (button == "middle") { down = MOUSE_MDOWN; up = MOUSE_MUP; }
		Send(Mouse(down), Mouse(up));
		if (dbl) { Thread.Sleep(60); Send(Mouse(down), Mouse(up)); }
	}
	static void Drag(int x, int y, int x2, int y2)
	{
		SetCursorPos(x, y); Thread.Sleep(60);
		Send(Mouse(MOUSE_LDOWN)); Thread.Sleep(80);
		for (int i = 1; i <= 12; i++) { SetCursorPos(x + (x2 - x) * i / 12, y + (y2 - y) * i / 12); Thread.Sleep(20); }
		Thread.Sleep(60);
		Send(Mouse(MOUSE_LUP));
	}
	static void Scroll(int x, int y, int notches)
	{
		SetCursorPos(x, y); Thread.Sleep(40);
		Send(Mouse(MOUSE_WHEEL, -120 * notches));
	}
	static void TypeText(string text)
	{
		var batch = new List<INPUT>();
		foreach (char ch in text)
		{
			if (ch == '\r') continue;
			if (ch == '\n') { batch.Add(Key(0x0D, false)); batch.Add(Key(0x0D, true)); }
			else if (ch == '\t') { batch.Add(Key(0x09, false)); batch.Add(Key(0x09, true)); }
			else
			{
				batch.Add(new INPUT { type = 1, u = new INPUTUNION { ki = new KEYBDINPUT { scan = ch, flags = KEY_UNICODE } } });
				batch.Add(new INPUT { type = 1, u = new INPUTUNION { ki = new KEYBDINPUT { scan = ch, flags = KEY_UNICODE | KEY_UP } } });
			}
			if (batch.Count >= 40) { Send(batch.ToArray()); batch.Clear(); Thread.Sleep(15); }
		}
		if (batch.Count > 0) Send(batch.ToArray());
	}
	static readonly Dictionary<string, ushort> Named = new Dictionary<string, ushort> {
		{"ctrl",0x11},{"control",0x11},{"shift",0x10},{"alt",0x12},{"win",0x5B},{"enter",0x0D},{"return",0x0D},{"tab",0x09},{"esc",0x1B},{"escape",0x1B},
		{"backspace",0x08},{"delete",0x2E},{"del",0x2E},{"insert",0x2D},{"home",0x24},{"end",0x23},{"pageup",0x21},{"pagedown",0x22},
		{"up",0x26},{"down",0x28},{"left",0x25},{"right",0x27},{"arrowup",0x26},{"arrowdown",0x28},{"arrowleft",0x25},{"arrowright",0x27},
		{"space",0x20},{"menu",0x5D},{"apps",0x5D},{"printscreen",0x2C},
	};
	static readonly HashSet<ushort> Extended = new HashSet<ushort> { 0x2E, 0x2D, 0x24, 0x23, 0x21, 0x22, 0x26, 0x28, 0x25, 0x27, 0x5B, 0x5D };
	static void Keys(string combo)
	{
		var parts = combo.ToLowerInvariant().Replace(" ", "").Split('+');
		var vks = new List<ushort>();
		int fn;
		foreach (var p in parts)
		{
			if (p.Length == 0) continue;
			ushort vk;
			if (Named.TryGetValue(p, out vk)) vks.Add(vk);
			else if (p.Length > 1 && p[0] == 'f' && int.TryParse(p.Substring(1), out fn) && fn >= 1 && fn <= 24) vks.Add((ushort)(0x70 + fn - 1));
			else if (p.Length == 1) { short s = VkKeyScan(p[0]); if (s == -1) throw new Exception("Unknown key " + p); vks.Add((ushort)(s & 0xFF)); }
			else throw new Exception("Unknown key " + p);
		}
		var down = new List<INPUT>();
		foreach (var vk in vks) down.Add(Key(vk, false, Extended.Contains(vk)));
		Send(down.ToArray());
		Thread.Sleep(30);
		var up = new List<INPUT>();
		for (int i = vks.Count - 1; i >= 0; i--) up.Add(Key(vks[i], true, Extended.Contains(vks[i])));
		Send(up.ToArray());
	}
	static object Launch(string file, string args)
	{
		var p = Process.Start(new ProcessStartInfo(file, args ?? "") { UseShellExecute = true });
		return new Dictionary<string, object> { { "pid", p == null ? 0 : p.Id } };
	}
}
