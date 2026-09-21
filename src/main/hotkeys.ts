import { globalShortcut } from "electron";
import * as flow from "./flow";
import { getSettings, updateSettings } from "./settings";

let current: string | null = null;

export function registerHotkey(accel: string): { ok: boolean; error?: string } {
  const previous = current;
  try {
    if (previous) globalShortcut.unregister(previous);
  } catch {
    /* ignore */
  }
  try {
    const ok = globalShortcut.register(accel, () => flow.hotkeyToggle());
    if (!ok) throw new Error("already in use by another app");
    current = accel;
    updateSettings({ hotkey: accel });
    return { ok: true };
  } catch (err) {
    // try to restore the previous binding
    if (previous) {
      try {
        globalShortcut.register(previous, () => flow.hotkeyToggle());
        current = previous;
      } catch {
        current = null;
      }
    }
    return {
      ok: false,
      error: `Couldn't register "${accel}" (${err instanceof Error ? err.message : "unknown error"}).`,
    };
  }
}

export function registerInitialHotkey(): { ok: boolean; error?: string } {
  return registerHotkey(getSettings().hotkey);
}
