import type {
  DisplayInfo,
  RecordBeginPayload,
  RecordMode,
  RecordOptions,
  RecordingItem,
  Settings,
  WindowSource,
} from "../../shared/types";

const api = window.api;

// ------------------------------------------------------------ tiny helpers

function $<T extends HTMLElement>(sel: string): T {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`missing element ${sel}`);
  return el as T;
}

function el(tag: string, cls?: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function fmtClock(ms: number, tenths = false): string {
  const total = Math.max(0, ms) / 1000;
  const m = Math.floor(total / 60);
  const s = Math.floor(total % 60);
  if (!tenths) return `${m}:${String(s).padStart(2, "0")}`;
  const t = Math.floor((total * 10) % 10);
  return `${m}:${String(s).padStart(2, "0")}.${t}`;
}

function fmtDate(mtimeMs: number): string {
  const d = new Date(mtimeMs);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) +
    " · " +
    d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function fmtSize(bytes: number): string {
  if (bytes > 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

function fileUrl(p: string): string {
  return encodeURI("file:///" + p.replace(/\\/g, "/")).replace(/#/g, "%23").replace(/\?/g, "%3F");
}

function toast(kind: "info" | "error" | "success", message: string): void {
  const host = $("#toasts");
  const t = el("div", `toast ${kind}`, message);
  host.appendChild(t);
  setTimeout(() => {
    t.classList.add("leaving");
    setTimeout(() => t.remove(), 260);
  }, kind === "error" ? 6500 : 3800);
}

// ------------------------------------------------------------------ state

type ViewName = "record" | "library" | "review" | "settings";

let settings: Settings;
let mode: RecordMode = "screen";
let selectedDisplayId: number | null = null;
let selectedWindowId: string | null = null;
let displays: DisplayInfo[] = [];
let windowsList: WindowSource[] = [];
let currentView: ViewName = "record";
let previousView: ViewName = "record";

const chipState = { mic: true, camera: false, system: false };

// ------------------------------------------------------------------ views

function showView(name: ViewName): void {
  previousView = currentView === "settings" ? previousView : currentView;
  currentView = name;
  for (const v of ["record", "library", "review", "settings"] as const) {
    $(`#view-${v}`).hidden = v !== name;
  }
  document.querySelectorAll<HTMLButtonElement>(".tab").forEach((t) => {
    const tv = t.dataset.view as ViewName;
    t.classList.toggle("active", tv === name || (name === "review" && tv === "library"));
  });
  if (name === "record") void refreshSources();
  if (name === "library") void renderLibrary();
}

$("#tabs").addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".tab");
  if (!btn) return;
  if (btn.dataset.view === "record") showView("record");
  else showView("library");
});

$("#btnSettings").addEventListener("click", () => {
  renderSettings();
  showView("settings");
});
$("#btnSettingsBack").addEventListener("click", () => showView(previousView));
$("#btnMin").addEventListener("click", () => api.minimize());
$("#btnClose").addEventListener("click", () => api.close());

// ------------------------------------------------------------ record view

const MODE_HINTS: Record<RecordMode, string> = {
  screen: "Records the entire selected display. Starts after a 3-second countdown.",
  window: "Records just the chosen window. Note: the camera bubble isn't captured in window mode.",
  region: "Pick a display, hit record, then drag to choose the exact area to capture.",
};

$("#modeSeg").addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".seg");
  if (!btn) return;
  mode = btn.dataset.mode as RecordMode;
  document.querySelectorAll(".seg").forEach((s) => s.classList.toggle("active", s === btn));
  $("#modeHint").textContent = MODE_HINTS[mode];
  void refreshSources();
});

$("#btnRefreshSources").addEventListener("click", () => void refreshSources());

