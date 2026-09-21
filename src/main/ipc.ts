import { BrowserWindow, app, clipboard, desktopCapturer, dialog, ipcMain, screen, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { trimMp4 } from "./ffmpeg";
import * as flow from "./flow";
import { registerHotkey } from "./hotkeys";
import { ensureMetaFor, listRecordings, renameRecording, sanitizeBaseName, toItem } from "./library";
import { ensureSaveDir, getSettings, updateSettings } from "./settings";
import * as win from "./windows";
import type {
  ControlAction,
  DisplayInfo,
  RecordOptions,
  RegionRect,
  ReviewSaveRequest,
  Settings,
  WindowSource,
} from "../shared/types";

function insideSaveDir(p: string): boolean {
  const rel = path.relative(getSettings().saveDir, p);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export function registerIpc(): void {
  // ------------------------------------------------------------- settings
  ipcMain.handle("settings:get", (): Settings => getSettings());

  ipcMain.handle("settings:set", (_e, patch: Partial<Settings>): { settings: Settings; error?: string } => {
    if (patch.saveDir) {
      try {
        ensureSaveDir(patch.saveDir);
      } catch (err) {
        return {
          settings: getSettings(),
          error: err instanceof Error ? err.message : "That folder can't be used.",
        };
      }
    }
    return { settings: updateSettings(patch) };
  });

  ipcMain.handle("settings:choose-folder", async (): Promise<string | null> => {
    const launcher = win.launcherIfAlive();
    const result = launcher
      ? await dialog.showOpenDialog(launcher, {
          title: "Choose where recordings are saved",
          properties: ["openDirectory", "createDirectory"],
          defaultPath: getSettings().saveDir,
        })
      : await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
  });

  ipcMain.handle("settings:set-hotkey", (_e, accel: string) => registerHotkey(accel));

  // -------------------------------------------------------------- sources
  ipcMain.handle("displays:list", async (): Promise<DisplayInfo[]> => {
    const displays = screen.getAllDisplays();
    const primaryId = screen.getPrimaryDisplay().id;
    let sources: Electron.DesktopCapturerSource[] = [];
    try {
      sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 400, height: 240 },
      });
    } catch {
      /* thumbnails are optional */
    }
    return displays.map((d, i) => {
      const src = sources.find((s) => s.display_id === String(d.id)) ?? sources[i] ?? null;
      return {
        id: d.id,
        label: `Display ${i + 1} - ${d.size.width}×${d.size.height}${d.id === primaryId ? " (Primary)" : ""}`,
        bounds: d.bounds,
        scaleFactor: d.scaleFactor,
        primary: d.id === primaryId,
        sourceId: src?.id ?? null,
        thumbnail: src && !src.thumbnail.isEmpty() ? src.thumbnail.toDataURL() : null,
      };
    });
  });

  ipcMain.handle("sources:windows", async (): Promise<WindowSource[]> => {
    const sources = await desktopCapturer.getSources({
      types: ["window"],
      thumbnailSize: { width: 320, height: 200 },
      fetchWindowIcons: true,
    });
    return sources
      .filter((s) => s.name && s.name !== "TheScreenRecorder")
      .map((s) => ({
        id: s.id,
        name: s.name,
        thumbnail: s.thumbnail.isEmpty() ? null : s.thumbnail.toDataURL(),
        appIcon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
      }));
  });

  // ----------------------------------------------------------------- flow
  ipcMain.handle("flow:start", (_e, opts: RecordOptions) => flow.start(opts));
  ipcMain.on("flow:cancel", () => {
    if (flow.getPhase() === "selecting-region") flow.onRegionCancel();
    else if (flow.getPhase() === "countdown") flow.onCountdownCancel();
  });

  ipcMain.on("region:selected", (_e, rect: RegionRect) => flow.onRegionSelected(rect));
  ipcMain.on("region:cancel", () => flow.onRegionCancel());
  ipcMain.on("countdown:done", () => void flow.onCountdownDone());
  ipcMain.on("countdown:cancel", () => flow.onCountdownCancel());
  ipcMain.on("control:action", (_e, action: ControlAction) => flow.control(action));

  ipcMain.on("rec:chunk", (_e, buf: ArrayBuffer) => flow.onChunk(buf));
  ipcMain.on("rec:started", () => flow.onRecorderStarted());
  ipcMain.on("rec:stopped", (_e, mimeType: string) => void flow.onRecorderStopped(mimeType));
  ipcMain.on("rec:error", (_e, message: string) => flow.onRecorderError(message));
  ipcMain.on("rec:warning", (_e, message: string) => {
    win.sendToLauncher("toast", { kind: "info", message });
    flow.control("mic-off"); // keep the control bar state honest
  });

  ipcMain.on("bubble:resize", (_e, size: number) => win.resizeBubble(size));
  ipcMain.on("bubble:error", (_e, message: string) => {
    win.closeBubble();
    win.sendToLauncher("toast", { kind: "error", message });
  });

  // -------------------------------------------------------------- library
  ipcMain.handle("library:list", () => listRecordings());

  ipcMain.handle("library:delete", async (_e, filePath: string) => {
    if (!insideSaveDir(filePath)) return { ok: false, error: "File is outside the recordings folder." };
    try {
      await shell.trashItem(filePath);
      win.sendToLauncher("library:changed");
      return { ok: true };
    } catch {
      return { ok: false, error: "Couldn't move the file to the Recycle Bin." };
    }
  });

  ipcMain.handle("library:rename", (_e, filePath: string, newBase: string) => {
    try {
      const next = renameRecording(filePath, newBase);
      win.sendToLauncher("library:changed");
      return { ok: true, item: toItem(next) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Rename failed." };
    }
  });

  ipcMain.handle("library:show", (_e, filePath: string) => shell.showItemInFolder(filePath));
  ipcMain.handle("library:open-external", (_e, filePath: string) => shell.openPath(filePath));
  ipcMain.handle("clipboard:write", (_e, text: string) => clipboard.writeText(text));

  // --------------------------------------------------------------- review
  ipcMain.handle("review:save", async (_e, req: ReviewSaveRequest) => {
    try {
      const src = req.path;
      const dir = path.dirname(src);
      const origBase = path.basename(src, path.extname(src));
      const base = sanitizeBaseName(req.newName || origBase);
      const doTrim = req.startMs !== undefined && req.endMs !== undefined;
      let finalPath = src;

      if (doTrim) {
        const out = path.join(dir, `.tmp-trim-${Date.now()}.mp4`);
        await trimMp4(src, out, req.startMs!, req.endMs!);
        await shell.trashItem(src); // original goes to Recycle Bin, not gone forever
        let target = path.join(dir, `${base}.mp4`);
        let n = 2;
        while (fs.existsSync(target)) target = path.join(dir, `${base} (${n++}).mp4`);
        fs.renameSync(out, target);
        finalPath = target;
      } else if (base !== origBase) {
        finalPath = renameRecording(src, base);
      }

      await ensureMetaFor(finalPath).catch(() => {});
      win.sendToLauncher("library:changed");
      return { ok: true, item: toItem(finalPath) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Saving failed." };
    }
  });

  // ------------------------------------------------------------------ app
  ipcMain.handle("app:version", () => app.getVersion());
  ipcMain.on("win:minimize", (e) => BrowserWindow.fromWebContents(e.sender)?.minimize());
  ipcMain.on("win:close", (e) => BrowserWindow.fromWebContents(e.sender)?.close());
}
