export {}; // module scope

const api = window.api;

const params = new URLSearchParams(location.search);
const deviceId = params.get("deviceId") ?? "";

const video = document.getElementById("cam") as HTMLVideoElement;

async function startCamera(): Promise<void> {
  const attempts: MediaStreamConstraints[] = deviceId
    ? [{ video: { deviceId: { exact: deviceId }, width: { ideal: 640 }, height: { ideal: 640 } } }, { video: true }]
    : [{ video: true }];
  for (const constraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      video.srcObject = stream;
      return;
    } catch {
      /* try next */
    }
  }
  api.bubbleError(
    "Camera unavailable, so recording without the camera bubble. Check Windows Settings → Privacy & security → Camera.",
  );
}

void startCamera();

// Resize by dragging the corner handle. The window is square; we send the new
// edge size to the main process which resizes the window from its corner.
const handle = document.getElementById("resizeHandle")!;
handle.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  e.stopPropagation();
  handle.setPointerCapture(e.pointerId);
  const startSize = window.innerWidth;
  const startX = e.screenX;
  const startY = e.screenY;
  const move = (ev: PointerEvent) => {
    const delta = Math.max(ev.screenX - startX, ev.screenY - startY);
    api.bubbleResize(startSize + delta);
  };
  const up = () => {
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", up);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", up);
});