async function refreshSources(): Promise<void> {
  const grid = $("#sourceGrid");
  if (mode === "window") {
    windowsList = await api.listWindows();
    grid.innerHTML = "";
    if (windowsList.length === 0) {
      grid.appendChild(el("p", "hint", "No windows found. Open the app you want to record, then hit Refresh."));
      return;
    }
    if (!windowsList.some((w) => w.id === selectedWindowId)) selectedWindowId = null;
    for (const w of windowsList) {
      const card = el("button", "source-card");
      card.setAttribute("role", "option");
      if (w.id === selectedWindowId) card.classList.add("selected");
      if (w.thumbnail) {
        const img = el("img", "source-thumb") as HTMLImageElement;
        img.src = w.thumbnail;
        card.appendChild(img);
      } else {
        card.appendChild(el("div", "source-thumb placeholder", "-"));
      }
      const name = el("div", "source-name");
      if (w.appIcon) {
        const ic = el("img") as HTMLImageElement;
        ic.src = w.appIcon;
        name.appendChild(ic);
      }
      name.appendChild(document.createTextNode(w.name));
      card.appendChild(name);
      card.appendChild(checkBadge());
      card.addEventListener("click", () => {
        selectedWindowId = w.id;
        grid.querySelectorAll(".source-card").forEach((c) => c.classList.toggle("selected", c === card));
      });
      grid.appendChild(card);
    }
  } else {
    displays = await api.listDisplays();
    grid.innerHTML = "";
    if (selectedDisplayId === null || !displays.some((d) => d.id === selectedDisplayId)) {
      const last = displays.find((d) => d.id === settings?.lastDisplayId);
      selectedDisplayId = (last ?? displays.find((d) => d.primary) ?? displays[0])?.id ?? null;
    }
    for (const d of displays) {
      const card = el("button", "source-card");
      card.setAttribute("role", "option");
      if (d.id === selectedDisplayId) card.classList.add("selected");
      if (d.thumbnail) {
        const img = el("img", "source-thumb") as HTMLImageElement;
        img.src = d.thumbnail;
        card.appendChild(img);
      } else {
        card.appendChild(el("div", "source-thumb placeholder", "🖥"));
      }
      card.appendChild(el("div", "source-name", d.label));
      card.appendChild(checkBadge());
      card.addEventListener("click", () => {
        selectedDisplayId = d.id;
        grid.querySelectorAll(".source-card").forEach((c) => c.classList.toggle("selected", c === card));
      });
      grid.appendChild(card);
    }
  }
}

function checkBadge(): HTMLElement {
  const badge = el("span", "source-check");
  badge.innerHTML =
    '<svg viewBox="0 0 24 24" width="13" height="13"><path fill="currentColor" d="m9.55 15.15 8.475-8.475q.3-.3.7-.3t.7.3q.3.3.3.712t-.3.713l-9.175 9.2q-.3.3-.7.3t-.7-.3L4.55 13a.98.98 0 0 1-.287-.712q.012-.413.312-.713t.713-.3q.412 0 .712.3Z"/></svg>';
  return badge;
}

// -------------------------------------------------------- chips + devices

async function ensureDevicePermission(kind: "audio" | "video"): Promise<boolean> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia(
      kind === "audio" ? { audio: true } : { video: true },
    );
    stream.getTracks().forEach((t) => t.stop());
    return true;
  } catch {
    const what = kind === "audio" ? "Microphone" : "Camera";
    toast(
      "error",
      `${what} access is blocked. Allow it in Windows Settings → Privacy & security → ${what}, then try again.`,
    );
    return false;
  }
}

async function populateDevices(kind: "audioinput" | "videoinput", select: HTMLSelectElement, chosen: string): Promise<void> {
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === kind);
  select.innerHTML = "";
  for (const d of devices) {
    const opt = document.createElement("option");
    opt.value = d.deviceId;
    opt.textContent = d.label || (kind === "audioinput" ? "Microphone" : "Camera");
    select.appendChild(opt);
  }
  if (devices.some((d) => d.deviceId === chosen)) select.value = chosen;
}

function setChip(name: "mic" | "camera" | "system", on: boolean): void {
  chipState[name] = on;
  const chip = name === "mic" ? $("#chipMic") : name === "camera" ? $("#chipCam") : $("#chipSys");
  chip.classList.toggle("on", on);
  chip.querySelector(".chip-toggle")!.setAttribute("aria-pressed", String(on));
}

document.querySelectorAll<HTMLButtonElement>(".chip-toggle").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const name = btn.dataset.chip as "mic" | "camera" | "system";
    const next = !chipState[name];
    if (next && name === "mic") {
      if (!(await ensureDevicePermission("audio"))) return;
      await populateDevices("audioinput", $("#micDevice") as HTMLSelectElement, settings.micDeviceId);
    }
    if (next && name === "camera") {
      if (!(await ensureDevicePermission("video"))) return;
      await populateDevices("videoinput", $("#camDevice") as HTMLSelectElement, settings.cameraDeviceId);
    }
    setChip(name, next);
  });
});

