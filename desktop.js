// John's desktop window. The page and server are the same ones `npm run web` uses.
import { app, BrowserWindow, Menu, dialog, session, shell } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ICON = path.join(HERE, "art", "john.ico");
const ID = "john.assistant";
try { process.loadEnvFile(path.join(HERE, ".env")); } catch { /* optional file */ }

app.setName("John");
app.setAppUserModelId(ID);
let win;

const placeFile = () => path.join(app.getPath("userData"), "window.json");
function savedPlace() { try { return JSON.parse(readFileSync(placeFile(), "utf8")); } catch { return {}; } }

async function open() {
  const { start } = await import("./server.js");
  const origin = `http://localhost:${await start(4327, true)}`;

  // John needs no camera, location or notifications.
  session.defaultSession.setPermissionRequestHandler((_wc, _what, answer) => answer(false));
  Menu.setApplicationMenu(null);

  const { bounds, maximized } = savedPlace();
  win = new BrowserWindow({ width: 1040, height: 700, ...bounds, minWidth: 360, minHeight: 520, title: "John", icon: ICON, backgroundColor: "#cfe3ea", show: false,
    webPreferences: { backgroundThrottling: false } }); // keep going while covered or minimised
  // The page changes its title while a permission card is waiting.
  win.on("page-title-updated", (_e, title) => win.flashFrame(title !== "John" && !win.isFocused()));
  // Lets Windows pin John himself to the taskbar rather than a bare Electron.
  if (process.platform === "win32") win.setAppDetails({ appId: ID, appIconPath: ICON, relaunchDisplayName: "John", relaunchCommand: `"${process.execPath}" "${HERE}"` });
  if (maximized) win.maximize();
  win.once("ready-to-show", () => win.show());
  win.on("close", () => { try { writeFileSync(placeFile(), JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() })); } catch { /* not worth stopping for */ } });

  const wc = win.webContents;
  wc.on("will-navigate", (e) => { if (new URL(e.url).origin !== origin) e.preventDefault(); });
  wc.setWindowOpenHandler(({ url }) => { if (url.startsWith("https://")) shell.openExternal(url); return { action: "deny" }; });
  // The menu bar is gone, so give text fields a normal right-click menu.
  wc.on("context-menu", (_e, p) => {
    if (p.isEditable) Menu.buildFromTemplate([{ role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }]).popup();
    else if (p.selectionText) Menu.buildFromTemplate([{ role: "copy" }]).popup();
  });
  await win.loadURL(origin);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on("window-all-closed", () => app.quit());
  app.whenReady().then(open).catch((e) => { dialog.showErrorBox("John couldn't start", String(e?.message ?? e)); app.quit(); });
}
