import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { Settings } from "../shared/types";

const FILE = () => path.join(app.getPath("userData"), "settings.json");

export function defaultSettings(): Settings {
  return {
    saveDir: path.join(app.getPath("videos"), "TheScreenRecorder"),
    hotkey: "Ctrl+Shift+R",
    mic: true,
    micDeviceId: "",
    camera: false,
    cameraDeviceId: "",
    systemAudio: false,
    lastMode: "screen",
    lastDisplayId: -1,
  };
}

let cached: Settings | null = null;

export function getSettings(): Settings {
  if (cached) return cached;
  const defaults = defaultSettings();
  try {
    const raw = JSON.parse(fs.readFileSync(FILE(), "utf8"));
    cached = { ...defaults, ...raw };
  } catch {
    cached = defaults;
  }
  return cached!;
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const next = { ...getSettings(), ...patch };
  cached = next;
  try {
    fs.mkdirSync(path.dirname(FILE()), { recursive: true });
    fs.writeFileSync(FILE(), JSON.stringify(next, null, 2));
  } catch (err) {
    console.error("failed to persist settings", err);
  }
  return next;
}

/** Ensure the save folder exists and is writable. Throws a friendly Error if not. */
export function ensureSaveDir(dir?: string): string {
  const target = dir ?? getSettings().saveDir;
  try {
    fs.mkdirSync(target, { recursive: true });
  } catch {
    throw new Error(`Can't create the save folder: ${target}`);
  }
  const probe = path.join(target, `.write-test-${Date.now()}`);
  try {
    fs.writeFileSync(probe, "x");
    fs.rmSync(probe, { force: true });
  } catch {
    throw new Error(`No write access to the save folder: ${target}`);
  }
  return target;
}

/** Throws if free disk space at the save folder is below ~200 MB. */
export async function ensureDiskSpace(dir: string): Promise<void> {
  try {
    const s = await fs.promises.statfs(dir);
    const freeBytes = Number(s.bsize) * Number(s.bavail);
    if (freeBytes < 200 * 1024 * 1024) {
      throw new Error("Not enough free disk space to record (less than 200 MB available).");
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("disk space")) throw err;
    // statfs unsupported → skip the check rather than block recording
  }
}