// ------------------------------------------------------------------ start

$("#btnStart").addEventListener("click", () => void startRecording());

async function startRecording(): Promise<void> {
  if (mode === "window" && !selectedWindowId) {
    toast("info", "Pick a window to record first.");
    return;
  }
  const opts: RecordOptions = {
    mode,
    sourceId: mode === "window" ? selectedWindowId ?? undefined : undefined,
    displayId: mode === "window" ? undefined : selectedDisplayId ?? undefined,
    mic: chipState.mic,
    micDeviceId: ($("#micDevice") as HTMLSelectElement).value || settings.micDeviceId,
    camera: chipState.camera,
    cameraDeviceId: ($("#camDevice") as HTMLSelectElement).value || settings.cameraDeviceId,
    systemAudio: chipState.system,
  };
  const res = await api.startFlow(opts);
  if (!res.ok && res.error) toast("error", res.error);
}

// -------------------------------------------------------- recorder engine
// Runs in this (hidden) window while recording. Chunks stream to the main
// process which writes them straight to disk.

interface Engine {
  recorder: MediaRecorder;
  mime: string;
  micTrack: MediaStreamTrack | null;
  streams: MediaStream[];
  audioCtx: AudioContext | null;
  queue: Promise<void>;
}

let engine: Engine | null = null;

api.onRecBegin((payload) => void beginCapture(payload));

async function beginCapture(payload: RecordBeginPayload): Promise<void> {
  try {
    engine = await buildEngine(payload);
    engine.recorder.start(payload.timesliceMs);
  } catch (err) {
    engine = null;
    api.recError(captureErrorMessage(err));
  }
}

async function buildEngine(payload: RecordBeginPayload): Promise<Engine> {
  const video: MediaTrackConstraints = { frameRate: { ideal: 30, max: 30 } };
  if (payload.captureWidth && payload.captureHeight) {
    video.width = { ideal: payload.captureWidth };
    video.height = { ideal: payload.captureHeight };
  }
  const display = await navigator.mediaDevices.getDisplayMedia({
    video,
    audio: payload.systemAudio,
  });
  const streams: MediaStream[] = [display];
  const videoTrack = display.getVideoTracks()[0];

  let micTrack: MediaStreamTrack | null = null;
  let micStream: MediaStream | null = null;
  if (payload.mic) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: payload.micDeviceId ? { deviceId: { exact: payload.micDeviceId } } : true,
      });
    } catch {
      try {
        micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        api.recWarning("Microphone unavailable. Recording without mic audio.");
      }
    }
    if (micStream) {
      streams.push(micStream);
      micTrack = micStream.getAudioTracks()[0] ?? null;
    }
  }

  // Mix mic + system audio into a single track via WebAudio.
  let audioCtx: AudioContext | null = null;
  const outTracks: MediaStreamTrack[] = [videoTrack];
  const sysTracks = display.getAudioTracks();
  if (micTrack || sysTracks.length > 0) {
    audioCtx = new AudioContext();
    const dest = audioCtx.createMediaStreamDestination();
    if (micStream && micTrack) audioCtx.createMediaStreamSource(micStream).connect(dest);
    if (sysTracks.length > 0) {
      audioCtx.createMediaStreamSource(new MediaStream([sysTracks[0]])).connect(dest);
    }
    outTracks.push(...dest.stream.getAudioTracks());
  }

  const mixed = new MediaStream(outTracks);
  const candidates = [
    "video/webm;codecs=h264,opus",
    "video/x-matroska;codecs=avc1,opus",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  const mime = candidates.find((c) => MediaRecorder.isTypeSupported(c)) ?? "video/webm";
  const recorder = new MediaRecorder(mixed, {
    mimeType: mime,
    videoBitsPerSecond: 8_000_000,
    audioBitsPerSecond: 160_000,
  });

  const eng: Engine = { recorder, mime, micTrack, streams, audioCtx, queue: Promise.resolve() };

  recorder.onstart = () => api.recStarted();
  recorder.ondataavailable = (e) => {
    if (!e.data || e.data.size === 0) return;
    eng.queue = eng.queue.then(async () => {
      api.recChunk(await e.data.arrayBuffer());
    });
  };
  recorder.onerror = () => {
    api.recError("Recording failed unexpectedly.");
    teardownEngine();
  };
  recorder.onstop = () => {
    void eng.queue.then(() => {
      api.recStopped(eng.mime);
      teardownEngine();
    });
  };
  // If the captured window closes or capture is revoked, finish gracefully.
  videoTrack.addEventListener("ended", () => stopEngine());

  return eng;
}

