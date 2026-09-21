import type { RecState } from "../../shared/types";

const api = window.api;

const params = new URLSearchParams(location.search);
let micOn = params.get("mic") === "1";
let camOn = params.get("cam") === "1";
// The bubble window only exists if the recording started with camera on,
// so the toggle is only offered in that case.
const camAvailable = params.get("cam") === "1";

let status: "recording" | "paused" = "recording";
let baseElapsed = 0;
let baseAt = Date.now();
let started = false;

const $ = (sel: string) => document.querySelector(sel) as HTMLElement;

function fmt(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}

function elapsed(): number {
  return status === "recording" && started ? baseElapsed + (Date.now() - baseAt) : baseElapsed;
}

setInterval(() => {
  $("#timer").textContent = fmt(elapsed());
}, 250);

function render(): void {
  $("#iconPause").style.display = status === "recording" ? "" : "none";
  $("#iconResume").style.display = status === "paused" ? "" : "none";
  ($("#btnPause") as HTMLButtonElement).title = status === "recording" ? "Pause" : "Resume";
  $("#statusDot").classList.toggle("paused", status === "paused");

  $("#iconMicOn").style.display = micOn ? "" : "none";
  $("#iconMicOff").style.display = micOn ? "none" : "";
  $("#btnMic").classList.toggle("off", !micOn);
  ($("#btnMic") as HTMLButtonElement).title = micOn ? "Mute microphone" : "Unmute microphone";

  $("#iconCamOn").style.display = camOn ? "" : "none";
  $("#iconCamOff").style.display = camOn ? "none" : "";
  $("#btnCam").classList.toggle("off", !camOn);
  ($("#btnCam") as HTMLButtonElement).title = camOn ? "Hide camera" : "Show camera";
  if (!camAvailable) $("#btnCam").style.display = "none";
}

api.onRecState((s: RecState) => {
  status = s.status;
  baseElapsed = s.elapsedMs;
  baseAt = Date.now();
  started = true;
  micOn = s.micOn;
  camOn = s.camOn;
  render();
});

$("#btnPause").addEventListener("click", () => {
  api.controlAction(status === "recording" ? "pause" : "resume");
});

$("#btnStop").addEventListener("click", () => api.controlAction("stop"));

$("#btnMic").addEventListener("click", () => {
  api.controlAction(micOn ? "mic-off" : "mic-on");
});

$("#btnCam").addEventListener("click", () => {
  api.controlAction(camOn ? "cam-off" : "cam-on");
});

let cancelArmed = false;
const btnCancel = $("#btnCancel");
btnCancel.addEventListener("click", () => {
  if (!cancelArmed) {
    cancelArmed = true;
    btnCancel.classList.add("confirm");
    btnCancel.title = "Click again to discard";
    setTimeout(() => {
      cancelArmed = false;
      btnCancel.classList.remove("confirm");
      btnCancel.title = "Discard recording";
    }, 2600);
    return;
  }
  api.controlAction("cancel");
});

render();
