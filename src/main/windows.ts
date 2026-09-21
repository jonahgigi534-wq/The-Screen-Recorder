import { BrowserWindow, Display, app, screen } from "electron";
import path from "node:path";
import type { RegionRect } from "../shared/types";

const preloadPath = () => path.join(__dirname, "../preload/preload.js");
const page = (name: string) => path.join(__dirname, "../renderer", name, "index.html");

// ---------------------------------------------------------------- launcher

let launcher: BrowserWindow | null = null;

export function getLauncher(): BrowserWindow {
  if (launcher && !launcher.isDestroyed()) return launcher;
  launcher = new BrowserWindow({
    width: 980,
    height: 680,
    minWidth: 840,
    minHeight: 560,
    frame: false,
    show: false,
    backgroundColor: "#F6F3EE",
    icon: path.join(app.getAppPath(), "assets", "icon.ico"),
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false, // the recorder engine lives here while hidden
    },
  });
  launcher.setMenuBarVisibility(false);
  launcher.loadFile(page("launcher"));
  launcher.once("ready-to-show", () => launcher?.show());
  // Closing the launcher keeps the app alive in the tray (Loom-style).
  launcher.on("close", (e) => {
    if (!quitting) {
      e.preventDefault();
      launcher?.hide();
    }
  });
  launcher.on("closed", () => (launcher = null));
  return launcher;
}

export function launcherIfAlive(): BrowserWindow | null {
  return launcher && !launcher.isDestroyed() ? launcher : null;
}

let quitting = false;
export function markQuitting(): void {
  quitting = true;
}

export function sendToLauncher(channel: string, ...args: unknown[]): void {
  const w = launcherIfAlive();
  if (w) w.webContents.send(channel, ...args);
}

// ------------------------------------------------------------- overlays

function overlayBase(opts: Electron.BrowserWindowConstructorOptions): BrowserWindow {
  return new BrowserWindow({
    frame: false,
    transparent: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    ...opts,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      ...(opts.webPreferences ?? {}),
    },
  });
}

export let controlBar: BrowserWindow | null = null;

export function createControlBar(display: Display, query: Record<string, string>): BrowserWindow {
  closeControlBar();
  const width = 460;
  const height = 66;
  const wa = display.workArea;
  controlBar = overlayBase({
    width,
    height,
    x: Math.round(wa.x + wa.width / 2 - width / 2),
    y: Math.round(wa.y + wa.height - height - 18),
    focusable: true,
  });
  controlBar.setAlwaysOnTop(true, "screen-saver");
  controlBar.setContentProtection(true); // never appears in the recording
  controlBar.loadFile(page("controlbar"), { query });
  controlBar.on("closed", () => (controlBar = null));
  return controlBar;
}

export function showControlBar(): void {
  if (controlBar && !controlBar.isDestroyed()) controlBar.showInactive();
}

export function closeControlBar(): void {
  if (controlBar && !controlBar.isDestroyed()) controlBar.destroy();
  controlBar = null;
}

export function sendToControlBar(channel: string, ...args: unknown[]): void {
  if (controlBar && !controlBar.isDestroyed()) controlBar.webContents.send(channel, ...args);
}

// Webcam bubble - intentionally NOT content-protected so it shows up in the
// recording, exactly like Loom's camera bubble.
export let bubble: BrowserWindow | null = null;

export function createBubble(
  display: Display,
  cameraDeviceId: string,
  size = 224,
  pos?: { x: number; y: number },
): BrowserWindow {
  closeBubble();
  const wa = display.workArea;
  bubble = overlayBase({
    width: size,
    height: size,
    x: pos ? Math.round(pos.x) : wa.x + 24,
    y: pos ? Math.round(pos.y) : wa.y + wa.height - size - 24,
    focusable: true,
  });
  bubble.setAlwaysOnTop(true, "screen-saver");
  bubble.loadFile(page("bubble"), { query: { deviceId: cameraDeviceId } });
  bubble.once("ready-to-show", () => bubble?.showInactive());
  bubble.on("closed", () => (bubble = null));
  return bubble;
}

