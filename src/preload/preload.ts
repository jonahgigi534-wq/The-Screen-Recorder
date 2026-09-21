import { contextBridge, ipcRenderer } from "electron";
import type {
  ControlAction,
  DisplayInfo,
  FlowPhase,
  RecState,
  RecordBeginPayload,
  RecordOptions,
  RecordingItem,
  RegionRect,
  ReviewSaveRequest,
  Settings,
  Toast,
  WindowSource,
} from "../shared/types";

type Unsub = () => void;

function on<T extends unknown[]>(channel: string, cb: (...args: T) => void): Unsub {
  const listener = (_e: Electron.IpcRendererEvent, ...args: unknown[]) => cb(...(args as T));
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api = {
  // settings
  getSettings: (): Promise<Settings> => ipcRenderer.invoke("settings:get"),
  setSettings: (patch: Partial<Settings>): Promise<{ settings: Settings; error?: string }> =>
    ipcRenderer.invoke("settings:set", patch),
  chooseFolder: (): Promise<string | null> => ipcRenderer.invoke("settings:choose-folder"),
  setHotkey: (accel: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("settings:set-hotkey", accel),

  // sources
  listDisplays: (): Promise<DisplayInfo[]> => ipcRenderer.invoke("displays:list"),
  listWindows: (): Promise<WindowSource[]> => ipcRenderer.invoke("sources:windows"),

  // flow
  startFlow: (opts: RecordOptions): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("flow:start", opts),
  cancelFlow: (): void => ipcRenderer.send("flow:cancel"),
  onFlowPhase: (cb: (phase: FlowPhase) => void): Unsub => on("flow:phase", cb),
  onToast: (cb: (t: Toast) => void): Unsub => on("toast", cb),

  // recorder engine (launcher renderer)
  onRecBegin: (cb: (p: RecordBeginPayload) => void): Unsub => on("rec:begin", cb),
  onRecControl: (cb: (action: ControlAction | "stop") => void): Unsub => on("rec:control", cb),
  recStarted: (): void => ipcRenderer.send("rec:started"),
  recChunk: (buf: ArrayBuffer): void => ipcRenderer.send("rec:chunk", buf),
  recStopped: (mimeType: string): void => ipcRenderer.send("rec:stopped", mimeType),
  recError: (message: string): void => ipcRenderer.send("rec:error", message),
  recWarning: (message: string): void => ipcRenderer.send("rec:warning", message),

  // control bar
  controlAction: (action: ControlAction): void => ipcRenderer.send("control:action", action),
  onRecState: (cb: (s: RecState) => void): Unsub => on("rec:state", cb),

  // region overlay
  regionSelected: (rect: RegionRect): void => ipcRenderer.send("region:selected", rect),
  regionCancel: (): void => ipcRenderer.send("region:cancel"),

  // countdown
  countdownDone: (): void => ipcRenderer.send("countdown:done"),
  countdownCancel: (): void => ipcRenderer.send("countdown:cancel"),

  // webcam bubble
  bubbleResize: (size: number): void => ipcRenderer.send("bubble:resize", size),
  bubbleError: (message: string): void => ipcRenderer.send("bubble:error", message),

  // library
  listRecordings: (): Promise<RecordingItem[]> => ipcRenderer.invoke("library:list"),
  deleteRecording: (path: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("library:delete", path),
  renameRecording: (
    path: string,
    newBase: string,
  ): Promise<{ ok: boolean; item?: RecordingItem; error?: string }> =>
    ipcRenderer.invoke("library:rename", path, newBase),
  showInFolder: (path: string): Promise<void> => ipcRenderer.invoke("library:show", path),
  openExternal: (path: string): Promise<string> => ipcRenderer.invoke("library:open-external", path),
  copyText: (text: string): Promise<void> => ipcRenderer.invoke("clipboard:write", text),
  onLibraryChanged: (cb: () => void): Unsub => on("library:changed", cb),

  // review
  reviewSave: (
    req: ReviewSaveRequest,
  ): Promise<{ ok: boolean; item?: RecordingItem; error?: string }> =>
    ipcRenderer.invoke("review:save", req),
  onOpenReview: (cb: (item: RecordingItem) => void): Unsub => on("review:open", cb),

  // window chrome
  minimize: (): void => ipcRenderer.send("win:minimize"),
  close: (): void => ipcRenderer.send("win:close"),
  version: (): Promise<string> => ipcRenderer.invoke("app:version"),
};

export type Api = typeof api;

contextBridge.exposeInMainWorld("api", api);
