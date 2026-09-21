// Recording flow orchestration: region select → countdown → capture → process.
import { Display, app, desktopCapturer } from "electron";
import fs from "node:fs";
import path from "node:path";
import { convertToMp4 } from "./ffmpeg";
import { defaultRecordingPath, ensureMetaFor, toItem } from "./library";
import { ensureDiskSpace, ensureSaveDir, getSettings, updateSettings } from "./settings";
import * as win from "./windows";
import type {
  ControlAction,
  FlowPhase,
  RecordBeginPayload,
  RecordOptions,
  RegionRect,
  Toast,
} from "../shared/types";

type Selection = { sourceId: string; systemAudio: boolean };

let phase: FlowPhase = "idle";
let opts: RecordOptions | null = null;
let display: Display | null = null;
let region: RegionRect | null = null; // DIPs, relative to display origin
let selection: Selection | null = null;
let screenSourcePromise: Promise<string | null> | null = null;

let tmpPath: string | null = null;
let stream: fs.WriteStream | null = null;
let writeFailed = false;

let recStatus: "recording" | "paused" = "recording";
let startedAt = 0; // 0 until MediaRecorder actually starts
let accumMs = 0;
let micOn = true;
let camOn = false;
let cancelled = false;
let quitRequested = false;
let stopFallback: NodeJS.Timeout | null = null;

export function getPhase(): FlowPhase {
  return phase;
}

export function getSelection(): Selection | null {
  return selection;
}

function toast(kind: Toast["kind"], message: string): void {
  win.sendToLauncher("toast", { kind, message } satisfies Toast);
}

const phaseListeners: Array<(p: FlowPhase) => void> = [];

export function onPhaseChange(cb: (p: FlowPhase) => void): void {
  phaseListeners.push(cb);
}

function setPhase(p: FlowPhase): void {
  phase = p;
  win.sendToLauncher("flow:phase", p);
  for (const cb of phaseListeners) cb(p);
}

// ------------------------------------------------------------------ start

export async function start(options: RecordOptions): Promise<{ ok: boolean; error?: string }> {
  if (phase !== "idle") return { ok: false, error: "A recording is already in progress." };
  try {
    ensureSaveDir();
    await ensureDiskSpace(getSettings().saveDir);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    toast("error", msg);
    return { ok: false, error: msg };
  }
  opts = { ...options };
  display = win.displayById(options.displayId);
  region = null;
  cancelled = false;
  quitRequested = false;
  writeFailed = false;
  micOn = options.mic;
  camOn = options.camera;
  updateSettings({
    mic: options.mic,
    micDeviceId: options.micDeviceId,
    camera: options.camera,
    cameraDeviceId: options.cameraDeviceId,
    systemAudio: options.systemAudio,
    lastMode: options.mode,
    lastDisplayId: display.id,
  });

  if (options.mode === "window" && !options.sourceId) {
    return { ok: false, error: "Pick a window to record first." };
  }
  if (options.mode === "region") {
    setPhase("selecting-region");
    win.createRegionOverlay(display);
    return { ok: true };
  }
  proceedToCountdown();
  return { ok: true };
}

/** Full-screen quick start with last-used audio/camera options (tray + hotkey). */
export async function quickStart(): Promise<void> {
  const s = getSettings();
  await start({
    mode: "screen",
    displayId: s.lastDisplayId,
    mic: s.mic,
    micDeviceId: s.micDeviceId,
    camera: s.camera,
    cameraDeviceId: s.cameraDeviceId,
    systemAudio: s.systemAudio,
  });
}

export function onRegionSelected(rect: RegionRect): void {
  if (phase !== "selecting-region" || !display || !opts) return;
  win.closeRegionOverlay();
  if (rect.width < 40 || rect.height < 40) {
    setPhase("idle");
    toast("error", "That region is too small. Drag a larger area.");
    return;
  }
  region = rect;
  proceedToCountdown();
}

export function onRegionCancel(): void {
  if (phase !== "selecting-region") return;
  win.closeRegionOverlay();
  setPhase("idle");
}