export function resizeBubble(size: number): void {
  if (!bubble || bubble.isDestroyed()) return;
  const clamped = Math.round(Math.min(480, Math.max(140, size)));
  const b = bubble.getBounds();
  // grow/shrink from the bottom-left corner so it stays anchored
  bubble.setBounds({ x: b.x, y: b.y + b.height - clamped, width: clamped, height: clamped });
}

export function setBubbleVisible(visible: boolean): void {
  if (!bubble || bubble.isDestroyed()) return;
  if (visible) bubble.showInactive();
  else bubble.hide();
}

export function closeBubble(): void {
  if (bubble && !bubble.isDestroyed()) bubble.destroy();
  bubble = null;
}

// Region selection overlay (interactive, pre-recording)
let regionOverlay: BrowserWindow | null = null;

export function createRegionOverlay(display: Display): BrowserWindow {
  closeRegionOverlay();
  regionOverlay = overlayBase({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    focusable: true,
    alwaysOnTop: true,
  });
  regionOverlay.setAlwaysOnTop(true, "screen-saver");
  regionOverlay.loadFile(page("region"));
  regionOverlay.once("ready-to-show", () => {
    regionOverlay?.show();
    regionOverlay?.focus();
  });
  regionOverlay.on("closed", () => (regionOverlay = null));
  return regionOverlay;
}

export function closeRegionOverlay(): void {
  if (regionOverlay && !regionOverlay.isDestroyed()) regionOverlay.destroy();
  regionOverlay = null;
}

// Passive border drawn around the region while recording (click-through,
// excluded from capture).
let borderOverlay: BrowserWindow | null = null;

export function createBorderOverlay(display: Display, rect: RegionRect): void {
  closeBorderOverlay();
  borderOverlay = overlayBase({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    focusable: false,
  });
  borderOverlay.setAlwaysOnTop(true, "screen-saver");
  borderOverlay.setIgnoreMouseEvents(true);
  borderOverlay.setContentProtection(true);
  borderOverlay.loadFile(page("region"), {
    query: {
      passive: "1",
      x: String(rect.x),
      y: String(rect.y),
      w: String(rect.width),
      h: String(rect.height),
    },
  });
  borderOverlay.once("ready-to-show", () => borderOverlay?.showInactive());
  borderOverlay.on("closed", () => (borderOverlay = null));
}

export function closeBorderOverlay(): void {
  if (borderOverlay && !borderOverlay.isDestroyed()) borderOverlay.destroy();
  borderOverlay = null;
}

// Countdown (3-2-1)
let countdown: BrowserWindow | null = null;

export function createCountdown(display: Display): BrowserWindow {
  closeCountdown();
  const size = 280;
  const b = display.bounds;
  countdown = overlayBase({
    width: size,
    height: size,
    x: Math.round(b.x + b.width / 2 - size / 2),
    y: Math.round(b.y + b.height / 2 - size / 2),
    focusable: true,
  });
  countdown.setAlwaysOnTop(true, "screen-saver");
  countdown.setContentProtection(true);
  countdown.loadFile(page("countdown"));
  countdown.once("ready-to-show", () => {
    countdown?.show();
    countdown?.focus();
  });
  countdown.on("closed", () => (countdown = null));
  return countdown;
}

export function closeCountdown(): void {
  if (countdown && !countdown.isDestroyed()) countdown.destroy();
  countdown = null;
}

// ---------------------------------------------------------------- helpers

export function displayById(id: number | undefined): Display {
  const all = screen.getAllDisplays();
  return all.find((d) => d.id === id) ?? screen.getPrimaryDisplay();
}

export function closeAllOverlays(): void {
  closeControlBar();
  closeBubble();
  closeRegionOverlay();
  closeBorderOverlay();
  closeCountdown();
}
