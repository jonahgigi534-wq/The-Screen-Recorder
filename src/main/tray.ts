import { Menu, Tray, app, nativeImage } from "electron";
import path from "node:path";
import * as flow from "./flow";
import { getLauncher, markQuitting } from "./windows";

let tray: Tray | null = null;

function buildMenu(): Menu {
  const busy = flow.getPhase() !== "idle";
  const recording = flow.getPhase() === "recording";
  return Menu.buildFromTemplate([
    recording
      ? { label: "Stop recording", click: () => flow.control("stop") }
      : {
          label: "Start recording",
          enabled: !busy,
          click: () => void flow.quickStart(),
        },
    {
      label: "Open TheScreenRecorder",
      click: () => {
        const w = getLauncher();
        w.show();
        w.focus();
      },
    },
    { type: "separator" },
    {
      label: "Quit",
      click: () => {
        markQuitting();
        app.quit();
      },
    },
  ]);
}

export function createTray(): void {
  const icon = nativeImage.createFromPath(path.join(app.getAppPath(), "assets", "tray.png"));
  tray = new Tray(icon);
  tray.setToolTip("TheScreenRecorder");
  tray.setContextMenu(buildMenu());
  tray.on("click", () => {
    const w = getLauncher();
    w.show();
    w.focus();
  });
  flow.onPhaseChange(() => tray?.setContextMenu(buildMenu()));
}
