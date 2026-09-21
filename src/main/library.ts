import { app } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { makeThumbnail, probeDurationMs } from "./ffmpeg";
import { getSettings } from "./settings";
import { sendToLauncher } from "./windows";
import type { RecordingItem } from "../shared/types";

interface MetaEntry {
  mtimeMs: number;
  durationMs: number | null;
  thumb: string | null; // absolute path to cached thumbnail
}

const metaFile = () => path.join(app.getPath("userData"), "meta.json");
const thumbsDir = () => path.join(app.getPath("userData"), "thumbs");

let meta: Record<string, MetaEntry> | null = null;

function loadMeta(): Record<string, MetaEntry> {
  if (meta) return meta;
  try {
    meta = JSON.parse(fs.readFileSync(metaFile(), "utf8"));
  } catch {
    meta = {};
  }
  return meta!;
}

function saveMeta(): void {
  try {
    fs.writeFileSync(metaFile(), JSON.stringify(loadMeta()));
  } catch {
    /* non-fatal */
  }
}

function keyFor(filePath: string, mtimeMs: number): string {
  return crypto.createHash("sha1").update(`${filePath}|${Math.round(mtimeMs)}`).digest("hex");
}

const VIDEO_EXT = new Set([".mp4", ".webm"]);

export function listRecordings(): RecordingItem[] {
  const dir = getSettings().saveDir;
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const m = loadMeta();
  const items: RecordingItem[] = [];
  for (const e of entries) {
    if (!e.isFile()) continue;
    const ext = path.extname(e.name).toLowerCase();
    if (!VIDEO_EXT.has(ext)) continue;
    if (e.name.startsWith(".tmp-") || e.name.startsWith("~")) continue;
    const full = path.join(dir, e.name);
    let st: fs.Stats;
    try {
      st = fs.statSync(full);
    } catch {
      continue;
    }
    const entry = m[keyFor(full, st.mtimeMs)];
    items.push({
      path: full,
      name: path.basename(e.name, ext),
      ext,
      durationMs: entry?.durationMs ?? null,
      thumbPath: entry?.thumb && fs.existsSync(entry.thumb) ? entry.thumb : null,
      mtimeMs: st.mtimeMs,
      sizeBytes: st.size,
    });
  }
  items.sort((a, b) => b.mtimeMs - a.mtimeMs);
  queueMissingMeta(items);
  return items;
}

let probing = false;

function queueMissingMeta(items: RecordingItem[]): void {
  const missing = items.filter((i) => i.durationMs === null || i.thumbPath === null);
  if (missing.length === 0 || probing) return;
  probing = true;
  (async () => {
    let changed = false;
    for (const item of missing) {
      try {
        await ensureMetaFor(item.path);
        changed = true;
      } catch {
        /* skip broken files */
      }
    }
    probing = false;
    if (changed) {
      saveMeta();
      sendToLauncher("library:changed");
    }
  })();
}

/** Probe duration + generate a thumbnail for one file; returns the meta entry. */
export async function ensureMetaFor(filePath: string): Promise<MetaEntry> {
  const st = fs.statSync(filePath);
  const m = loadMeta();
  const key = keyFor(filePath, st.mtimeMs);
  const existing = m[key];
  if (existing && existing.durationMs !== null && existing.thumb && fs.existsSync(existing.thumb)) {
    return existing;
  }
  const durationMs = await probeDurationMs(filePath);
  fs.mkdirSync(thumbsDir(), { recursive: true });
  const thumb = path.join(thumbsDir(), `${key}.jpg`);
  const at = durationMs ? Math.min(1000, durationMs / 2) : 0;
  const ok = await makeThumbnail(filePath, thumb, at);
  const entry: MetaEntry = { mtimeMs: st.mtimeMs, durationMs, thumb: ok ? thumb : null };
  m[key] = entry;
  saveMeta();
  return entry;
}

export function toItem(filePath: string): RecordingItem {
  const st = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const entry = loadMeta()[keyFor(filePath, st.mtimeMs)];
  return {
    path: filePath,
    name: path.basename(filePath, ext),
    ext,
    durationMs: entry?.durationMs ?? null,
    thumbPath: entry?.thumb && fs.existsSync(entry.thumb) ? entry.thumb : null,
    mtimeMs: st.mtimeMs,
    sizeBytes: st.size,
  };
}

const INVALID_NAME = /[\\/:*?"<>|]/g;

export function sanitizeBaseName(name: string): string {
  const clean = name.replace(INVALID_NAME, "-").trim();
  return clean.length > 0 ? clean.slice(0, 120) : "Recording";
}

/** Rename keeping extension; returns the new absolute path. */
export function renameRecording(filePath: string, newBase: string): string {
  const dir = path.dirname(filePath);
  const ext = path.extname(filePath);
  let base = sanitizeBaseName(newBase);
  let target = path.join(dir, base + ext);
  let n = 2;
  while (fs.existsSync(target) && target !== filePath) {
    target = path.join(dir, `${base} (${n++})${ext}`);
  }
  if (target === filePath) return filePath;
  fs.renameSync(filePath, target);
  // carry cached meta over to the new path key (mtime is unchanged by rename)
  try {
    const st = fs.statSync(target);
    const m = loadMeta();
    const old = m[keyFor(filePath, st.mtimeMs)];
    if (old) {
      m[keyFor(target, st.mtimeMs)] = old;
      saveMeta();
    }
  } catch {
    /* re-probe later */
  }
  return target;
}

export function defaultRecordingPath(dir: string, ext: string): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const base = `Recording ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  let target = path.join(dir, base + ext);
  let n = 2;
  while (fs.existsSync(target)) target = path.join(dir, `${base} (${n++})${ext}`);
  return target;
}