function stopEngine(): void {
  if (engine && engine.recorder.state !== "inactive") engine.recorder.stop();
}

function teardownEngine(): void {
  if (!engine) return;
  for (const s of engine.streams) s.getTracks().forEach((t) => t.stop());
  void engine.audioCtx?.close().catch(() => {});
  engine = null;
}

function captureErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError") {
    return "Screen capture was blocked. Please try again. If it keeps happening, check Windows privacy settings.";
  }
  if (name === "NotFoundError") return "The selected screen or window is no longer available.";
  return `Couldn't start the recording (${err instanceof Error ? err.message : "unknown error"}).`;
}

api.onRecControl((action) => {
  if (!engine) return;
  switch (action) {
    case "pause":
      if (engine.recorder.state === "recording") engine.recorder.pause();
      break;
    case "resume":
      if (engine.recorder.state === "paused") engine.recorder.resume();
      break;
    case "mic-on":
    case "mic-off":
      if (engine.micTrack) engine.micTrack.enabled = action === "mic-on";
      break;
    case "stop":
      stopEngine();
      break;
    default:
      break;
  }
});

// ---------------------------------------------------------------- library

const ICONS = {
  play: '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M8.5 6.06c0-1.17 1.28-1.9 2.28-1.28l9.48 5.94a1.5 1.5 0 0 1 0 2.56l-9.48 5.94c-1 .63-2.28-.1-2.28-1.28V6.06Z"/></svg>',
  folder: '<svg viewBox="0 0 24 24" width="15" height="15"><path fill="currentColor" d="M4 5.5A1.5 1.5 0 0 1 5.5 4h4.09a1.5 1.5 0 0 1 1.2.6l.92 1.23c.1.13.24.17.4.17h6.39A1.5 1.5 0 0 1 20 7.5v10A1.5 1.5 0 0 1 18.5 19h-13A1.5 1.5 0 0 1 4 17.5v-12Z"/></svg>',
  pencil: '<svg viewBox="0 0 24 24" width="15" height="15"><path fill="currentColor" d="M5 16.77V19h2.23l9.06-9.06-2.23-2.23L5 16.77ZM19.7 7.04a1 1 0 0 0 0-1.41l-1.34-1.34a1 1 0 0 0-1.41 0l-1.2 1.2 2.75 2.75 1.2-1.2Z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" width="15" height="15"><path fill="currentColor" d="M9 3.75A.75.75 0 0 1 9.75 3h4.5a.75.75 0 0 1 .75.75V5h4.25a.75.75 0 0 1 0 1.5h-.8l-.83 12.06A2.5 2.5 0 0 1 15.13 21H8.87a2.5 2.5 0 0 1-2.49-2.44L5.55 6.5h-.8a.75.75 0 0 1 0-1.5H9V3.75Zm1.25 5.5a.75.75 0 0 1 1.5 0v7.5a.75.75 0 0 1-1.5 0v-7.5Zm3.75-.75a.75.75 0 0 0-.75.75v7.5a.75.75 0 0 0 1.5 0v-7.5a.75.75 0 0 0-.75-.75Z" transform="translate(-1.75 0)"/></svg>',
};

async function renderLibrary(): Promise<void> {
  const items = await api.listRecordings();
  const grid = $("#libGrid");
  grid.innerHTML = "";
  $("#libEmpty").hidden = items.length > 0;
  $("#libCount").textContent = items.length > 0 ? `Library · ${items.length}` : "Library";
  for (const item of items) grid.appendChild(libCard(item));
}

