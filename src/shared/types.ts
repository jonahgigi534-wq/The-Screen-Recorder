// Types shared between main, preload and renderer processes.

export type RecordMode = "screen" | "window" | "region";

export interface Settings {
  saveDir: string;
  hotkey: string; // Electron accelerator, e.g. "Ctrl+Shift+R"
  mic: boolean;
  micDeviceId: string;
  camera: boolean;
  cameraDeviceId: string;
  systemAudio: boolean;
  lastMode: RecordMode;
  lastDisplayId: number;
}

export interface DisplayInfo {
  id: number;
  label: string;
  bounds: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
  primary: boolean;
  /** desktopCapturer source id for this display, if resolved */
  sourceId: string | null;
  thumbnail: string | null; // data URL
}

export interface WindowSource {
  id: string;
  name: string;
  thumbnail: string | null;
  appIcon: string | null;
}

export interface RegionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RecordOptions {
  mode: RecordMode;
  /** window source id (window mode only) */
  sourceId?: string;
  /** target display id (screen/region modes) */
  displayId?: number;
  mic: boolean;
  micDeviceId: string;
  camera: boolean;
  cameraDeviceId: string;
  systemAudio: boolean;
}

/** Sent to the launcher renderer when it should start capturing. */
export interface RecordBeginPayload {
  mode: RecordMode;
  systemAudio: boolean;
  mic: boolean;
  micDeviceId: string;
  /** physical pixel size to constrain capture to (screen/region) */
  captureWidth?: number;
  captureHeight?: number;
  timesliceMs: number;
}

export type ControlAction =
  | "pause"
  | "resume"
  | "stop"
  | "cancel"
  | "mic-on"
  | "mic-off"
  | "cam-on"
  | "cam-off";

export type FlowPhase =
  | "idle"
  | "selecting-region"
  | "countdown"
  | "recording"
  | "processing";

export interface RecState {
  status: "recording" | "paused";
  elapsedMs: number;
  micOn: boolean;
  camOn: boolean;
}

export interface RecordingItem {
  path: string;
  name: string; // base name without extension
  ext: string;
  durationMs: number | null;
  thumbPath: string | null;
  mtimeMs: number;
  sizeBytes: number;
}

export interface Toast {
  kind: "info" | "error" | "success";
  message: string;
}

export interface ReviewSaveRequest {
  path: string;
  /** trim points; omit for no trim */
  startMs?: number;
  endMs?: number;
  /** new base name (no extension); omit to keep */
  newName?: string;
}
