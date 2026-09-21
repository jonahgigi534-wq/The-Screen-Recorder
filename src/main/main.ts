import { app, desktopCapturer, session } from "electron";
import * as flow from "./flow";
import { registerInitialHotkey } from "./hotkeys";
import { registerIpc } from "./ipc";
import { getSettings } from "./settings";
import { createTray } from "./tray";
import { getLauncher, markQuitting, sendToLauncher } from "./windows";

// Single instance - a second launch just focuses the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const w = getLauncher();
    w.show();
    w.focus();
  });

  app.setAppUserModelId("com.thescreenrecorder.app");

  app.whenReady().then(() => {
    // The renderer calls getDisplayMedia(); we answer with whichever source the
    // active flow selected (screen or window), plus Windows loopback audio when
    // system audio was requested.
    session.defaultSession.setDisplayMediaRequestHandler(
      (_request, callback) => {
        const sel = flow.getSelection();
        if (!sel) {
          callback({} as Electron.Streams);
          return;
        }
        desktopCapturer
          .getSources({ types: ["screen", "window"], thumbnailSize: { width: 0, height: 0 } })
          .then((sources) => {
            const src = sources.find((s) => s.id === sel.sourceId);
            if (!src) callback({} as Electron.Streams);
            else if (sel.systemAudio) callback({ video: src, audio: "loopback" });
            else callback({ video: src });
          })
          .catch(() => callback({} as Electron.Streams));
      },
      { useSystemPicker: false },
    );

    registerIpc();
    createTray();
    getLauncher();

    const hk = registerInitialHotkey();
    if (!hk.ok) {
      // Surface once the launcher is ready.
      setTimeout(
        () =>
          sendToLauncher("toast", {
            kind: "error",
            message: `Global hotkey ${getSettings().hotkey} is unavailable. Change it in Settings.`,
          }),
        1500,
      );
    }
  });

  // Finish (or fast-finalize) an active recording before quitting.
  app.on("before-quit", (e) => {
    if (flow.requestQuit()) {
      e.preventDefault();
      return;
    }
    markQuitting();
  });

  // Tray app: keep running when all windows are closed.
  app.on("window-all-closed", () => {
    /* stay alive in the tray */
  });
}