function libCard(item: RecordingItem): HTMLElement {
  const card = el("div", "lib-card");

  const thumbWrap = el("div", "lib-thumb-wrap");
  if (item.thumbPath) {
    const img = el("img", "lib-thumb") as HTMLImageElement;
    img.src = fileUrl(item.thumbPath) + `?v=${Math.round(item.mtimeMs)}`;
    thumbWrap.appendChild(img);
  } else {
    thumbWrap.appendChild(el("div", "lib-thumb"));
  }
  if (item.durationMs) thumbWrap.appendChild(el("span", "lib-duration", fmtClock(item.durationMs)));
  const play = el("div", "lib-play");
  const playBtn = el("span");
  playBtn.innerHTML = ICONS.play;
  play.appendChild(playBtn);
  thumbWrap.appendChild(play);
  thumbWrap.addEventListener("click", () => openReview(item));
  card.appendChild(thumbWrap);

  const meta = el("div", "lib-meta");
  const nameEl = el("div", "lib-name", item.name);
  nameEl.title = item.name + item.ext;
  meta.appendChild(nameEl);

  const subRow = el("div", "lib-sub");
  subRow.appendChild(el("span", "lib-date", `${fmtDate(item.mtimeMs)} · ${fmtSize(item.sizeBytes)}`));

  const actions = el("div", "lib-actions");
  actions.appendChild(iconBtn(ICONS.folder, "Show in folder", () => void api.showInFolder(item.path)));
  actions.appendChild(
    iconBtn(ICONS.pencil, "Rename", () => {
      const input = el("input", "lib-name-input") as HTMLInputElement;
      input.value = item.name;
      nameEl.replaceWith(input);
      input.focus();
      input.select();
      let done = false;
      const commit = async (apply: boolean) => {
        if (done) return;
        done = true;
        const value = input.value.trim();
        if (apply && value && value !== item.name) {
          const res = await api.renameRecording(item.path, value);
          if (!res.ok) {
            toast("error", res.error ?? "Rename failed.");
            input.replaceWith(nameEl);
          }
          // success re-renders via library:changed
        } else {
          input.replaceWith(nameEl);
        }
      };
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") void commit(true);
        if (e.key === "Escape") void commit(false);
      });
      input.addEventListener("blur", () => void commit(true));
    }),
  );
  const del = iconBtn(ICONS.trash, "Delete (moves to Recycle Bin)", async () => {
    if (!del.classList.contains("confirm")) {
      del.classList.add("confirm", "danger");
      del.title = "Click again to delete";
      setTimeout(() => {
        del.classList.remove("confirm");
        del.title = "Delete (moves to Recycle Bin)";
      }, 2600);
      return;
    }
    const res = await api.deleteRecording(item.path);
    if (!res.ok) toast("error", res.error ?? "Delete failed.");
    else toast("success", "Moved to Recycle Bin.");
  });
  del.classList.add("danger");
  actions.appendChild(del);

  subRow.appendChild(actions);
  meta.appendChild(subRow);
  card.appendChild(meta);
  return card;
}