function proceedToCountdown(): void {
  if (!opts || !display) return;
  win.launcherIfAlive()?.hide();
  if (opts.camera) {
    const size = 224;
    let pos: { x: number; y: number } | undefined;
    if (region) {
      pos = {
        x: display.bounds.x + region.x + 16,
        y: display.bounds.y + region.y + region.height - size - 16,
      };
    }
    win.createBubble(display, opts.cameraDeviceId, size, pos);
  }
  // Resolve the screen capture source while the countdown runs.
  if (opts.mode === "window") {
    screenSourcePromise = Promise.resolve(opts.sourceId ?? null);
  } else {
    const wantedId = String(display.id);
    screenSourcePromise = desktopCapturer
      .getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } })
      .then((sources) => {
        const match = sources.find((s) => s.display_id === wantedId);
        return (match ?? sources[0])?.id ?? null;
      })
      .catch(() => null);
  }
  setPhase("countdown");
  win.createCountdown(display);
}

// -------------------------------------------------------------- countdown

export async function onCountdownDone(): Promise<void> {
  if (phase !== "countdown" || !opts || !display) return;
  win.closeCountdown();
  const sourceId = await screenSourcePromise;
  if (!sourceId) {
    abort("Couldn't find the screen to record.");
    return;
  }
  selection = { sourceId, systemAudio: opts.systemAudio };

  const saveDir = getSettings().saveDir;
  tmpPath = path.join(saveDir, `.tmp-${Date.now()}.webm`);
  writeFailed = false;
  stream = fs.createWriteStream(tmpPath);
  stream.on("error", () => {
    writeFailed = true;
    control("stop");
  });

  if (region) win.createBorderOverlay(display, region);
  win.createControlBar(display, {
    mic: opts.mic ? "1" : "0",
    cam: opts.camera ? "1" : "0",
  });

  recStatus = "recording";
  startedAt = 0;
  accumMs = 0;
  setPhase("recording");

  const scale = display.scaleFactor || 1;
  const payload: RecordBeginPayload = {
    mode: opts.mode,
    systemAudio: opts.systemAudio,
    mic: opts.mic,
    micDeviceId: opts.micDeviceId,
    captureWidth: opts.mode === "window" ? undefined : Math.round(display.bounds.width * scale),
    captureHeight: opts.mode === "window" ? undefined : Math.round(display.bounds.height * scale),
    timesliceMs: 1000,
  };
  win.sendToLauncher("rec:begin", payload);
}

export function onCountdownCancel(): void {
  if (phase !== "countdown") return;
  win.closeCountdown();
  win.closeBubble();
  setPhase("idle");
  const l = win.getLauncher();
  l.show();
}

// -------------------------------------------------------------- recording

export function onRecorderStarted(): void {
  if (phase !== "recording") return;
  startedAt = Date.now();
  accumMs = 0;
  win.showControlBar();
  sendState();
}

function elapsedMs(): number {
  const live = recStatus === "recording" && startedAt ? Date.now() - startedAt : 0;
  return accumMs + live;
}

function sendState(): void {
  win.sendToControlBar("rec:state", {
    status: recStatus,
    elapsedMs: elapsedMs(),
    micOn,
    camOn,
  });
}

export function control(action: ControlAction): void {
  if (phase !== "recording") return;
  switch (action) {
    case "pause":
      if (recStatus === "recording") {
        accumMs = elapsedMs();
        startedAt = 0;
        recStatus = "paused";
        win.sendToLauncher("rec:control", "pause");
      }
      break;
    case "resume":
      if (recStatus === "paused") {
        recStatus = "recording";
        startedAt = Date.now();
        win.sendToLauncher("rec:control", "resume");
      }
      break;
    case "mic-on":
    case "mic-off":
      micOn = action === "mic-on";
      win.sendToLauncher("rec:control", action);
      break;
    case "cam-on":
    case "cam-off":
      camOn = action === "cam-on";
      win.setBubbleVisible(camOn);
      break;
    case "cancel":
      cancelled = true;
      requestStop();
      return;
    case "stop":
      requestStop();
      return;
  }
  sendState();
}

function requestStop(): void {
  win.sendToLauncher("rec:control", "stop");
  // If the renderer never delivers rec:stopped (crashed page etc.), force cleanup.
  if (stopFallback) clearTimeout(stopFallback);
  stopFallback = setTimeout(() => {
    if (phase === "recording") {
      void onRecorderStopped("video/webm");
    }
  }, 6000);
}

