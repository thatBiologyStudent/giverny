// Bridge between the UI and the desktop shell. Only these calls are exposed to the page.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
	platform: process.platform,
	setTheme: (theme) => ipcRenderer.send("theme", theme === "light" ? "light" : "dark"),
	setActivity: (busy, attention) => ipcRenderer.send("activity", { busy: !!busy, attention: !!attention }),
	focus: () => ipcRenderer.send("focus"),
	pickFolder: (defaultPath) => ipcRenderer.invoke("pick-folder", defaultPath || ""),
	pickPath: (kind, defaultPath) => ipcRenderer.invoke("pick-path", kind === "file" ? "file" : "folder", String(defaultPath || "")),
	setControl: (st) => ipcRenderer.send("desktop-control", { active: !!st?.active, armed: !!st?.armed, label: String(st?.label || "").slice(0, 120) }),
	installUpdate: (file) => ipcRenderer.invoke("install-update", String(file || "")),
	onAction: (fn) => ipcRenderer.on("action", (_e, action) => fn(String(action))),
});