function iconBtn(svg: string, title: string, onClick: () => void): HTMLElement {
  const b = el("button", "icon-btn");
  b.innerHTML = svg;
  b.title = title;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

$("#btnOpenFolder").addEventListener("click", async () => {
  const s = await api.getSettings();
  void api.openExternal(s.saveDir);
});

api.onLibraryChanged(() => {
  if (!$("#view-library").hidden) void renderLibrary();
});

// ----------------------------------------------------------------- review

let reviewItem: RecordingItem | null = null;
let durMs = 0;
let trimStart = 0;
let trimEnd = 0;

const video = $("#reviewVideo") as HTMLVideoElement;

function openReview(item: RecordingItem): void {
  reviewItem = item;
  ($("#reviewName") as HTMLInputElement).value = item.name;
  $("#reviewExt").textContent = item.ext;
  durMs = item.durationMs ?? 0;
  trimStart = 0;
  trimEnd = durMs;
  video.src = fileUrl(item.path) + `?v=${Math.round(item.mtimeMs)}`;
  updateTrimUI();
  showView("review");
}

video.addEventListener("loadedmetadata", () => {
  if (Number.isFinite(video.duration) && video.duration > 0) {
    durMs = video.duration * 1000;
    if (trimEnd === 0 || Math.abs(trimEnd - durMs) > 1500) trimEnd = durMs;
    updateTrimUI();
  }
});

video.addEventListener("click", () => {
  if (video.paused) {
    if (video.currentTime * 1000 >= trimEnd - 60) video.currentTime = trimStart / 1000;
    void video.play();
  } else {
    video.pause();
  }
});

video.addEventListener("timeupdate", () => {
  const t = video.currentTime * 1000;
  if (t >= trimEnd && !video.paused) {
    video.pause();
    video.currentTime = trimEnd / 1000;
  }
  updatePlayhead();
});

function pct(ms: number): number {
  return durMs > 0 ? Math.min(100, Math.max(0, (ms / durMs) * 100)) : 0;
}

function updatePlayhead(): void {
  $("#playhead").style.left = `${pct(video.currentTime * 1000)}%`;
  $("#timeCur").textContent = fmtClock(video.currentTime * 1000, true);
}

function updateTrimUI(): void {
  const range = $("#trimRange");
  range.style.left = `${pct(trimStart)}%`;
  range.style.width = `${Math.max(0, pct(trimEnd) - pct(trimStart))}%`;
  $("#handleStart").style.left = `${pct(trimStart)}%`;
  $("#handleEnd").style.left = `${pct(trimEnd)}%`;
  $("#trimStartLabel").textContent = fmtClock(trimStart, true);
  $("#trimEndLabel").textContent = fmtClock(trimEnd, true);
  $("#timeTotal").textContent = fmtClock(durMs, true);
  const trimmed = isTrimmed();
  const note = $("#trimNote");
  note.classList.toggle("active", trimmed);
  note.textContent = trimmed
    ? `Trimmed to ${fmtClock(trimEnd - trimStart, true)}. Saving will re-encode`
    : "Drag the handles to trim the start and end";
  updatePlayhead();
}

function isTrimmed(): boolean {
  return durMs > 0 && (trimStart > 120 || trimEnd < durMs - 120);
}

function barMs(clientX: number): number {
  const rect = $("#trimbar").getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  return ratio * durMs;
}

function attachHandle(handle: HTMLElement, isStart: boolean): void {
  handle.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const ms = barMs(ev.clientX);
      if (isStart) trimStart = Math.min(ms, trimEnd - 500);
      else trimEnd = Math.max(ms, trimStart + 500);
      trimStart = Math.max(0, trimStart);
      trimEnd = Math.min(durMs, trimEnd);
      video.currentTime = (isStart ? trimStart : trimEnd) / 1000;
      updateTrimUI();
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  });
}

attachHandle($("#handleStart"), true);
attachHandle($("#handleEnd"), false);

$("#trimbar").addEventListener("pointerdown", (e) => {
  if ((e.target as HTMLElement).classList.contains("trim-handle")) return;
  video.currentTime = barMs(e.clientX) / 1000;
  updatePlayhead();
});

$("#btnReviewBack").addEventListener("click", () => {
  video.pause();
  showView("library");
});

$("#btnReviewCopy").addEventListener("click", async () => {
  if (!reviewItem) return;
  await api.copyText(reviewItem.path);
  toast("success", "File path copied to clipboard.");
});

$("#btnReviewShow").addEventListener("click", () => {
  if (reviewItem) void api.showInFolder(reviewItem.path);
});

$("#btnReviewSave").addEventListener("click", async () => {
  if (!reviewItem) return;
  const btn = $("#btnReviewSave") as HTMLButtonElement;
  const newName = ($("#reviewName") as HTMLInputElement).value.trim();
  const trimmed = isTrimmed();
  const renamed = newName && newName !== reviewItem.name;
  if (!trimmed && !renamed) {
    toast("info", "Nothing to save. The recording is unchanged.");
    return;
  }
  btn.disabled = true;
  btn.textContent = trimmed ? "Trimming…" : "Saving…";
  video.pause();
  const res = await api.reviewSave({
    path: reviewItem.path,
    newName: renamed ? newName : undefined,
    startMs: trimmed ? Math.round(trimStart) : undefined,
    endMs: trimmed ? Math.round(trimEnd) : undefined,
  });
  btn.disabled = false;
  btn.textContent = "Save";
  if (res.ok && res.item) {
    toast("success", trimmed ? "Trimmed and saved." : "Saved.");
    openReview(res.item);
  } else {
    toast("error", res.error ?? "Saving failed.");
  }
});