export function onChunk(buf: ArrayBuffer): void {
  if (stream && !writeFailed) stream.write(Buffer.from(buf));
}

export async function onRecorderStopped(mimeType: string): Promise<void> {
  if (phase !== "recording") return;
  if (stopFallback) {
    clearTimeout(stopFallback);
    stopFallback = null;
  }
  const finished = stream
    ? new Promise<void>((res) => stream!.end(() => res()))
    : Promise.resolve();
  stream = null;
  await finished;

  win.closeControlBar();
  win.closeBorderOverlay();
  win.closeBubble();

  const launcher = win.getLauncher();
  launcher.show();
  launcher.focus();

  const tmp = tmpPath;
  tmpPath = null;
  const myOpts = opts;
  const myDisplay = display;
  const myRegion = region;

  if (!tmp || !fs.existsSync(tmp) || cancelled || writeFailed) {
    if (tmp) fs.rm(tmp, { force: true }, () => {});
    setPhase("idle");
    if (writeFailed) toast("error", "Recording failed: couldn't write to disk (disk full or folder not writable).");
    else if (cancelled) toast("info", "Recording discarded.");
    if (quitRequested) app.quit();
    return;
  }

  const saveDir = getSettings().saveDir;

  // Quitting mid-recording: keep the raw webm, skip conversion so quit is fast.
  if (quitRequested) {
    const webmPath = defaultRecordingPath(saveDir, ".webm");
    try {
      fs.renameSync(tmp, webmPath);
    } catch {
      /* leave tmp behind */
    }
    app.quit();
    return;
  }

  setPhase("processing");
  const mp4Path = defaultRecordingPath(saveDir, ".mp4");
  let finalPath: string;
  try {
    let crop: RegionRect | null = null;
    if (myRegion && myDisplay && myOpts?.mode === "region") {
      const s = myDisplay.scaleFactor || 1;
      crop = {
        x: Math.round(myRegion.x * s),
        y: Math.round(myRegion.y * s),
        width: Math.round(myRegion.width * s),
        height: Math.round(myRegion.height * s),
      };
    }
    await convertToMp4(tmp, mp4Path, { mimeType, crop });
    fs.rm(tmp, { force: true }, () => {});
    finalPath = mp4Path;
  } catch (err) {
    // Conversion failed - keep the raw webm so the recording isn't lost.
    console.error("mp4 conversion failed", err);
    const webmPath = defaultRecordingPath(saveDir, ".webm");
    try {
      fs.renameSync(tmp, webmPath);
      finalPath = webmPath;
      toast("error", "MP4 conversion failed. The recording was saved as .webm instead.");
    } catch {
      setPhase("idle");
      toast("error", "Recording could not be saved.");
      return;
    }
  }

  try {
    await ensureMetaFor(finalPath);
  } catch {
    /* thumbnail/duration probing is best-effort */
  }
  setPhase("idle");
  if (quitRequested) {
    app.quit();
    return;
  }
  win.sendToLauncher("library:changed");
  win.sendToLauncher("review:open", toItem(finalPath));
}

export function onRecorderError(message: string): void {
  if (phase !== "recording" && phase !== "countdown") return;
  abort(message);
}

function abort(message: string): void {
  if (stream) {
    stream.destroy();
    stream = null;
  }
  if (tmpPath) {
    fs.rm(tmpPath, { force: true }, () => {});
    tmpPath = null;
  }
  win.closeAllOverlays();
  selection = null;
  setPhase("idle");
  const l = win.getLauncher();
  l.show();
  toast("error", message);
}

// ------------------------------------------------------------------ misc

export function hotkeyToggle(): void {
  switch (phase) {
    case "idle":
      void quickStart();
      break;
    case "recording":
      control("stop");
      break;
    case "selecting-region":
      onRegionCancel();
      break;
    default:
      break; // ignore during countdown/processing
  }
}

/** Called from before-quit; returns true if quit should be delayed. */
export function requestQuit(): boolean {
  if (phase === "recording") {
    quitRequested = true;
    cancelled = false;
    requestStop();
    return true;
  }
  if (phase === "processing") {
    quitRequested = true;
    return true;
  }
  return false;
}