let deleteArmed = false;
$("#btnReviewDelete").addEventListener("click", async () => {
  if (!reviewItem) return;
  const btn = $("#btnReviewDelete") as HTMLButtonElement;
  if (!deleteArmed) {
    deleteArmed = true;
    btn.textContent = "Really delete?";
    setTimeout(() => {
      deleteArmed = false;
      btn.textContent = "Delete";
    }, 2600);
    return;
  }
  video.pause();
  video.removeAttribute("src");
  video.load();
  const res = await api.deleteRecording(reviewItem.path);
  if (res.ok) {
    toast("success", "Moved to Recycle Bin.");
    showView("library");
  } else {
    toast("error", res.error ?? "Delete failed.");
  }
});

api.onOpenReview((item) => openReview(item));

// --------------------------------------------------------------- settings

function renderSettings(): void {
  $("#saveDirLabel").textContent = settings.saveDir;
  $("#hotkeyInput").textContent = settings.hotkey;
}

$("#btnChangeFolder").addEventListener("click", async () => {
  const folder = await api.chooseFolder();
  if (!folder) return;
  const res = await api.setSettings({ saveDir: folder });
  settings = res.settings;
  if (res.error) toast("error", res.error);
  else toast("success", "Recordings will now be saved there.");
  renderSettings();
});

const hotkeyBtn = $("#hotkeyInput");
hotkeyBtn.addEventListener("click", () => {
  hotkeyBtn.classList.add("listening");
  hotkeyBtn.textContent = "Press keys…";
  const onKey = async (e: KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") return cleanup();
    if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
    const parts: string[] = [];
    if (e.ctrlKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    if (e.metaKey) parts.push("Super");
    if (parts.length === 0) {
      toast("info", "Use at least one modifier (Ctrl, Alt or Shift).");
      return;
    }
    const key = normalizeKey(e);
    if (!key) return;
    parts.push(key);
    const accel = parts.join("+");
    cleanup();
    const res = await api.setHotkey(accel);
    if (res.ok) {
      settings.hotkey = accel;
      toast("success", `Hotkey set to ${accel}.`);
    } else {
      toast("error", res.error ?? "Couldn't set that hotkey.");
    }
    renderSettings();
    updateHotkeyHint();
  };
  const cleanup = () => {
    window.removeEventListener("keydown", onKey, true);
    hotkeyBtn.classList.remove("listening");
    renderSettings();
  };
  window.addEventListener("keydown", onKey, true);
});

function normalizeKey(e: KeyboardEvent): string | null {
  const k = e.key;
  if (/^[a-z]$/i.test(k)) return k.toUpperCase();
  if (/^[0-9]$/.test(k)) return k;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(k)) return k;
  const map: Record<string, string> = {
    " ": "Space",
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    Enter: "Enter",
    Backspace: "Backspace",
    Delete: "Delete",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
    Tab: "Tab",
    "`": "`",
    "-": "-",
    "=": "=",
    "[": "[",
    "]": "]",
    ";": ";",
    "'": "'",
    ",": ",",
    ".": ".",
    "/": "/",
    "\\": "\\",
  };
  return map[k] ?? null;
}

function updateHotkeyHint(): void {
  $("#hotkeyHint").textContent = `or press ${settings.hotkey} anywhere`;
}

// ------------------------------------------------------------ flow events

api.onFlowPhase((phase) => {
  $("#processing").hidden = phase !== "processing";
});

api.onToast((t) => toast(t.kind, t.message));

// ------------------------------------------------------------------- init

async function init(): Promise<void> {
  settings = await api.getSettings();
  setChip("mic", settings.mic);
  setChip("camera", settings.camera);
  setChip("system", settings.systemAudio);
  mode = settings.lastMode === "window" ? "screen" : settings.lastMode; // windows go stale between runs
  document.querySelectorAll<HTMLButtonElement>(".seg").forEach((s) => {
    s.classList.toggle("active", s.dataset.mode === mode);
  });
  $("#modeHint").textContent = MODE_HINTS[mode];
  updateHotkeyHint();
  ($("#appVersion") as HTMLElement).textContent = `v${await api.version()}`;

  // Populate device lists without forcing a permission prompt at startup.
  if (settings.mic) void populateDevices("audioinput", $("#micDevice") as HTMLSelectElement, settings.micDeviceId);
  if (settings.camera) void populateDevices("videoinput", $("#camDevice") as HTMLSelectElement, settings.cameraDeviceId);

  void refreshSources();
}

void init();
